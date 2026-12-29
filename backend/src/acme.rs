use crate::certificate_names::CertificateNames;
use crate::db::{self, DbPool};
use crate::state::AppState;
use openssl::{pkey::PKey, x509::X509};
use std::error::Error;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::fs;
use tokio::process::Command;

pub const HTTP01_WEBROOT: &str = "data/acme-challenge";
pub const HTTP01_CHALLENGE_PREFIX: &str = "/.well-known/acme-challenge/";

pub fn is_valid_http01_token(token: &str) -> bool {
    !token.is_empty() && !token.contains("..") && !token.contains('/') && !token.contains('\\')
}

pub fn http01_token_path(token: &str) -> Option<PathBuf> {
    if !is_valid_http01_token(token) {
        return None;
    }

    Some(
        Path::new(HTTP01_WEBROOT)
            .join(".well-known")
            .join("acme-challenge")
            .join(token),
    )
}

pub struct AcmeManager {
    state: Arc<AppState>,
    db_pool: DbPool,
    contact_email: String,
}

impl AcmeManager {
    pub fn new(state: Arc<AppState>, db_pool: DbPool, email: String) -> Self {
        Self {
            state,
            db_pool,
            contact_email: email,
        }
    }

    pub async fn request_certificate(
        &self,
        names: CertificateNames,
        provider_id: Option<i64>,
    ) -> Result<(), Box<dyn Error>> {
        self.issue_certificate(names, provider_id, None).await
    }

    pub async fn renew_certificate(&self, cert: &db::CertRow) -> Result<(), Box<dyn Error>> {
        let names = CertificateNames::for_request(&cert.domain, cert.provider_id)?;
        let _guard = self.state.acme_lock.lock().await;
        self.issue_certificate(names, cert.provider_id, Some(cert.id))
            .await
    }

    async fn issue_certificate(
        &self,
        names: CertificateNames,
        provider_id: Option<i64>,
        renewal_id: Option<i64>,
    ) -> Result<(), Box<dyn Error>> {
        let domain = names.key();
        let live = Path::new("/etc/letsencrypt/live");
        let lineage = certbot_lineage(live, &names).await?;
        let mut cmd = certbot_command(&names, &lineage, &self.contact_email);

        // Keep the private file alive until Certbot exits.
        let mut credentials_file = None;

        if let Some(pid) = provider_id {
            // --- DNS-01 Challenge ---
            let provider = db::get_dns_provider(&self.db_pool, pid)
                .await?
                .ok_or("DNS Provider not found")?;

            tracing::info!(
                "👉 Using DNS Provider: {} ({})",
                provider.name,
                provider.provider_type
            );

            let mut file = tempfile::NamedTempFile::new()?;
            file.write_all(provider.credentials.trim().as_bytes())?;
            let temp_path = file.path();

            // Add provider-specific arguments
            match provider.provider_type.as_str() {
                "cloudflare" => {
                    cmd.arg("--dns-cloudflare")
                        .arg("--dns-cloudflare-credentials")
                        .arg(temp_path)
                        .arg("--dns-cloudflare-propagation-seconds")
                        .arg("30");
                }
                "route53" => {
                    cmd.arg("--dns-route53")
                        .env("AWS_SHARED_CREDENTIALS_FILE", temp_path); // Use env var for Route53
                    tracing::warn!("⚠️ Route53: AWS credentials loaded from temp file via environment variable. Ensure file content is in AWS credentials format.");
                }
                "digitalocean" => {
                    cmd.arg("--dns-digitalocean")
                        .arg("--dns-digitalocean-credentials")
                        .arg(temp_path);
                }
                "google" => {
                    cmd.arg("--dns-google")
                        .arg("--dns-google-credentials")
                        .arg(temp_path);
                }
                "hetzner" => {
                    cmd.arg("--authenticator")
                        .arg("dns-hetzner")
                        .arg("--dns-hetzner-credentials")
                        .arg(temp_path)
                        .arg("--dns-hetzner-propagation-seconds")
                        .arg("60");
                }
                _ => {
                    return Err(
                        format!("Unsupported provider type: {}", provider.provider_type).into(),
                    );
                }
            }
            credentials_file = Some(file);
        } else {
            // --- HTTP-01 Challenge ---
            tracing::info!("👉 Using HTTP-01 (Webroot)");
            let webroot_path = HTTP01_WEBROOT;
            fs::create_dir_all(webroot_path).await?;

            cmd.arg("--webroot").arg("-w").arg(webroot_path);
        }

        tracing::info!("Running Certbot for {}", domain);
        let output = tokio::time::timeout(
            std::time::Duration::from_secs(600),
            cmd.kill_on_drop(true).output(),
        )
        .await??;
        drop(credentials_file);
        if !output.status.success() {
            return Err(
                format!("Certbot failed ({}). Check the Certbot log", output.status).into(),
            );
        }

        self.install_certificate(&names, &live.join(lineage), provider_id, renewal_id)
            .await
    }

