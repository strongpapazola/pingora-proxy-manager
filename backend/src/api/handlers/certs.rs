use crate::acme::AcmeManager;
use crate::api::{
    types::{CertRes, CreateCertReq, CreateDnsProviderReq, DnsProviderRes},
    ApiState,
};
use crate::auth::Claims;
use crate::certificate_names::{certificate_stem, CertificateNames};
use crate::db;
use crate::error::AppError;
use crate::tls_manager::{certificate_covers_domain, certificate_domain};
use axum::{
    extract::{Json, Multipart, Path as AxumPath, State},
    http::StatusCode,
};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;

pub async fn request_cert(
    claims: Claims,
    State(state): State<ApiState>,
    Json(payload): Json<CreateCertReq>,
) -> Result<StatusCode, AppError> {
    // Operator 이상만 인증서 요청 가능
    if !claims.can_manage_hosts() {
        return Err(AppError::Forbidden("Insufficient permissions".to_string()));
    }

    let names = CertificateNames::for_request(&payload.domain, payload.provider_id)
        .map_err(|error| AppError::BadRequest(error.into()))?;
    let domain = names.key();
    let email = payload.email.trim();
    if email.chars().any(|c| c.is_whitespace() || c.is_control())
        || !email.split_once('@').is_some_and(|(local, host)| {
            !local.is_empty()
                && !host.contains('@')
                && host.contains('.')
                && certificate_domain(host).is_some()
                && !host.starts_with('*')
        })
    {
        return Err(AppError::BadRequest("Invalid contact email".into()));
    }
    let acme = state
        .app_state
        .acme_lock
        .clone()
        .try_lock_owned()
        .map_err(|_| AppError::Conflict("Another certificate request is running".into()))?;
    if let Some(id) = payload.provider_id {
        if db::get_dns_provider(&state.db_pool, id).await?.is_none() {
            return Err(AppError::BadRequest("DNS provider not found".into()));
        }
    }

    // 감사 로그
    let _ = db::insert_audit_log(
        &state.db_pool,
        &claims.sub,
        Some(claims.user_id),
        "request",
        "certificate",
        Some(&domain),
        Some(&format!(
            "Requested Let's Encrypt certificate for {} (provider: {:?})",
            domain, payload.provider_id
        )),
        None,
    )
    .await;

    let manager = AcmeManager::new(
        state.app_state.clone(),
        state.db_pool.clone(),
        email.to_owned(),
    );
    tokio::spawn(async move {
        let _guard = acme;
        if let Err(e) = manager
            .request_certificate(names, payload.provider_id)
            .await
        {
            tracing::error!("❌ Failed to issue cert for {}: {}", domain, e);
        }
    });
    Ok(StatusCode::ACCEPTED)
}

pub async fn list_certs(
    _: Claims,
    State(state): State<ApiState>,
) -> Result<Json<Vec<CertRes>>, AppError> {
    let _changes = state.app_state.cert_changes.lock().await;
    let rows = db::get_all_certs(&state.db_pool).await?;
    let mut usage = certificate_usage(&state, &rows).await?;
    Ok(Json(
        rows.into_iter()
            .map(|r| CertRes {
                id: r.id,
                used_by: usage.remove(&r.domain).unwrap_or_default(),
                domain: r.domain,
                expires_at: r.expires_at,
            })
            .collect(),
    ))
}

