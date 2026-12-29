use crate::api::{
    sync_state,
    types::{
        CreateHeaderReq, CreateHostReq, CreateLocationReq, DeleteLocationQuery, HeaderRes, HostRes,
        LocationRes, UpdateHostStatusReq,
    },
    ApiState,
};
use crate::auth::Claims;
use crate::certificate_names::CertificateNames;
use crate::db;
use crate::error::AppError;
use crate::tls_manager::{certificate_covers_domain, certificate_domain};
use axum::{
    extract::{Json, Path as AxumPath, Query, State},
    http::StatusCode,
};
use std::collections::HashSet;

fn to_i64_opt(value: Option<u64>) -> Option<i64> {
    value.and_then(|v| i64::try_from(v).ok())
}

fn sanitize_optional_i64(value: Option<i64>) -> Option<i64> {
    value.filter(|v| *v > 0)
}

pub async fn list_hosts(
    _: Claims,
    State(state): State<ApiState>,
) -> Result<Json<Vec<HostRes>>, AppError> {
    let hosts = state.app_state.config.load();
    let res: Vec<HostRes> = hosts
        .hosts
        .iter()
        .map(|(d, c)| HostRes {
            domain: d.clone(),
            enabled: c.enabled,
            aliases: c.aliases.clone(),
            hsts_enabled: c.hsts_enabled,
            hsts_subdomains: c.hsts_subdomains,
            certificate_domain: c.certificate_domain.clone(),
            // Join Vec<String> back to String for API compatibility
            target: c.targets.join(","),
            scheme: c.scheme.clone(),
            ssl_forced: c.ssl_forced,
            verify_ssl: c.verify_ssl,
            redirect_to: c.redirect_to.clone(),
            redirect_status: c.redirect_status,
            upstream_sni: c.upstream_sni.clone(),
            connection_timeout_ms: to_i64_opt(c.connection_timeout_ms),
            read_timeout_ms: to_i64_opt(c.read_timeout_ms),
            write_timeout_ms: to_i64_opt(c.write_timeout_ms),
            max_request_body_bytes: to_i64_opt(c.max_request_body_bytes),
            // Need to map locations too because they also have targets: Vec<String>
            locations: c
                .locations
                .iter()
                .map(|loc| LocationRes {
                    path: loc.path.clone(),
                    target: loc.targets.join(","),
                    scheme: loc.scheme.clone(),
                    rewrite: loc.rewrite,
                    verify_ssl: loc.verify_ssl,
                    upstream_sni: loc.upstream_sni.clone(),
                    connection_timeout_ms: to_i64_opt(loc.connection_timeout_ms),
                    read_timeout_ms: to_i64_opt(loc.read_timeout_ms),
                    write_timeout_ms: to_i64_opt(loc.write_timeout_ms),
                    max_request_body_bytes: to_i64_opt(loc.max_request_body_bytes),
                })
                .collect(),
            access_list_id: c.access_list_id,
            headers: c
                .headers
                .iter()
                .map(|h| HeaderRes {
                    id: h.id,
                    name: h.name.clone(),
                    value: h.value.clone(),
                    target: h.target.clone(),
                })
                .collect(),
        })
        .collect();
    Ok(Json(res))
}

