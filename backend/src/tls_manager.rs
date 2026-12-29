use crate::certificate_names::{certificate_stem, CertificateNames};
use crate::constants;
use crate::state::AppState;
use async_trait::async_trait;
use openssl::asn1::Asn1Time;
use openssl::hash::MessageDigest;
use openssl::pkey::PKey;
use openssl::rsa::Rsa;
use openssl::x509::X509;
use pingora::listeners::TlsAccept;
use pingora::tls::ssl::{NameType, SslRef};
use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::path::Path;
use std::sync::Arc;
use tokio::fs as tokio_fs;

/// 도메인별 인증서를 동적으로 로드하는 TLS 관리자
/// SNI(Server Name Indication)를 기반으로 적절한 인증서를 선택합니다.
pub struct DynamicCertManager {
    state: Arc<AppState>,
    /// 디폴트 인증서 (SNI가 없거나 인증서가 없는 경우)
    default_cert: CertKeyPair,
}

#[derive(Clone)]
pub(crate) struct CertKeyPair {
    cert_pem: Vec<u8>,
    key_pem: Vec<u8>,
}

#[derive(Default)]
pub(crate) struct CertificateCache {
    pub pairs: HashMap<String, CertKeyPair>,
    bundles: HashMap<String, BTreeSet<String>>,
}

impl CertificateCache {
    pub fn index(&mut self, key: &str) {
        if !key.contains(',') {
            return;
        }
        if let Ok(names) = CertificateNames::parse(key) {
            for name in names.domains() {
                self.bundles
                    .entry(name.clone())
                    .or_default()
                    .insert(key.to_owned());
            }
        }
    }

    pub fn remove(&mut self, key: &str) {
        self.pairs.remove(key);
        self.bundles.retain(|_, sets| {
            sets.remove(key);
            !sets.is_empty()
        });
    }

    // Both the TLS callback and deletion guard must use the same precedence.
    pub fn candidates(&self, domain: &str, selected: Option<&str>) -> Vec<String> {
        let mut keys: Vec<_> = selected.map(str::to_owned).into_iter().collect();
        let wildcard = wildcard_certificate(domain).filter(|name| name != domain);
        for name in std::iter::once(domain.to_owned()).chain(wildcard) {
            let bundles = self.bundles.get(&name);
            if selected != Some(&name) {
                keys.push(name);
            }
            if let Some(bundles) = bundles {
                keys.extend(
                    bundles
                        .iter()
                        .filter(|key| Some(key.as_str()) != selected)
                        .cloned(),
                );
            }
        }
        keys
    }
}

impl CertKeyPair {
    fn install(&self, ssl: &mut SslRef) -> Result<(), Box<dyn std::error::Error>> {
        let mut certificates = X509::stack_from_pem(&self.cert_pem)?.into_iter();
        let leaf = certificates.next().ok_or("Certificate bundle is empty")?;
        let key = PKey::private_key_from_pem(&self.key_pem)?;
        if !leaf.public_key()?.public_eq(&key) {
            return Err("Certificate and private key do not match".into());
        }

        ssl.set_certificate(&leaf)?;
        ssl.set_private_key(&key)?;
        for certificate in certificates {
            ssl.add_chain_cert(certificate)?;
        }
        Ok(())
    }
}

pub(crate) fn certificate_domain(name: &str) -> Option<String> {
    let name = name.strip_suffix('.').unwrap_or(name);
    let domain = name.strip_prefix("*.").unwrap_or(name);
    if domain.len() > 253
        || !domain.split('.').all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        })
    {
        return None;
    }
    Some(name.to_ascii_lowercase())
}

pub(crate) fn certificate_covers_domain(certificate: &str, host: &str) -> bool {
    certificate_domain(host).is_some_and(|host| {
        let wildcard = wildcard_certificate(&host);
        certificate
            .split(',')
            .any(|name| host == name || wildcard.as_deref() == Some(name))
    })
}

pub(crate) fn wildcard_certificate(domain: &str) -> Option<String> {
    domain
        .split_once('.')
        .map(|(_, parent)| format!("*.{parent}"))
}