    async fn install_certificate(
        &self,
        names: &CertificateNames,
        issued_dir: &Path,
        provider_id: Option<i64>,
        renewal_id: Option<i64>,
    ) -> Result<(), Box<dyn Error>> {
        let domain = names.key();
        let chain = fs::read(issued_dir.join("fullchain.pem")).await?;
        let key = fs::read(issued_dir.join("privkey.pem")).await?;
        let leaf = matching_leaf(&chain, names)?;
        let private_key = PKey::private_key_from_pem(&key)?;
        if !leaf.public_key()?.public_eq(&private_key) {
            return Err("Certificate and private key do not match".into());
        }
        let der = leaf.to_der()?;
        let (_, cert) = x509_parser::parse_x509_certificate(&der)?;
        let expires_at = cert.validity().not_after.timestamp();
        if !cert.validity().is_valid() {
            return Err("Issued certificate is outside its validity period".into());
        }

        let _cert_changes = self.state.cert_changes.lock().await;
        if let Some(id) = renewal_id {
            if !db::get_cert(&self.db_pool, &domain)
                .await?
                .is_some_and(|cert| cert.id == id)
            {
                return Ok(());
            }
        }

        let dir = &self.state.cert_dir;
        fs::create_dir_all(dir).await?;
        let stem = names.file_stem();
        let staged = tempfile::tempdir_in(dir)?;
        let mut files = Vec::new();
        for (ext, data) in [("key", &key), ("crt", &chain)] {
            let path = dir.join(format!("{stem}.{ext}"));
            let backup = staged.path().join(ext);
            let old = match fs::hard_link(&path, &backup).await {
                Ok(()) => Some(backup),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
                Err(e) => return Err(e.into()),
            };
            let mut file = tempfile::NamedTempFile::new_in(staged.path())?;
            file.write_all(data)?;
            files.push((file, path, old));
        }

        // Readers see either the previous pair or the fully validated replacement.
        let mut cache = self.state.cert_cache.write().await;
        let mut replaced = Vec::new();
        let result: Result<(), Box<dyn Error + Send + Sync>> = async {
            for (file, path, old) in files {
                file.persist(&path)?;
                replaced.push((path, old));
            }
            db::upsert_cert(&self.db_pool, &domain, expires_at, provider_id).await?;
            Ok(())
        }
        .await;
        if let Err(error) = result {
            for (path, old) in replaced {
                let restored = match old {
                    Some(old) => fs::rename(old, path).await,
                    None => fs::remove_file(path).await,
                };
                if let Err(e) = restored {
                    let backup = staged.keep();
                    tracing::error!(?backup, %e, "Failed to roll back certificate files");
                    break;
                }
            }
            return Err(error);
        }

        cache.pairs.remove(&domain);
        cache.index(&domain);
        tracing::info!(domain, expires_at, "Installed certificate");
        Ok(())
    }
}