pub async fn add_host(
    claims: Claims,
    State(state): State<ApiState>,
    Json(payload): Json<CreateHostReq>,
) -> Result<StatusCode, AppError> {
    if !claims.can_manage_hosts() {
        return Err(AppError::Forbidden("Insufficient permissions".to_string()));
    }

    if !payload
        .target
        .split(',')
        .any(|target| !target.trim().is_empty())
        && !payload
            .redirect_to
            .as_deref()
            .is_some_and(|target| !target.trim().is_empty())
    {
        return Err(AppError::BadRequest(
            "An upstream target or redirect URL is required".to_string(),
        ));
    }

    let _cert_changes = state.app_state.cert_changes.lock().await;
    let name = certificate_domain(payload.domain.trim())
        .ok_or_else(|| AppError::BadRequest("Invalid proxy host domain".to_string()))?;
    let hosts = db::get_all_hosts(&state.db_pool).await?;
    let existing = hosts
        .iter()
        .find(|host| host.domain == payload.domain)
        .or_else(|| {
            hosts
                .iter()
                .find(|host| certificate_domain(&host.domain).as_deref() == Some(&name))
        });
    let domain = existing.map_or(name.as_str(), |host| host.domain.as_str());

    let mut names = HashSet::from([name.clone()]);
    let aliases = payload
        .aliases
        .as_deref()
        .or_else(|| existing.map(|host| host.aliases.as_slice()))
        .unwrap_or_default()
        .iter()
        .map(|alias| {
            certificate_domain(alias.trim())
                .ok_or_else(|| AppError::BadRequest(format!("Invalid proxy host domain: {alias}")))
        })
        .collect::<Result<Vec<_>, _>>()?
        .into_iter()
        .filter(|alias| names.insert(alias.clone()))
        .collect::<Vec<_>>();
    for host in hosts.iter().filter(|host| host.domain != domain) {
        for claimed in std::iter::once(&host.domain).chain(host.aliases.iter()) {
            if certificate_domain(claimed).is_some_and(|claimed| names.contains(&claimed)) {
                return Err(AppError::Conflict(format!(
                    "Domain {claimed} is assigned to another proxy host"
                )));
            }
        }
    }

    let certificate = match payload.certificate_domain.as_ref() {
        Some(Some(name)) => {
            let name = if name.contains(',') {
                CertificateNames::parse(name)
                    .map_err(|e| AppError::BadRequest(e.into()))?
                    .key()
            } else {
                certificate_domain(name)
                    .ok_or_else(|| AppError::BadRequest("Invalid certificate name".to_string()))?
            };
            if db::get_cert(&state.db_pool, &name).await?.is_none() {
                return Err(AppError::BadRequest(
                    "The selected certificate is unavailable".to_string(),
                ));
            }
            Some(Some(name))
        }
        Some(None) => Some(None),
        None => None,
    };
    let selected = match &certificate {
        Some(name) => name.as_deref(),
        None => existing.and_then(|host| host.certificate_domain.as_deref()),
    };
    if let Some(selected) = selected {
        if names
            .iter()
            .any(|name| !certificate_covers_domain(selected, name))
        {
            return Err(AppError::BadRequest(
                "The selected certificate must cover every proxy host domain".to_string(),
            ));
        }
    }

    let scheme = payload.scheme.clone().unwrap_or_else(|| "http".to_string());
    let ssl_forced = payload.ssl_forced.unwrap_or(false);
    let hsts_enabled = payload
        .hsts_enabled
        .unwrap_or_else(|| existing.is_some_and(|host| host.hsts_enabled));
    let hsts_subdomains = hsts_enabled
        && payload
            .hsts_subdomains
            .unwrap_or_else(|| existing.is_some_and(|host| host.hsts_subdomains));
    let verify_ssl = payload.verify_ssl.unwrap_or(true);
    let redirect_status = payload.redirect_status.unwrap_or(301);
    let connection_timeout_ms = sanitize_optional_i64(payload.connection_timeout_ms);
    let read_timeout_ms = sanitize_optional_i64(payload.read_timeout_ms);
    let write_timeout_ms = sanitize_optional_i64(payload.write_timeout_ms);
    let max_request_body_bytes = sanitize_optional_i64(payload.max_request_body_bytes);

    let is_update = existing.is_some();

    db::upsert_host(
        &state.db_pool,
        db::UpsertHostParams {
            domain,
            aliases: &aliases,
            hsts_enabled,
            hsts_subdomains,
            certificate_domain: certificate.as_ref().map(|name| name.as_deref()),
            target: &payload.target, // DB expects String, so this is fine (CSV)
            scheme: &scheme,
            ssl_forced,
            verify_ssl,
            upstream_sni: payload.upstream_sni.as_deref(),
            connection_timeout_ms,
            read_timeout_ms,
            write_timeout_ms,
            max_request_body_bytes,
            redirect_to: payload.redirect_to.as_deref(),
            redirect_status,
            access_list_id: payload.access_list_id,
        },
    )
    .await?;

    let action = if is_update { "update" } else { "create" };
    let details = format!(
        "domain={}, aliases={:?}, target={}, scheme={}, ssl_forced={}, hsts_enabled={}, hsts_subdomains={}, verify_ssl={}, upstream_sni={:?}, connection_timeout_ms={:?}, read_timeout_ms={:?}, write_timeout_ms={:?}, max_request_body_bytes={:?}, redirect_to={:?}, access_list_id={:?}",
        domain,
        aliases,
        payload.target,
        scheme,
        ssl_forced,
        hsts_enabled,
        hsts_subdomains,
        verify_ssl,
        payload.upstream_sni,
        connection_timeout_ms,
        read_timeout_ms,
        write_timeout_ms,
        max_request_body_bytes,
        payload.redirect_to,
        payload.access_list_id
    );
    let _ = db::insert_audit_log(
        &state.db_pool,
        &claims.sub,
        Some(claims.user_id),
        action,
        "host",
        Some(domain),
        Some(&details),
        None,
    )
    .await;

    sync_state(&state).await;
    Ok(StatusCode::CREATED)
}

