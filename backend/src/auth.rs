use crate::{
    api::ApiState,
    db::{AuditActor, UserRow},
};
use axum::{
    extract::FromRequestParts,
    http::{request::Parts, StatusCode},
    response::{IntoResponse, Response},
    RequestPartsExt,
};
use axum_extra::{
    headers::{authorization::Bearer, Authorization},
    TypedHeader,
};
use jsonwebtoken::{decode, encode, Algorithm, DecodingKey, EncodingKey, Header, Validation};
use serde::{Deserialize, Serialize};
use std::time::{SystemTime, UNIX_EPOCH};

pub struct JwtKeys {
    signing: EncodingKey,
    verification: DecodingKey,
}

impl JwtKeys {
    pub fn from_env() -> Result<Self, &'static str> {
        let secret = std::env::var("JWT_SECRET").map_err(|_| "JWT_SECRET is required")?;
        Self::new(&secret)
    }

    pub fn new(secret: &str) -> Result<Self, &'static str> {
        if secret.trim().len() < 32
            || matches!(
                secret.trim(),
                "super_secret_key_change_me_in_production"
                    | "change_me_to_something_long_and_random"
            )
        {
            return Err("JWT_SECRET must be a unique random secret of at least 32 bytes");
        }
        Ok(Self {
            signing: EncodingKey::from_secret(secret.as_bytes()),
            verification: DecodingKey::from_secret(secret.as_bytes()),
        })
    }

    pub fn issue(&self, user: &UserRow) -> Result<String, AuthError> {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| AuthError::InternalServerError)?;
        let claims = Claims {
            sub: user.username.clone(),
            exp: now.as_secs() + 24 * 60 * 60,
            user_id: user.id,
            role: user.role.clone(),
            session_version: user.session_version,
        };
        encode(&Header::new(Algorithm::HS256), &claims, &self.signing)
            .map_err(|_| AuthError::InternalServerError)
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Claims {
    pub sub: String, // username
    pub exp: u64,
    pub user_id: i64, // 사용자 ID
    pub role: String, // 역할 (admin, operator, viewer)
    pub session_version: i64,
}

// 역할 정의
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub enum Role {
    Viewer = 0,   // 읽기 전용
    Operator = 1, // 호스트/스트림 관리 가능
    Admin = 2,    // 모든 권한 (사용자 관리 포함)
}

impl Role {
    pub fn from_str(s: &str) -> Self {
        match s {
            "admin" => Role::Admin,
            "operator" => Role::Operator,
            _ => Role::Viewer,
        }
    }
}

impl Claims {
    pub fn audit_actor(&self) -> AuditActor<'_> {
        AuditActor {
            username: &self.sub,
            user_id: Some(self.user_id),
            ip_address: None,
        }
    }

    pub fn role(&self) -> Role {
        Role::from_str(&self.role)
    }

    pub fn is_admin(&self) -> bool {
        self.role() == Role::Admin
    }

    pub fn can_manage_hosts(&self) -> bool {
        self.role() >= Role::Operator
    }
}

#[derive(Debug)]
pub enum AuthError {
    InvalidToken,
    InternalServerError,
}

impl IntoResponse for AuthError {
    fn into_response(self) -> Response {
        let (status, error_message) = match self {
            AuthError::InvalidToken => (StatusCode::UNAUTHORIZED, "Invalid token"),
            AuthError::InternalServerError => {
                (StatusCode::INTERNAL_SERVER_ERROR, "Internal server error")
            }
        };
        let body = axum::Json(serde_json::json!({
            "error": error_message,
        }));
        (status, body).into_response()
    }
}

// 비밀번호 해싱
pub fn hash_password(password: &str) -> Result<String, bcrypt::BcryptError> {
    bcrypt::hash(password, bcrypt::DEFAULT_COST)
}

// 비밀번호 검증
pub fn verify_password(password: &str, hash: &str) -> bool {
    bcrypt::verify(password, hash).unwrap_or(false)
}

pub fn validate_new_password(password: &str) -> Result<(), &'static str> {
    if password.len() > 72 || password.trim().chars().count() < 12 {
        return Err("Use at least 12 characters and at most 72 UTF-8 bytes");
    }
    Ok(())
}

impl FromRequestParts<ApiState> for Claims {
    type Rejection = AuthError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &ApiState,
    ) -> Result<Self, Self::Rejection> {
        // Bearer 토큰 추출
        let TypedHeader(Authorization(bearer)) = parts
            .extract::<TypedHeader<Authorization<Bearer>>>()
            .await
            .map_err(|_| AuthError::InvalidToken)?;

        let mut validation = Validation::new(Algorithm::HS256);
        validation.leeway = 0;
        let claims = decode::<Claims>(bearer.token(), &state.jwt.verification, &validation)
            .map_err(|_| AuthError::InvalidToken)?
            .claims;

        let valid: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM users WHERE id = ? AND username = ? AND role = ? AND session_version = ?)",
        )
        .bind(claims.user_id)
        .bind(&claims.sub)
        .bind(&claims.role)
        .bind(claims.session_version)
        .fetch_one(&state.db_pool)
        .await
        .map_err(|_| AuthError::InternalServerError)?;
        valid.then_some(claims).ok_or(AuthError::InvalidToken)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refuses_weak_and_previously_documented_signing_keys() {
        for secret in [
            "",
            "   ",
            "dev_secret_key",
            "changeme_in_production_please",
            "super_secret_key_change_me_in_production",
            "change_me_to_something_long_and_random",
        ] {
            assert!(JwtKeys::new(secret).is_err());
        }
    }

    #[test]
    fn unversioned_sessions_are_invalid_and_new_passwords_fit_bcrypt() {
        assert!(serde_json::from_value::<Claims>(serde_json::json!({
            "sub":"operator", "exp": 9999999999u64, "user_id": 1, "role":"operator"
        }))
        .is_err());
        assert!(validate_new_password("short").is_err());
        assert!(validate_new_password(&"a".repeat(72)).is_ok());
        assert!(validate_new_password(&"a".repeat(73)).is_err());
    }
}
