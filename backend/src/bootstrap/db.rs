use crate::auth;
use crate::db;
use tracing;

pub async fn init_db(db_url: &str) -> Result<crate::db::DbPool, Box<dyn std::error::Error>> {
    // Ensure database directory exists
    if let Some(path_str) = db_url.strip_prefix("sqlite:") {
        let path_part = path_str.split("?").next().unwrap_or(path_str);
        let path = std::path::Path::new(path_part);
        if let Some(parent) = path.parent() {
            if !parent.exists() {
                std::fs::create_dir_all(parent)?;
                tracing::info!("📂 Created database directory: {:?}", parent);
            }
        }
    }

    // 2. DB 초기화
    let pool = db::init_db(db_url).await?;

    let password = std::env::var("PPM_INITIAL_ADMIN_PASSWORD").ok();
    bootstrap_admin(&pool, password.as_deref()).await?;
    Ok(pool)
}

async fn bootstrap_admin(
    pool: &db::DbPool,
    password: Option<&str>,
) -> Result<(), Box<dyn std::error::Error>> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let admin_hash =
        sqlx::query_scalar::<_, String>("SELECT password_hash FROM users WHERE username = 'admin'")
            .fetch_optional(&mut *tx)
            .await?;
    let initialized: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM users) OR EXISTS(SELECT 1 FROM sqlite_sequence WHERE name = 'users' AND seq > 0)"
    ).fetch_one(&mut *tx).await?;
    // The old release seeded this password. Rotate only that exact legacy credential.
    let rotate = match admin_hash {
        Some(hash) => bcrypt::verify("changeme", &hash)?,
        None => false,
    };
    if !initialized || rotate {
        let password = password.ok_or(
            "Set PPM_INITIAL_ADMIN_PASSWORD to initialize the admin or replace the legacy default",
        )?;
        auth::validate_new_password(password)
            .map_err(|why| format!("Invalid PPM_INITIAL_ADMIN_PASSWORD. {why}"))?;
        let hash = auth::hash_password(password)?;
        if rotate {
            sqlx::query("UPDATE users SET password_hash = ? WHERE username = 'admin'")
                .bind(hash)
                .execute(&mut *tx)
                .await?;
        } else {
            sqlx::query(
                "INSERT INTO users (username, password_hash, role) VALUES ('admin', ?, 'admin')",
            )
            .bind(hash)
            .execute(&mut *tx)
            .await?;
        }
    }
    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn first_start_requires_a_secret_and_never_resets_a_custom_password() {
        let pool = db::init_db("sqlite::memory:").await.unwrap();
        for invalid in [None, Some(""), Some("changeme"), Some("              ")] {
            assert!(bootstrap_admin(&pool, invalid).await.is_err());
        }
        assert!(db::get_all_users(&pool).await.unwrap().is_empty());
        bootstrap_admin(&pool, Some("test-initial-password"))
            .await
            .unwrap();
        let admin = db::get_user_full(&pool, "admin").await.unwrap().unwrap();
        assert_eq!(admin.role, "admin");
        assert!(auth::verify_password(
            "test-initial-password",
            &admin.password_hash
        ));
        bootstrap_admin(&pool, Some("test-different-password"))
            .await
            .unwrap();
        assert_eq!(
            db::get_user_full(&pool, "admin")
                .await
                .unwrap()
                .unwrap()
                .password_hash,
            admin.password_hash
        );
        db::delete_user(&pool, admin.id).await.unwrap();
        bootstrap_admin(&pool, Some("test-initial-password"))
            .await
            .unwrap();
        assert!(db::get_all_users(&pool).await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn existing_installation_without_the_bootstrap_username_is_unchanged() {
        let pool = db::init_db("sqlite::memory:").await.unwrap();
        db::create_user_with_role(&pool, "owner", "fixture", "admin")
            .await
            .unwrap();
        bootstrap_admin(&pool, None).await.unwrap();
        assert!(db::get_user_full(&pool, "admin").await.unwrap().is_none());
    }

    #[tokio::test]
    async fn legacy_installation_rotates_only_the_seeded_password_and_persists_revocation() {
        let tmp = tempfile::tempdir().unwrap();
        let url = format!("sqlite:{}?mode=rwc", tmp.path().join("legacy.db").display());
        let legacy = db::DbPool::connect(&url).await.unwrap();
        sqlx::query("CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, role TEXT NOT NULL, created_at INTEGER NOT NULL, last_login INTEGER)")
            .execute(&legacy).await.unwrap();
        sqlx::query("INSERT INTO users (username, password_hash, role, created_at) VALUES ('admin', ?, 'admin', 42), ('staff', 'fixture', 'operator', 84)")
            .bind(bcrypt::hash("changeme", 4).unwrap()).execute(&legacy).await.unwrap();
        legacy.close().await;
        let pool = db::init_db(&url).await.unwrap();
        assert!(bootstrap_admin(&pool, None).await.is_err());
        bootstrap_admin(&pool, Some("migration-fixture-password"))
            .await
            .unwrap();
        pool.close().await;
        let pool = db::init_db(&url).await.unwrap();
        bootstrap_admin(&pool, None).await.unwrap();
        let admin = db::get_user_full(&pool, "admin").await.unwrap().unwrap();
        assert_eq!(
            (admin.id, admin.created_at, admin.session_version),
            (1, 42, 1)
        );
        assert!(auth::verify_password(
            "migration-fixture-password",
            &admin.password_hash
        ));
        let staff = db::get_user_full(&pool, "staff").await.unwrap().unwrap();
        assert_eq!(staff.role, "operator");
        assert_eq!(staff.session_version, 0);
    }
}
