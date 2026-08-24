//! Shared HTTP plumbing for outbound provider requests.
//!
//! Every provider-facing request (streaming adapters, non-streaming
//! completions, model discovery) goes through this module for two things:
//!
//! - **User-Agent**: `reqwest` sends no `User-Agent` by default, and
//!   CDN-fronted provider endpoints (Cloudflare in particular) commonly
//!   answer a headerless client with `403`. Sending an explicit product
//!   header avoids that whole failure class.
//! - **Error detail extraction**: when a provider answers a non-2xx status,
//!   the response body is *never* surfaced verbatim (it could echo request
//!   material). Instead the structured `error.code` / `error.type` field is
//!   extracted and sanitized into a short code-owned token, so the UI can
//!   show `http status 403 (invalid_api_key)` instead of a bare status code.

use serde_json::Value;

/// The `User-Agent` sent with every outbound provider request.
pub(crate) const PROVIDER_USER_AGENT: &str =
    concat!("NonaCode/", env!("CARGO_PKG_VERSION"));

/// Builds the sanitized error label for a non-2xx provider response,
/// e.g. `provider stream returned http status 403 (invalid_api_key)`.
/// Reads the body to extract a structured detail token; free text is never
/// included.
pub(crate) async fn http_error_label(
    operation: &str,
    status: reqwest::StatusCode,
    response: reqwest::Response,
) -> String {
    let body = response.bytes().await.unwrap_or_default();
    match provider_error_detail(&body) {
        Some(detail) => format!("{operation} returned http status {} ({detail})", status.as_u16()),
        None => format!("{operation} returned http status {}", status.as_u16()),
    }
}

/// Extracts a sanitized `error.code` / `error.type` / `error.status` token
/// from a provider error body. Returns `None` when the body is not JSON, has
/// no such field, or sanitizes to nothing.
pub(crate) fn provider_error_detail(body: &[u8]) -> Option<String> {
    let value: Value = serde_json::from_slice(body).ok()?;
    let detail = value
        .get("error")
        .and_then(|error| {
            error
                .get("code")
                .or_else(|| error.get("type"))
                .or_else(|| error.get("status"))
        })
        .or_else(|| value.get("code"))?;
    let raw = detail
        .as_str()
        .map(str::to_string)
        .or_else(|| detail.as_i64().map(|number| number.to_string()))?;
    let sanitized: String = raw
        .chars()
        .take(64)
        .filter(|character| {
            character.is_ascii_alphanumeric() || matches!(character, '_' | '.' | ':' | '-')
        })
        .collect();
    if sanitized.is_empty() {
        None
    } else {
        Some(sanitized)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_error_code_from_openai_shape() {
        let body = br#"{"error":{"message":"secret text","type":"invalid_api_key","code":"invalid_api_key"}}"#;
        assert_eq!(
            provider_error_detail(body).as_deref(),
            Some("invalid_api_key")
        );
    }

    #[test]
    fn extracts_error_type_when_code_is_absent() {
        let body = br#"{"error":{"message":"Incorrect API key provided","type":"invalid_request_error"}}"#;
        assert_eq!(
            provider_error_detail(body).as_deref(),
            Some("invalid_request_error")
        );
    }

    #[test]
    fn extracts_numeric_status_token() {
        let body = br#"{"error":{"code":40301,"message":"deny"}}"#;
        assert_eq!(provider_error_detail(body).as_deref(), Some("40301"));
    }

    #[test]
    fn free_text_and_unsanitized_tokens_are_dropped() {
        // Only free text available: must not surface.
        assert_eq!(provider_error_detail(br#"{"error":{"message":"secret"}}"#), None);
        // Tokens that sanitize to nothing are dropped.
        assert_eq!(provider_error_detail(br#"{"error":{"code":"!!!"}}"#), None);
        // Non-JSON bodies carry no detail.
        assert_eq!(provider_error_detail(b"<html>Forbidden</html>"), None);
    }
}