async fn certificate_usage(
    state: &ApiState,
    certs: &[db::CertRow],
) -> Result<HashMap<String, Vec<String>>, AppError> {
    let managed: HashSet<_> = certs.iter().map(|cert| cert.domain.as_str()).collect();
    let config = state.app_state.config.load_full();
    let cache = state.app_state.cert_cache.read().await;
    let cert_dir = &state.app_state.cert_dir;
    let mut available = HashMap::new();
    let mut usage = HashMap::<String, Vec<String>>::new();
    let mut names: HashSet<_> = config.host_routes.keys().cloned().collect();

    for (primary, host) in &config.hosts {
        if let Some(selected) = &host.certificate_domain {
            usage
                .entry(selected.clone())
                .or_default()
                .push(primary.clone());
        }
    }

    if config.host_routes.keys().any(|name| name.starts_with("*.")) {
        for cert in certs {
            names.extend(cert.domain.split(',').map(str::to_owned));
        }
    }

    for name in names {
        let route = match name.strip_prefix("*.") {
            Some(suffix) => config.wildcard_route(suffix),
            None => config.route(&name),
        };
        let Some((primary, host)) = route else {
            continue;
        };
        let selected = host
            .certificate_domain
            .as_deref()
            .filter(|cert| certificate_covers_domain(cert, &name));
        let candidates = cache.candidates(&name, selected);
        for candidate in candidates {
            let present = match available.get(&candidate) {
                Some(&present) => present,
                None => {
                    let Some(stem) = certificate_stem(&candidate) else {
                        continue;
                    };
                    let present = cache.pairs.contains_key(&candidate)
                        || (tokio::fs::try_exists(cert_dir.join(format!("{stem}.crt"))).await?
                            && tokio::fs::try_exists(cert_dir.join(format!("{stem}.key"))).await?);
                    available.insert(candidate.clone(), present);
                    present
                }
            };
            if present {
                if managed.contains(candidate.as_str()) {
                    usage.entry(candidate).or_default().push(primary.to_owned());
                }
                break;
            }
        }
    }

    for domains in usage.values_mut() {
        domains.sort_unstable();
        domains.dedup();
    }
    Ok(usage)
}

pub async fn delete_cert_handler(
    claims: Claims,
    State(state): State<ApiState>,
    AxumPath(id): AxumPath<i64>,
) -> Result<StatusCode, AppError> {
    if !claims.can_manage_hosts() {
        return Err(AppError::Forbidden("Insufficient permissions".to_string()));
    }

    // Let file and database changes finish if the request disconnects.
    tokio::spawn(delete_managed_certificate(state, claims, id))
        .await
        .map_err(std::io::Error::other)?
}