fn matching_leaf(pem: &[u8], names: &CertificateNames) -> Result<X509, Box<dyn Error>> {
    let leaf = X509::stack_from_pem(pem)?
        .into_iter()
        .next()
        .ok_or("Empty certificate chain")?;
    let sans = leaf.subject_alt_names().ok_or("Certificate has no SANs")?;
    let dns_names = sans
        .iter()
        .filter_map(|san| san.dnsname())
        .collect::<Vec<_>>();
    if dns_names.len() != names.domains().len()
        || !names
            .domains()
            .iter()
            .all(|domain| dns_names.iter().any(|san| san.eq_ignore_ascii_case(domain)))
    {
        return Err("Issued certificate names do not match the request".into());
    }
    Ok(leaf)
}

async fn certbot_lineage(live: &Path, names: &CertificateNames) -> std::io::Result<String> {
    // Reuse a legacy Certbot directory only when it holds this exact certificate set.
    let id = names.lineage_id();
    if let [name] = names.domains() {
        let base = name.strip_prefix("*.").unwrap_or(name);
        if !fs::try_exists(live.join(&id)).await? {
            match fs::read(live.join(base).join("fullchain.pem")).await {
                Ok(chain) if matching_leaf(&chain, names).is_ok() => return Ok(base.to_owned()),
                Err(e)
                    if e.kind() == std::io::ErrorKind::NotFound
                        && !fs::try_exists(live.join(base)).await? =>
                {
                    return Ok(base.to_owned())
                }
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e),
                _ => {}
            }
        }
    }
    Ok(id)
}

fn certbot_command(names: &CertificateNames, lineage: &str, email: &str) -> Command {
    let mut cmd = Command::new("certbot");
    cmd.env_remove("JWT_SECRET")
        .env_remove("PPM_INITIAL_ADMIN_PASSWORD");
    cmd.arg("certonly").arg("--cert-name").arg(lineage);
    for domain in names.domains() {
        cmd.arg("-d").arg(domain);
    }
    cmd.arg("--email")
        .arg(email)
        .arg("--agree-tos")
        .arg("--non-interactive");
    cmd
}

#[cfg(test)]
mod tests {
    use super::*;
    use openssl::{
        asn1::Asn1Time, hash::MessageDigest, rsa::Rsa, x509::extension::SubjectAlternativeName,
    };

    fn write_pair(dir: &Path, names: &[&str]) -> Vec<u8> {
        let key = PKey::from_rsa(Rsa::generate(2048).unwrap()).unwrap();
        let mut builder = X509::builder().unwrap();
        builder.set_version(2).unwrap();
        builder.set_pubkey(&key).unwrap();
        builder
            .set_not_before(&Asn1Time::days_from_now(0).unwrap())
            .unwrap();
        builder
            .set_not_after(&Asn1Time::days_from_now(30).unwrap())
            .unwrap();
        let mut san = SubjectAlternativeName::new();
        for name in names {
            san.dns(name);
        }
        let ext = san.build(&builder.x509v3_context(None, None)).unwrap();
        builder.append_extension(ext).unwrap();
        builder.sign(&key, MessageDigest::sha256()).unwrap();
        let chain = builder.build().to_pem().unwrap();
        std::fs::create_dir_all(dir).unwrap();
        std::fs::write(dir.join("fullchain.pem"), &chain).unwrap();
        std::fs::write(
            dir.join("privkey.pem"),
            key.private_key_to_pem_pkcs8().unwrap(),
        )
        .unwrap();
        chain
    }