/// 디폴트 인증서가 존재하는지 확인하고, 없으면 새로 생성합니다.
fn ensure_default_cert(cert_path: &str, key_path: &str) -> Result<(), Box<dyn std::error::Error>> {
    let cert_path = Path::new(cert_path);
    let key_path = Path::new(key_path);

    if cert_path.exists() && key_path.exists() {
        return Ok(());
    }

    tracing::warn!("⚠️ Default certificate not found. Generating a new self-signed certificate...");

    // 디렉토리 생성
    if let Some(parent) = cert_path.parent() {
        fs::create_dir_all(parent)?;
    }

    // 1. RSA 키 생성
    let rsa = Rsa::generate(constants::cert::RSA_BITS)?;
    let pkey = PKey::from_rsa(rsa)?;

    // 2. X509 인증서 생성
    let mut x509 = X509::builder()?;
    x509.set_version(2)?;
    x509.set_pubkey(&pkey)?;

    let not_before = Asn1Time::days_from_now(0)?;
    let not_after = Asn1Time::days_from_now(constants::cert::VALIDITY_DAYS as u32)?; // 10년 유효
    x509.set_not_before(&not_before)?;
    x509.set_not_after(&not_after)?;

    // Subject 설정
    let mut name = openssl::x509::X509Name::builder()?;
    name.append_entry_by_text("CN", "Pingora Proxy Manager Default")?;
    let name = name.build();
    x509.set_subject_name(&name)?;
    x509.set_issuer_name(&name)?;

    // 서명
    x509.sign(&pkey, MessageDigest::sha256())?;

    let cert_pem = x509.build().to_pem()?;
    let key_pem = pkey.private_key_to_pem_pkcs8()?;

    // 파일 저장
    fs::write(cert_path, cert_pem)?;
    fs::write(key_path, key_pem)?;

    tracing::info!("✅ Generated new default certificate at {:?}", cert_path);

    Ok(())
}

impl DynamicCertManager {
    /// 새로운 DynamicCertManager를 생성합니다.
    ///
    /// # Arguments
    /// * `default_cert_path` - 디폴트 인증서 경로
    /// * `default_key_path` - 디폴트 키 경로
    pub fn new(
        state: Arc<AppState>,
        default_cert_path: &str,
        default_key_path: &str,
    ) -> Result<Self, Box<dyn std::error::Error>> {
        // 디폴트 인증서 확인 및 생성
        ensure_default_cert(default_cert_path, default_key_path)?;

        let default_cert = CertKeyPair {
            cert_pem: fs::read(default_cert_path)?,
            key_pem: fs::read(default_key_path)?,
        };

        Ok(Self {
            state,
            default_cert,
        })
    }

    /// 인증서 캐시를 초기화합니다.
    /// 디렉토리에서 모든 .crt/.key 파일을 로드합니다.
    pub fn preload_certs(&self) -> Result<usize, Box<dyn std::error::Error>> {
        let cert_path = &self.state.cert_dir;
        if !cert_path.exists() {
            return Ok(0);
        }

        let mut count = 0;
        let mut cache = self.state.cert_cache.blocking_write();

        for entry in fs::read_dir(cert_path)? {
            let entry = entry?;
            let path = entry.path();

            if let Some(ext) = path.extension() {
                if ext == "crt" {
                    if let Some(stem) = path.file_stem() {
                        let Some(domain) = stem.to_str().and_then(certificate_domain) else {
                            continue;
                        };

                        // default 인증서는 스킵
                        if domain == "default" {
                            continue;
                        }

                        let key_path = path.with_extension("key");

                        if key_path.exists() {
                            match (fs::read(&path), fs::read(&key_path)) {
                                (Ok(cert_pem), Ok(key_pem)) => {
                                    cache
                                        .pairs
                                        .insert(domain.clone(), CertKeyPair { cert_pem, key_pem });
                                    tracing::info!("🔐 Loaded certificate for: {}", domain);
                                    count += 1;
                                }
                                (Err(e), _) => {
                                    tracing::warn!("⚠️ Failed to load cert for {}: {}", domain, e);
                                }
                                (_, Err(e)) => {
                                    tracing::warn!("⚠️ Failed to load key for {}: {}", domain, e);
                                }
                            }
                        }
                    }
                }
            }
        }

        tracing::info!("✅ Preloaded {} certificates", count);
        Ok(count)
    }

    /// 특정 도메인의 인증서를 캐시에서 가져오거나 파일에서 로드합니다.
    async fn get_cert_for_domain(&self, domain: &str) -> CertKeyPair {
        let selected = self
            .state
            .config
            .load()
            .selected_certificate(domain)
            .map(str::to_owned);
        let candidates = self
            .state
            .cert_cache
            .read()
            .await
            .candidates(domain, selected.as_deref());
        for candidate in candidates {
            if let Some(pair) = self.load_cert(&candidate).await {
                return pair;
            }
        }
        self.default_cert.clone()
    }

