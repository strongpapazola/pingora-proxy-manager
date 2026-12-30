pub mod handlers;
pub mod types;

use crate::db::DbPool;
use crate::state::AppState;
use crate::stream_manager::StreamManager;
use axum::{
    routing::{delete, get, patch, post, put},
    Router,
};
use metrics_exporter_prometheus::PrometheusHandle;
use std::sync::Arc;
use tokio::sync::Mutex;
use tower_http::{
    cors::CorsLayer,
    services::{ServeDir, ServeFile},
};

// Handlers
use handlers::access_lists::*;
use handlers::auth::*;
use handlers::certs::*;
use handlers::hosts::*;
use handlers::stats::*;
use handlers::streams::*;
use handlers::users::*;

#[derive(Clone)]
pub struct ApiState {
    pub jwt: Arc<crate::auth::JwtKeys>,
    pub app_state: Arc<AppState>,
    pub db_pool: DbPool,
    pub prometheus_handle: PrometheusHandle,
    pub stream_manager: Arc<StreamManager>,
    config_reload: Arc<Mutex<()>>,
}

pub fn router(
    app_state: Arc<AppState>,
    db_pool: DbPool,
    prometheus_handle: PrometheusHandle,
    stream_manager: Arc<StreamManager>,
    jwt: crate::auth::JwtKeys,
) -> Router {
    let state = ApiState {
        jwt: Arc::new(jwt),
        app_state,
        db_pool,
        prometheus_handle,
        stream_manager,
        config_reload: Arc::new(Mutex::new(())),
    };

    let serve_dir = ServeDir::new("static").not_found_service(ServeFile::new("static/index.html"));

    // 인증이 필요한 API 라우터
    let protected_api = Router::new()
        // Hosts
        .route("/hosts", get(list_hosts).post(add_host))
        .route("/hosts/{domain}", delete(delete_host_handler))
        .route("/hosts/{domain}/status", patch(update_host_status))
        .route(
            "/hosts/{domain}/locations",
            post(add_location).delete(delete_location_handler),
        )
        .route(
            "/hosts/{domain}/headers",
            get(list_host_headers).post(add_header_to_host),
        )
        .route(
            "/hosts/{domain}/headers/{header_id}",
            delete(delete_host_header),
        )
        // Certs
        .route("/certs", get(list_certs).post(request_cert))
        .route("/certs/{id}", delete(delete_cert_handler))
        .route("/certs/upload", post(upload_cert))
        // Stats & Logs
        .route("/stats/realtime", get(get_realtime_stats))
        .route("/stats/history", get(get_history_stats))
        .route("/logs", get(get_logs))
        // Streams
        .route("/streams", get(list_streams).post(add_stream))
        .route("/streams/{port}", delete(delete_stream_handler))
        // Settings
        .route(
            "/settings/error-page",
            get(get_error_page).post(update_error_page),
        )
        // Access Lists
        .route(
            "/access-lists",
            get(list_access_lists).post(create_access_list),
        )
        .route("/access-lists/{id}", delete(delete_access_list_handler))
        .route(
            "/access-lists/{id}/clients",
            post(add_access_list_client_handler),
        )
        .route(
            "/access-lists/{id}/clients/{username}",
            delete(delete_access_list_client_handler),
        )
        .route("/access-lists/{id}/ips", post(add_access_list_ip_handler))
        .route(
            "/access-lists/{id}/ips/{ip}",
            delete(delete_access_list_ip_handler),
        )
        // DNS Providers
        .route(
            "/dns-providers",
            get(list_dns_providers).post(create_dns_provider_handler),
        )
        .route("/dns-providers/{id}", delete(delete_dns_provider_handler))
        // User Management (Admin only)
        .route("/users", get(list_users).post(create_user_handler))
        .route(
            "/users/{id}",
            put(update_user_handler).delete(delete_user_handler),
        )
        .route("/users/me", get(get_current_user))
        .route("/users/me/password", put(change_own_password))
        // Audit Logs
        .route("/audit-logs", get(get_audit_logs_handler));

    // 전체 라우터 조립
    Router::new()
        .route("/api/login", post(login_handler))
        .route("/metrics", get(metrics_handler))
        .nest("/api", protected_api)
        .fallback_service(serve_dir)
        .layer(CorsLayer::permissive())
        .with_state(state)
}