async fn delete_managed_certificate(
    state: ApiState,
    claims: Claims,
    id: i64,
) -> Result<StatusCode, AppError> {
    let _changes = state.app_state.cert_changes.lock().await;
    let rows = db::get_all_certs(&state.db_pool).await?;
    let cert = rows
        .iter()
        .find(|cert| cert.id == id)
        .ok_or_else(|| AppError::NotFound(format!("Certificate {id} not found")))?;
    let domain = cert.domain.clone();
    let stem = certificate_stem(&domain)
        .filter(|name| name != "default")
        .ok_or_else(|| AppError::BadRequest("Invalid managed certificate name".to_string()))?;
    if let Some(hosts) = certificate_usage(&state, &rows).await?.get(&domain) {
        return Err(AppError::Conflict(format!(
            "Certificate is used by {}",
            hosts.join(", ")
        )));
    }

    let mut cache = state.app_state.cert_cache.write().await;
    let mut transaction = state.db_pool.begin().await?;
    db::delete_cert(&mut transaction, id).await?;
    let cert_dir = &state.app_state.cert_dir;
    let backup = if cert_dir.try_exists()? {
        Some(tempfile::tempdir_in(cert_dir)?)
    } else {
        None
    };
    let mut moved = Vec::new();
    let result = async {
        if let Some(backup) = &backup {
            for ext in ["crt", "key"] {
                let filename = format!("{stem}.{ext}");
                let source = cert_dir.join(&filename);
                let saved = backup.path().join(filename);
                match fs::rename(&source, &saved) {
                    Ok(()) => moved.push((source, saved)),
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                    Err(error) => return Err(AppError::from(error)),
                }
            }
        }
        transaction.commit().await?;
        Ok(())
    }
    .await;

    if let Err(error) = result {
        let mut restore_failed = false;
        for (source, saved) in moved {
            if let Err(error) = fs::rename(&saved, &source) {
                restore_failed = true;
                tracing::error!(%error, ?saved, "Could not restore certificate file");
            }
        }
        if restore_failed {
            if let Some(backup) = backup {
                let path = backup.keep();
                tracing::error!(?path, "Retained certificate rollback files");
            }
        }
        return Err(error);
    }

    cache.remove(&domain);
    drop(cache);
    let _ = db::insert_audit_log(
        &state.db_pool,
        &claims.sub,
        Some(claims.user_id),
        "delete",
        "certificate",
        Some(&domain),
        None,
        None,
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn upload_cert(
    claims: Claims,
    State(state): State<ApiState>,
    mut multipart: Multipart,
) -> Result<StatusCode, AppError> {
    // Operator 이상만 인증서 업로드 가능
    if !claims.can_manage_hosts() {
        return Err(AppError::Forbidden("Insufficient permissions".to_string()));
    }

    let mut cert_data = None;
    let mut key_data = None;
    let mut domain = None;

    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| AppError::BadRequest(e.to_string()))?
    {
        let name = field.name().unwrap_or("").to_string();
        if name == "domain" {
            if let Ok(txt) = field.text().await {
                domain = Some(txt);
            }
        } else if name == "cert" {
            if let Ok(bytes) = field.bytes().await {
                cert_data = Some(bytes);
            }
        } else if name == "key" {
            if let Ok(bytes) = field.bytes().await {
                key_data = Some(bytes);
            }
        }
    }

    if let (Some(d), Some(c), Some(k)) = (domain, cert_data, key_data) {
        let d = certificate_domain(&d)
            .ok_or_else(|| AppError::BadRequest("Invalid certificate domain".to_string()))?;
        let cert_dir = Path::new("data/certs/custom");
        if !cert_dir.exists() {
            fs::create_dir_all(cert_dir)?;
        }
        let cert_path = cert_dir.join(format!("{}.crt", d));
        let key_path = cert_dir.join(format!("{}.key", d));

        fs::write(&cert_path, c)?;
        fs::write(&key_path, k)?;

        // 감사 로그
        let _ = db::insert_audit_log(
            &state.db_pool,
            &claims.sub,
            Some(claims.user_id),
            "upload",
            "certificate",
            Some(&d),
            Some(&format!("Uploaded custom certificate for {}", d)),
            None,
        )
        .await;

        tracing::info!("💾 Custom certificate uploaded for {}", d);
        return Ok(StatusCode::CREATED);
    }
    Err(AppError::BadRequest(
        "Missing domain, cert, or key".to_string(),
    ))
}

pub async fn list_dns_providers(
    _: Claims,
    State(state): State<ApiState>,
) -> Result<Json<Vec<DnsProviderRes>>, AppError> {
    let rows = db::get_all_dns_providers(&state.db_pool).await?;
    Ok(Json(
        rows.into_iter()
            .map(|r| DnsProviderRes {
                id: r.id,
                name: r.name,
                provider_type: r.provider_type,
                created_at: r.created_at,
            })
            .collect(),
    ))
}

pub async fn create_dns_provider_handler(
    claims: Claims,
    State(state): State<ApiState>,
    Json(payload): Json<CreateDnsProviderReq>,
) -> Result<StatusCode, AppError> {
    // Operator 이상만 DNS Provider 생성 가능
    if !claims.can_manage_hosts() {
        return Err(AppError::Forbidden("Insufficient permissions".to_string()));
    }

    let id = db::create_dns_provider(
        &state.db_pool,
        &payload.name,
        &payload.provider_type,
        &payload.credentials,
    )
    .await?;

    // 감사 로그
    let _ = db::insert_audit_log(
        &state.db_pool,
        &claims.sub,
        Some(claims.user_id),
        "create",
        "dns_provider",
        Some(&id.to_string()),
        Some(&format!(
            "Created DNS provider: {} ({})",
            payload.name, payload.provider_type
        )),
        None,
    )
    .await;
    Ok(StatusCode::CREATED)
}

pub async fn delete_dns_provider_handler(
    claims: Claims,
    State(state): State<ApiState>,
    AxumPath(id): AxumPath<i64>,
) -> Result<StatusCode, AppError> {
    // Operator 이상만 DNS Provider 삭제 가능
    if !claims.can_manage_hosts() {
        return Err(AppError::Forbidden("Insufficient permissions".to_string()));
    }

    // Keep renewal credentials until their last dependent certificate is removed.
    let _acme = state
        .app_state
        .acme_lock
        .try_lock()
        .map_err(|_| AppError::Conflict("A certificate request is running".into()))?;
    if db::get_all_certs(&state.db_pool)
        .await?
        .iter()
        .any(|cert| cert.provider_id == Some(id))
    {
        return Err(AppError::Conflict(
            "DNS provider is needed for certificate renewal".into(),
        ));
    }
    db::delete_dns_provider(&state.db_pool, id).await?;

    // 감사 로그
    let _ = db::insert_audit_log(
        &state.db_pool,
        &claims.sub,
        Some(claims.user_id),
        "delete",
        "dns_provider",
        Some(&id.to_string()),
        Some("Deleted DNS provider"),
        None,
    )
    .await;

    Ok(StatusCode::OK)
}