    async fn load_cert(&self, name: &str) -> Option<CertKeyPair> {
        if let Some(pair) = self.state.cert_cache.read().await.pairs.get(name) {
            return Some(pair.clone());
        }

        let stem = certificate_stem(name)?;
        let mut cache = self.state.cert_cache.write().await;
        if let Some(pair) = cache.pairs.get(name) {
            return Some(pair.clone());
        }
        let path = &self.state.cert_dir;
        let pair = CertKeyPair {
            cert_pem: tokio_fs::read(path.join(format!("{stem}.crt")))
                .await
                .ok()?,
            key_pem: tokio_fs::read(path.join(format!("{stem}.key")))
                .await
                .ok()?,
        };
        cache.pairs.insert(name.to_owned(), pair.clone());
        Some(pair)
    }
}

#[async_trait]
impl TlsAccept for DynamicCertManager {
    async fn certificate_callback(&self, ssl: &mut SslRef) {
        // 1. SNI에서 도메인 이름 추출
        let sni = ssl
            .servername(NameType::HOST_NAME)
            .filter(|name| !name.starts_with('*'))
            .and_then(certificate_domain);

        tracing::debug!(?sni, "TLS SNI callback");

        // 2. 도메인에 맞는 인증서 가져오기
        let pair = match sni.as_deref() {
            Some(domain) => self.get_cert_for_domain(domain).await,
            None => self.default_cert.clone(),
        };
        if let Err(error) = pair.install(ssl) {
            tracing::error!(?sni, %error, "Failed to install TLS certificate");
        }
    }
}

/// Arc 래퍼 타입 (Orphan rule 회피)
pub struct SharedCertManager(pub Arc<DynamicCertManager>);

impl SharedCertManager {
    pub fn new(manager: DynamicCertManager) -> Self {
        Self(Arc::new(manager))
    }

    pub fn inner(&self) -> &Arc<DynamicCertManager> {
        &self.0
    }
}

impl Clone for SharedCertManager {
    fn clone(&self) -> Self {
        Self(Arc::clone(&self.0))
    }
}