// Shared helper function used by handlers
pub(crate) async fn sync_state(state: &ApiState) {
    let _reload = state.config_reload.lock().await;
    match crate::config::loader::ConfigLoader::load_from_db(&state.db_pool).await {
        Ok(config) => {
            state.app_state.update_config(config);
            tracing::info!("♻️ State synced with DB");
        }
        Err(e) => {
            tracing::error!("❌ Failed to sync state from DB: {}", e);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::{header::AUTHORIZATION, HeaderValue, StatusCode};
    use axum_test::TestServer;
    use metrics_exporter_prometheus::PrometheusBuilder;
    use serde_json::json;

    fn test_server(state: Arc<AppState>, pool: DbPool) -> TestServer {
        let streams = Arc::new(StreamManager::new(pool.clone()));
        let metrics = PrometheusBuilder::new().build_recorder().handle();
        let jwt =
            crate::auth::JwtKeys::new("disposable-key-for-isolated-authentication-tests").unwrap();
        TestServer::new(router(state, pool, metrics, streams, jwt)).unwrap()
    }

    async fn login(server: &TestServer, username: &str, password: &str) -> String {
        let response = server
            .post("/api/login")
            .json(&json!({ "username":username, "password":password }))
            .await;
        response.assert_status(StatusCode::OK);
        response.json::<serde_json::Value>()["token"]
            .as_str()
            .unwrap()
            .to_owned()
    }

    async fn operator_server(state: Arc<AppState>, pool: DbPool) -> TestServer {
        let hash = bcrypt::hash("operator-fixture", 4).unwrap();
        crate::db::create_user_with_role(&pool, "operator", &hash, "operator")
            .await
            .unwrap();
        let mut server = test_server(state, pool);
        let token = login(&server, "operator", "operator-fixture").await;
        server.add_header(
            AUTHORIZATION,
            HeaderValue::from_str(&format!("Bearer {token}")).unwrap(),
        );
        server
    }

    #[tokio::test]
    async fn login_and_host_creation_log_the_same_operator() {
        let pool = crate::db::init_db("sqlite::memory:").await.unwrap();
        let server = operator_server(Arc::new(AppState::new()), pool.clone()).await;
        server
            .post("/api/hosts")
            .json(&json!({"domain": "audit.test", "target": "localhost:8080"}))
            .await
            .assert_status(StatusCode::CREATED);

        let operator = crate::db::get_user_full(&pool, "operator")
            .await
            .unwrap()
            .unwrap();
        let logs = crate::db::get_audit_logs_by_user(&pool, "operator", 10)
            .await
            .unwrap();
        assert_eq!(logs.len(), 2);
        for log in &logs {
            assert_eq!(log.user_id, Some(operator.id));
            assert!(log.ip_address.is_none());
        }
        let login = logs.iter().find(|log| log.action == "login").unwrap();
        assert_eq!(login.resource_type, "session");
        assert!(login.resource_id.is_none());
        assert!(login.details.is_none());
        let host = logs.iter().find(|log| log.action == "create").unwrap();
        assert_eq!(host.resource_type, "host");
        assert_eq!(host.resource_id.as_deref(), Some("audit.test"));
        assert!(host.details.as_deref().unwrap().contains("localhost:8080"));
    }

    #[tokio::test]
    async fn role_password_and_deletion_revoke_sessions_across_restarts() {
        let pool = crate::db::init_db("sqlite::memory:").await.unwrap();
        let hash = bcrypt::hash("fixture-pass", 4).unwrap();
        crate::db::create_user_with_role(&pool, "owner", &hash, "admin")
            .await
            .unwrap();
        let id = crate::db::create_user_with_role(&pool, "staff", &hash, "operator")
            .await
            .unwrap();
        let path = format!("/api/users/{id}");
        let server = test_server(Arc::new(AppState::new()), pool.clone());
        let owner = login(&server, "owner", "fixture-pass").await;
        let old = login(&server, "staff", "fixture-pass").await;
        server
            .get("/api/hosts")
            .authorization_bearer(&old)
            .await
            .assert_status(StatusCode::OK);
        server
            .put(&path)
            .authorization_bearer(&owner)
            .json(&json!({"role":"viewer","password":"short"}))
            .await
            .assert_status(StatusCode::BAD_REQUEST);
        server
            .get("/api/hosts")
            .authorization_bearer(&old)
            .await
            .assert_status(StatusCode::OK);
        for role in ["viewer", "operator"] {
            server
                .put(&path)
                .authorization_bearer(&owner)
                .json(&json!({"role":role}))
                .await
                .assert_status(StatusCode::OK);
            server
                .get("/api/hosts")
                .authorization_bearer(&old)
                .await
                .assert_status(StatusCode::UNAUTHORIZED);
        }
        let current = login(&server, "staff", "fixture-pass").await;
        server
            .put(&path)
            .authorization_bearer(&owner)
            .json(&json!({"password":"admin-reset-pass"}))
            .await
            .assert_status(StatusCode::OK);
        server
            .get("/api/users/me")
            .authorization_bearer(&current)
            .await
            .assert_status(StatusCode::UNAUTHORIZED);
        let reset = login(&server, "staff", "admin-reset-pass").await;
        server
            .put("/api/users/me/password")
            .authorization_bearer(&reset)
            .json(&json!({
                "current_password":"admin-reset-pass", "new_password":"staff-final-pass"
            }))
            .await
            .assert_status(StatusCode::OK);
        let server = test_server(Arc::new(AppState::new()), pool.clone());
        server
            .get("/api/users/me")
            .authorization_bearer(&reset)
            .await
            .assert_status(StatusCode::UNAUTHORIZED);
        let last = login(&server, "staff", "staff-final-pass").await;
        server
            .delete(&path)
            .authorization_bearer(&owner)
            .await
            .assert_status(StatusCode::OK);
        server
            .get("/api/hosts")
            .authorization_bearer(&last)
            .await
            .assert_status(StatusCode::UNAUTHORIZED);
        crate::db::create_user_with_role(&pool, "staff", &hash, "operator")
            .await
            .unwrap();
        server
            .get("/api/hosts")
            .authorization_bearer(&old)
            .await
            .assert_status(StatusCode::UNAUTHORIZED);
        server
            .get("/api/users")
            .authorization_bearer(&owner)
            .await
            .assert_status(StatusCode::OK);
    }

    #[tokio::test]
    async fn multi_domain_certificate_validation_selection_and_removal() {
        use crate::certificate_names::CertificateNames;
        let pool = crate::db::init_db("sqlite::memory:").await.unwrap();
        let temp = tempfile::tempdir().unwrap();
        let mut state = AppState::new();
        state.cert_dir = temp.path().to_path_buf();
        let names = CertificateNames::parse("example.test, *.example.test").unwrap();
        crate::db::create_dns_provider(&pool, "test", "cloudflare", "fixture")
            .await
            .unwrap();
        crate::db::upsert_cert(&pool, &names.key(), i64::MAX, Some(1))
            .await
            .unwrap();
        let row = crate::db::get_all_certs(&pool).await.unwrap().remove(0);
        state.cert_cache.write().await.index(&row.domain);
        for ext in ["crt", "key"] {
            std::fs::write(
                temp.path().join(format!("{}.{ext}", names.file_stem())),
                b"fixture",
            )
            .unwrap();
        }
        let state = Arc::new(state);
        let server = operator_server(state.clone(), pool).await;
        for invalid in [
            "example.test, *.example.test",
            "example.test,",
            "https://example.test",
        ] {
            server
                .post("/api/certs")
                .json(&json!({"domain":invalid, "email":"test@example.test"}))
                .await
                .assert_status(StatusCode::BAD_REQUEST);
        }
        let mut payload = json!({"domain": "www.example.test", "target": "localhost:8080"});
        server
            .delete("/api/dns-providers/1")
            .await
            .assert_status(StatusCode::CONFLICT);
        server
            .post("/api/hosts")
            .json(&payload)
            .await
            .assert_status(StatusCode::CREATED);
        let cert_path = format!("/api/certs/{}", row.id);
        let listed: Vec<serde_json::Value> = server.get("/api/certs").await.json();
        assert_eq!(listed[0]["used_by"], json!(["www.example.test"]));
        server
            .delete(&cert_path)
            .await
            .assert_status(StatusCode::CONFLICT);
        payload["certificate_domain"] = json!("*.example.test, example.test");
        payload["aliases"] = json!(["example.test"]);
        server
            .post("/api/hosts")
            .json(&payload)
            .await
            .assert_status(StatusCode::CREATED);
        assert_eq!(
            state.config.load().selected_certificate("example.test"),
            Some(row.domain.as_str())
        );
        payload["aliases"] = json!(["deep.www.example.test"]);
        server
            .post("/api/hosts")
            .json(&payload)
            .await
            .assert_status(StatusCode::BAD_REQUEST);
        server
            .delete(&cert_path)
            .await
            .assert_status(StatusCode::CONFLICT);
        server
            .delete("/api/hosts/www.example.test")
            .await
            .assert_status_success();
        server
            .post("/api/hosts")
            .json(&json!({"domain":"*.example.test","target":"localhost:8080"}))
            .await
            .assert_status(StatusCode::CREATED);
        server
            .delete(&cert_path)
            .await
            .assert_status(StatusCode::CONFLICT);
        for ext in ["crt", "key"] {
            std::fs::write(
                temp.path().join(format!("*.example.test.{ext}")),
                b"direct wildcard",
            )
            .unwrap();
        }
        server
            .delete(&cert_path)
            .await
            .assert_status(StatusCode::NO_CONTENT);
        server
            .delete("/api/dns-providers/1")
            .await
            .assert_status_success();
        assert!(!state
            .cert_cache
            .read()
            .await
            .candidates("www.example.test", None)
            .contains(&row.domain));
        assert!(!temp
            .path()
            .join(format!("{}.key", names.file_stem()))
            .exists());
    }

    #[tokio::test]
    async fn host_controls_preserve_config_and_apply_selected_certificate() {
        let pool = crate::db::init_db("sqlite::memory:").await.unwrap();
        let wildcard = "*.example.test";
        let domain = "proxy.example.test";
        crate::db::upsert_cert(&pool, wildcard, i64::MAX, None)
            .await
            .unwrap();
        crate::db::upsert_cert(&pool, domain, i64::MAX, None)
            .await
            .unwrap();
        let wildcard_id = crate::db::get_cert(&pool, wildcard)
            .await
            .unwrap()
            .unwrap()
            .id;
        let temp = tempfile::tempdir().unwrap();
        let mut state = AppState::new();
        state.cert_dir = temp.path().to_path_buf();
        let state = Arc::new(state);
        for name in [wildcard, domain] {
            for ext in ["crt", "key"] {
                std::fs::write(temp.path().join(format!("{name}.{ext}")), b"test fixture").unwrap();
            }
        }
        let server = operator_server(state.clone(), pool).await;

        let target = "localhost:8080";
        let hosts_path = "/api/hosts";
        let status_path = "/api/hosts/proxy.example.test/status";
        let alias = "alias.example.test";
        let mut payload = json!({
            "domain": domain,
            "target": target,
            "certificate_domain": wildcard,
            "aliases": [alias],
            "hsts_enabled": true,
            "hsts_subdomains": true
        });
        server
            .post(hosts_path)
            .json(&payload)
            .await
            .assert_status(StatusCode::CREATED);
        assert_eq!(
            state
                .config
                .load()
                .route(domain)
                .unwrap()
                .1
                .certificate_domain
                .as_deref()
                .unwrap(),
            wildcard
        );
        let cert_path = format!("/api/certs/{wildcard_id}");
        let host_id = state.get_host_config(domain).unwrap().id;
        assert_eq!(state.get_host_config(alias).unwrap().targets, vec![target]);
        server
            .post(hosts_path)
            .json(&json!({"domain": alias, "target": target}))
            .await
            .assert_status(StatusCode::CONFLICT);
        let find_usage = |certs: Vec<serde_json::Value>, domain: &str| {
            certs
                .into_iter()
                .find(|cert| cert["domain"] == domain)
                .unwrap()["used_by"]
                .clone()
        };
        assert_eq!(
            find_usage(server.get("/api/certs").await.json(), wildcard),
            json!([domain])
        );
        assert_eq!(
            find_usage(server.get("/api/certs").await.json(), domain),
            json!([])
        );
        server
            .delete(&cert_path)
            .await
            .assert_status(StatusCode::CONFLICT);

        server
            .patch(status_path)
            .json(&json!({"enabled": false}))
            .await
            .assert_status(StatusCode::NO_CONTENT);
        assert!(state.get_host_config(domain).is_none());
        payload
            .as_object_mut()
            .unwrap()
            .remove("certificate_domain");
        payload.as_object_mut().unwrap().remove("aliases");
        payload.as_object_mut().unwrap().remove("hsts_enabled");
        payload.as_object_mut().unwrap().remove("hsts_subdomains");
        server
            .post(hosts_path)
            .json(&payload)
            .await
            .assert_status(StatusCode::CREATED);
        let hosts: Vec<serde_json::Value> = server.get(hosts_path).await.json();
        assert_eq!(hosts[0]["id"], host_id);
        assert_eq!(hosts[0]["enabled"], false);
        assert_eq!(hosts[0]["certificate_domain"], wildcard);
        assert_eq!(hosts[0]["target"], target);
        assert_eq!(hosts[0]["aliases"], json!([alias]));
        assert_eq!(hosts[0]["hsts_enabled"], true);
        assert_eq!(hosts[0]["hsts_subdomains"], true);

        server
            .patch(status_path)
            .json(&json!({"enabled": true}))
            .await
            .assert_status(StatusCode::NO_CONTENT);
        assert_eq!(state.get_host_config(domain).unwrap().targets, vec![target]);
        payload["certificate_domain"] = json!("*.other.test");
        server
            .post(hosts_path)
            .json(&payload)
            .await
            .assert_status(StatusCode::BAD_REQUEST);
        assert_eq!(
            state
                .config
                .load()
                .route(domain)
                .unwrap()
                .1
                .certificate_domain
                .as_deref()
                .unwrap(),
            wildcard
        );

        payload["certificate_domain"] = json!(null);
        server
            .post(hosts_path)
            .json(&payload)
            .await
            .assert_status(StatusCode::CREATED);
        assert!(state
            .config
            .load()
            .route(domain)
            .unwrap()
            .1
            .certificate_domain
            .is_none());
        assert_eq!(
            find_usage(server.get("/api/certs").await.json(), wildcard),
            json!([domain])
        );
        payload["aliases"] = json!([]);
        server
            .post(hosts_path)
            .json(&payload)
            .await
            .assert_status(StatusCode::CREATED);
        assert_eq!(
            find_usage(server.get("/api/certs").await.json(), domain),
            json!([domain])
        );
        assert_eq!(
            find_usage(server.get("/api/certs").await.json(), wildcard),
            json!([])
        );

        std::fs::remove_file(temp.path().join(format!("{domain}.crt"))).unwrap();
        assert_eq!(
            find_usage(server.get("/api/certs").await.json(), wildcard),
            json!([domain])
        );
        server
            .delete(&cert_path)
            .await
            .assert_status(StatusCode::CONFLICT);
        std::fs::write(temp.path().join(format!("{domain}.crt")), b"test fixture").unwrap();
        server
            .delete(&cert_path)
            .await
            .assert_status(StatusCode::NO_CONTENT);
        assert!(!temp.path().join(format!("{wildcard}.crt")).exists());
        assert!(!temp.path().join(format!("{wildcard}.key")).exists());
        server
            .delete(&cert_path)
            .await
            .assert_status(StatusCode::NOT_FOUND);
    }
}