pub async fn update_host_status(
    claims: Claims,
    State(state): State<ApiState>,
    AxumPath(domain): AxumPath<String>,
    Json(payload): Json<UpdateHostStatusReq>,
) -> Result<StatusCode, AppError> {
    if !claims.can_manage_hosts() {
        return Err(AppError::Forbidden("Insufficient permissions".to_string()));
    }
    let _cert_changes = state.app_state.cert_changes.lock().await;
    if !db::set_host_enabled(&state.db_pool, &domain, payload.enabled).await? {
        return Err(AppError::NotFound(format!("Host {} not found", domain)));
    }
    let action = if payload.enabled { "enable" } else { "disable" };
    let _ = db::insert_audit_log(
        &state.db_pool,
        &claims.sub,
        Some(claims.user_id),
        action,
        "host",
        Some(&domain),
        None,
        None,
    )
    .await;
    sync_state(&state).await;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn delete_host_handler(
    claims: Claims,
    State(state): State<ApiState>,
    AxumPath(domain): AxumPath<String>,
) -> Result<StatusCode, AppError> {
    if !claims.can_manage_hosts() {
        return Err(AppError::Forbidden("Insufficient permissions".to_string()));
    }
    let _cert_changes = state.app_state.cert_changes.lock().await;

    db::delete_host(&state.db_pool, &domain).await?;

    let _ = db::insert_audit_log(
        &state.db_pool,
        &claims.sub,
        Some(claims.user_id),
        "delete",
        "host",
        Some(&domain),
        Some(&format!("Deleted host: {}", domain)),
        None,
    )
    .await;

    sync_state(&state).await;
    Ok(StatusCode::OK)
}

pub async fn add_location(
    claims: Claims,
    State(state): State<ApiState>,
    AxumPath(domain): AxumPath<String>,
    Json(payload): Json<CreateLocationReq>,
) -> Result<StatusCode, AppError> {
    if !claims.can_manage_hosts() {
        return Err(AppError::Forbidden("Insufficient permissions".to_string()));
    }

    let host_id = db::get_host_id(&state.db_pool, &domain)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Host {} not found", domain)))?;

    let scheme = payload.scheme.clone().unwrap_or_else(|| "http".to_string());
    let rewrite = payload.rewrite.unwrap_or(false);
    let verify_ssl = payload.verify_ssl.unwrap_or(true);
    let connection_timeout_ms = sanitize_optional_i64(payload.connection_timeout_ms);
    let read_timeout_ms = sanitize_optional_i64(payload.read_timeout_ms);
    let write_timeout_ms = sanitize_optional_i64(payload.write_timeout_ms);
    let max_request_body_bytes = sanitize_optional_i64(payload.max_request_body_bytes);

    db::upsert_location(
        &state.db_pool,
        db::UpsertLocationParams {
            host_id,
            path: &payload.path,
            target: &payload.target, // DB expects String (CSV)
            scheme: &scheme,
            rewrite,
            verify_ssl,
            upstream_sni: payload.upstream_sni.as_deref(),
            connection_timeout_ms,
            read_timeout_ms,
            write_timeout_ms,
            max_request_body_bytes,
        },
    )
    .await?;

    let details = format!(
        "host={}, path={}, target={}, scheme={}, rewrite={}, verify_ssl={}, upstream_sni={:?}, connection_timeout_ms={:?}, read_timeout_ms={:?}, write_timeout_ms={:?}, max_request_body_bytes={:?}",
        domain, payload.path, payload.target, scheme, rewrite, verify_ssl, payload.upstream_sni, connection_timeout_ms, read_timeout_ms, write_timeout_ms, max_request_body_bytes
    );
    let _ = db::insert_audit_log(
        &state.db_pool,
        &claims.sub,
        Some(claims.user_id),
        "create",
        "location",
        Some(&format!("{}:{}", domain, payload.path)),
        Some(&details),
        None,
    )
    .await;

    sync_state(&state).await;
    Ok(StatusCode::CREATED)
}

pub async fn delete_location_handler(
    claims: Claims,
    State(state): State<ApiState>,
    AxumPath(domain): AxumPath<String>,
    Query(q): Query<DeleteLocationQuery>,
) -> Result<StatusCode, AppError> {
    if !claims.can_manage_hosts() {
        return Err(AppError::Forbidden("Insufficient permissions".to_string()));
    }

    let host_id = db::get_host_id(&state.db_pool, &domain)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Host {} not found", domain)))?;

    db::delete_location(&state.db_pool, host_id, &q.path).await?;

    let _ = db::insert_audit_log(
        &state.db_pool,
        &claims.sub,
        Some(claims.user_id),
        "delete",
        "location",
        Some(&format!("{}:{}", domain, q.path)),
        Some(&format!("Deleted location {} from host {}", q.path, domain)),
        None,
    )
    .await;

    sync_state(&state).await;
    Ok(StatusCode::OK)
}

pub async fn list_host_headers(
    _: Claims,
    State(state): State<ApiState>,
    AxumPath(domain): AxumPath<String>,
) -> Result<Json<Vec<HeaderRes>>, AppError> {
    let hosts = state.app_state.config.load();
    let host_config = hosts
        .hosts
        .get(&domain)
        .ok_or_else(|| AppError::NotFound(format!("Host {} not found", domain)))?;

    Ok(Json(
        host_config
            .headers
            .iter()
            .map(|h| HeaderRes {
                id: h.id,
                name: h.name.clone(),
                value: h.value.clone(),
                target: h.target.clone(),
            })
            .collect(),
    ))
}

pub async fn add_header_to_host(
    claims: Claims,
    State(state): State<ApiState>,
    AxumPath(domain): AxumPath<String>,
    Json(payload): Json<CreateHeaderReq>,
) -> Result<StatusCode, AppError> {
    if !claims.can_manage_hosts() {
        return Err(AppError::Forbidden("Insufficient permissions".to_string()));
    }

    let host_id = db::get_host_id(&state.db_pool, &domain)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Host {} not found", domain)))?;

    db::add_header(
        &state.db_pool,
        host_id,
        &payload.name,
        &payload.value,
        &payload.target,
    )
    .await?;

    let _ = db::insert_audit_log(
        &state.db_pool,
        &claims.sub,
        Some(claims.user_id),
        "add",
        "header",
        Some(&format!("{}:{}", domain, payload.name)),
        Some(&format!(
            "Added header '{}: {}' to host {}",
            payload.name, payload.value, domain
        )),
        None,
    )
    .await;

    sync_state(&state).await;
    Ok(StatusCode::CREATED)
}

pub async fn delete_host_header(
    claims: Claims,
    State(state): State<ApiState>,
    AxumPath((domain, header_id)): AxumPath<(String, i64)>,
) -> Result<StatusCode, AppError> {
    if !claims.can_manage_hosts() {
        return Err(AppError::Forbidden("Insufficient permissions".to_string()));
    }

    db::delete_header(&state.db_pool, header_id).await?;

    let _ = db::insert_audit_log(
        &state.db_pool,
        &claims.sub,
        Some(claims.user_id),
        "delete",
        "header",
        Some(&format!("{}:{}", domain, header_id)),
        Some(&format!(
            "Deleted header ID {} from host {}",
            header_id, domain
        )),
        None,
    )
    .await;

    sync_state(&state).await;
    Ok(StatusCode::OK)
}