#[async_trait]
impl TlsAccept for SharedCertManager {
    async fn certificate_callback(&self, ssl: &mut SslRef) {
        self.0.certificate_callback(ssl).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use openssl::pkey::Private;
    use openssl::ssl::{Ssl, SslConnector, SslContextBuilder, SslMethod};
    use openssl::x509::{extension::BasicConstraints, X509Name};
    use std::os::unix::net::UnixStream;
    use std::time::Duration;

    fn issue(
        name: &str,
        serial: u32,
        issuer: Option<(&X509, &PKey<Private>)>,
        ca: bool,
    ) -> (X509, PKey<Private>) {
        let key = PKey::from_rsa(Rsa::generate(2048).unwrap()).unwrap();
        let mut subject = X509Name::builder().unwrap();
        subject.append_entry_by_text("CN", name).unwrap();
        let subject = subject.build();
        let mut certificate = X509::builder().unwrap();
        certificate.set_version(2).unwrap();
        let serial = openssl::bn::BigNum::from_u32(serial).unwrap();
        certificate
            .set_serial_number(&serial.to_asn1_integer().unwrap())
            .unwrap();
        certificate.set_subject_name(&subject).unwrap();
        certificate
            .set_issuer_name(issuer.map_or(subject.as_ref(), |(cert, _)| cert.subject_name()))
            .unwrap();
        certificate.set_pubkey(&key).unwrap();
        certificate
            .set_not_before(&Asn1Time::days_from_now(0).unwrap())
            .unwrap();
        certificate
            .set_not_after(&Asn1Time::days_from_now(1).unwrap())
            .unwrap();
        if ca {
            certificate
                .append_extension(BasicConstraints::new().critical().ca().build().unwrap())
                .unwrap();
        }
        certificate
            .sign(issuer.map_or(&key, |(_, key)| key), MessageDigest::sha256())
            .unwrap();
        (certificate.build(), key)
    }

    #[test]
    fn dynamic_tls_sends_intermediate_to_client() {
        let domain = "proxy.example.test";
        let (root, root_key) = issue("Test Root", 1, None, true);
        let (intermediate, intermediate_key) =
            issue("Test Issuer", 2, Some((&root, &root_key)), true);
        let (leaf, key) = issue(domain, 3, Some((&intermediate, &intermediate_key)), false);
        let mut cert_pem = leaf.to_pem().unwrap();
        cert_pem.extend(intermediate.to_pem().unwrap());
        let pair = CertKeyPair {
            cert_pem,
            key_pem: key.private_key_to_pem_pkcs8().unwrap(),
        };
        let context = SslContextBuilder::new(SslMethod::tls_server())
            .unwrap()
            .build();
        let mut tls = Ssl::new(&context).unwrap();
        pair.install(&mut tls).unwrap();
        let (client, server) = UnixStream::pair().unwrap();
        for socket in [&client, &server] {
            socket
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            socket
                .set_write_timeout(Some(Duration::from_secs(5)))
                .unwrap();
        }
        let server = std::thread::spawn(move || {
            tls.accept(server).unwrap();
        });
        let mut client_context = SslConnector::builder(SslMethod::tls_client()).unwrap();
        client_context.cert_store_mut().add_cert(root).unwrap();
        client_context.build().connect(domain, client).unwrap();
        server.join().unwrap();
    }

    #[test]
    fn certificate_names_are_safe_filename_components() {
        assert_eq!(
            certificate_domain("*.Example.TEST.").as_deref(),
            Some("*.example.test")
        );
        for invalid in [
            "",
            "folder/site.test",
            "site..test",
            "-site.test",
            "site.*.test",
        ] {
            assert!(certificate_domain(invalid).is_none());
        }
    }

    #[test]
    fn wildcard_covers_one_label_only() {
        assert!(certificate_covers_domain(
            "*.example.test",
            "App.Example.TEST."
        ));
        assert!(!certificate_covers_domain("*.example.test", "example.test"));
        assert!(!certificate_covers_domain(
            "*.example.test",
            "deep.app.example.test"
        ));
        assert!(!certificate_covers_domain(
            "*.example.test",
            "app.other.test"
        ));
    }

    #[tokio::test]
    async fn bundles_load_by_sni_after_restart_and_yield_to_an_exact_certificate() {
        let names = CertificateNames::parse("example.test, *.example.test, site.test").unwrap();
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path();
        let mut state = AppState::new();
        state.cert_dir = path.to_owned();
        state.cert_cache.write().await.index(&names.key());
        let state = Arc::new(state);
        let manager = DynamicCertManager::new(
            state.clone(),
            path.join("default.crt").to_str().unwrap(),
            path.join("default.key").to_str().unwrap(),
        )
        .unwrap();
        let stem = names.file_stem();
        for ext in ["crt", "key"] {
            fs::write(path.join(format!("{stem}.{ext}")), b"bundle").unwrap();
            fs::write(path.join(format!("api.example.test.{ext}")), b"exact").unwrap();
        }
        for name in ["example.test", "www.example.test", "site.test"] {
            assert_eq!(manager.get_cert_for_domain(name).await.cert_pem, b"bundle");
        }
        assert_eq!(
            manager
                .get_cert_for_domain("a.b.example.test")
                .await
                .cert_pem,
            manager.default_cert.cert_pem
        );
        assert_eq!(
            manager
                .get_cert_for_domain("api.example.test")
                .await
                .cert_pem,
            b"exact"
        );
        state.update_config(serde_json::from_value(serde_json::json!({
            "hosts": {"api.example.test": {"id": 1, "targets": [], "scheme": "http", "certificate_domain": names.key()}}
        })).unwrap());
        assert_eq!(
            manager
                .get_cert_for_domain("api.example.test")
                .await
                .cert_pem,
            b"bundle"
        );
    }

    #[tokio::test]
    async fn explicitly_selected_wildcard_takes_precedence_over_exact_certificate() {
        let domain = "proxy.example.test";
        let wildcard = "*.example.test";
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path();
        let write_cert = |name, serial| {
            let (cert, key) = issue(name, serial, None, false);
            let pem = cert.to_pem().unwrap();
            fs::write(path.join(format!("{name}.crt")), &pem).unwrap();
            fs::write(
                path.join(format!("{name}.key")),
                key.private_key_to_pem_pkcs8().unwrap(),
            )
            .unwrap();
            pem
        };
        let exact_pem = write_cert(domain, 1);
        let wildcard_pem = write_cert(wildcard, 2);
        write_cert("default", 3);
        let mut state = AppState::new();
        state.cert_dir = path.to_path_buf();
        let state = Arc::new(state);
        let manager = DynamicCertManager::new(
            state.clone(),
            path.join("default.crt").to_str().unwrap(),
            path.join("default.key").to_str().unwrap(),
        )
        .unwrap();

        assert_eq!(
            manager.get_cert_for_domain(domain).await.cert_pem,
            exact_pem
        );
        let config = serde_json::from_value(serde_json::json!({
            "hosts": {
                "Proxy.Example.Test.": {"id": 1, "targets": [], "scheme": "http", "certificate_domain": wildcard}
            }
        }))
        .unwrap();
        state.update_config(config);
        assert_eq!(
            manager.get_cert_for_domain(domain).await.cert_pem,
            wildcard_pem
        );
    }
}
