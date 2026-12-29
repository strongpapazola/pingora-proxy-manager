use super::trusted_proxy;
use super::{FilterResult, ProxyCtx, ProxyFilter};
use crate::state::HostConfig;
use async_trait::async_trait;
use pingora::http::ResponseHeader;
use pingora::prelude::*;

pub struct SslFilter;

fn is_https(session: &Session) -> bool {
    session
        .digest()
        .is_some_and(|digest| digest.ssl_digest.is_some())
        || trusted_proxy::forwarded_proto_is_https(session)
}

pub(crate) fn apply_hsts(
    session: &Session,
    header: &mut ResponseHeader,
    host: &HostConfig,
) -> Result<()> {
    if host.hsts_enabled && is_https(session) {
        let value = if host.hsts_subdomains {
            "max-age=31536000; includeSubDomains"
        } else {
            "max-age=31536000"
        };
        header.insert_header("strict-transport-security", value)?;
    }
    Ok(())
}

#[async_trait]
impl ProxyFilter for SslFilter {
    async fn request_filter(
        &self,
        session: &mut Session,
        ctx: &mut ProxyCtx,
    ) -> Result<FilterResult> {
        if let Some(host_config) = &ctx.host_config {
            if host_config.ssl_forced && !is_https(session) {
                let path = session.req_header().uri.path();
                let query = session
                    .req_header()
                    .uri
                    .query()
                    .map(|q| format!("?{}", q))
                    .unwrap_or_default();
                let new_url = format!("https://{}{}{}", ctx.host, path, query);

                let mut header = ResponseHeader::build(301, Some(4)).map_err(|e| {
                    Error::explain(
                        ErrorType::InternalError,
                        format!("Failed to build 301 header: {}", e),
                    )
                })?;
                header.insert_header("Location", new_url).map_err(|e| {
                    Error::explain(
                        ErrorType::InternalError,
                        format!("Failed to insert Location header: {}", e),
                    )
                })?;
                header.insert_header("Content-Length", "0").map_err(|e| {
                    Error::explain(
                        ErrorType::InternalError,
                        format!("Failed to insert Content-Length header: {}", e),
                    )
                })?;

                session
                    .write_response_header(Box::new(header), true)
                    .await?;
                return Ok(FilterResult::Handled);
            }
        }
        Ok(FilterResult::Continue)
    }
}