    #[tokio::test]
    async fn certbot_uses_separate_arguments_and_an_unambiguous_lineage() {
        let live = tempfile::tempdir().unwrap();
        write_pair(&live.path().join("example.test"), &["*.example.test"]);
        let wildcard = CertificateNames::parse("*.example.test").unwrap();
        let apex = CertificateNames::parse("example.test").unwrap();
        assert_eq!(
            certbot_lineage(live.path(), &wildcard).await.unwrap(),
            "example.test"
        );
        assert_ne!(
            certbot_lineage(live.path(), &apex).await.unwrap(),
            "example.test"
        );
        for input in [
            "*.example.test, example.test",
            "example.test, www.example.test, other.test",
        ] {
            let names = CertificateNames::parse(input).unwrap();
            let lineage = certbot_lineage(live.path(), &names).await.unwrap();
            assert_eq!(lineage, names.lineage_id());
            let cmd = certbot_command(&names, &lineage, "test@example.test");
            let args = cmd
                .as_std()
                .get_args()
                .map(|arg| arg.to_str().unwrap())
                .collect::<Vec<_>>();
            assert_eq!(&args[..3], &["certonly", "--cert-name", lineage.as_str()]);
            let domains = args
                .windows(2)
                .filter(|pair| pair[0] == "-d")
                .map(|pair| pair[1])
                .collect::<Vec<_>>();
            assert_eq!(domains, names.domains());
        }
    }

    #[tokio::test]
    async fn install_and_renew_validate_the_complete_set_before_replacing_files() {
        let tmp = tempfile::tempdir().unwrap();
        let names = CertificateNames::parse("example.test, *.example.test").unwrap();
        let issued = tmp.path().join(names.lineage_id());
        let domains = ["*.example.test", "example.test"];
        let original = write_pair(&issued, &domains);
        let pool = db::init_db("sqlite::memory:").await.unwrap();
        let mut state = AppState::new();
        state.cert_dir = tmp.path().join("installed");
        let dest = state.cert_dir.join(format!("{}.crt", names.file_stem()));
        let manager = AcmeManager::new(Arc::new(state), pool.clone(), "test@example.test".into());
        manager
            .install_certificate(&names, &issued, Some(1), None)
            .await
            .unwrap();
        let row = db::get_cert(&pool, &names.key()).await.unwrap().unwrap();
        assert_eq!(
            CertificateNames::for_request(&row.domain, row.provider_id).unwrap(),
            names
        );
        assert_eq!(fs::read(&dest).await.unwrap(), original);
        assert!(manager
            .state
            .cert_cache
            .read()
            .await
            .candidates("a.example.test", None)
            .contains(&row.domain));
        write_pair(&issued, &["example.test"]);
        assert!(manager
            .install_certificate(&names, &issued, Some(1), Some(row.id))
            .await
            .is_err());
        fs::write(issued.join("fullchain.pem"), &original)
            .await
            .unwrap();
        assert!(manager
            .install_certificate(&names, &issued, Some(1), Some(row.id))
            .await
            .is_err());
        assert_eq!(fs::read(&dest).await.unwrap(), original);
        let renewed = write_pair(&issued, &domains);
        manager
            .install_certificate(&names, &issued, Some(1), Some(row.id))
            .await
            .unwrap();
        assert_eq!(fs::read(&dest).await.unwrap(), renewed);
        assert_eq!(db::get_all_certs(&pool).await.unwrap().len(), 1);
        assert_eq!(
            db::get_cert(&pool, &names.key()).await.unwrap().unwrap().id,
            row.id
        );
    }

    #[test]
    fn maps_http01_token_to_certbot_webroot_layout() {
        let path = http01_token_path("token-123").expect("valid token path");

        assert_eq!(
            path,
            Path::new(HTTP01_WEBROOT)
                .join(".well-known")
                .join("acme-challenge")
                .join("token-123")
        );
    }

    #[test]
    fn rejects_invalid_http01_tokens() {
        for token in ["", "../token", "nested/token", r"nested\\token"] {
            assert!(
                !is_valid_http01_token(token),
                "token should be invalid: {token}"
            );
            assert!(
                http01_token_path(token).is_none(),
                "path should be rejected: {token}"
            );
        }
    }

    #[test]
    fn accepts_single_segment_http01_tokens() {
        assert!(is_valid_http01_token("abcDEF_123-xyz"));
        assert!(http01_token_path("abcDEF_123-xyz").is_some());
    }
}
