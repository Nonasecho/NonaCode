//! Shared HTTP plumbing for outbound provider requests.
//!
//! Every provider-facing request (streaming adapters, non-streaming
//! completions, model discovery) goes through this module for three things:
//!
//! - **User-Agent**: `reqwest` sends no `User-Agent` by default, and
//!   CDN-fronted provider endpoints (Cloudflare in particular) commonly
//!   answer a headerless client with `403`. Sending an explicit product
//!   header avoids that whole failure class.
//! - **Proxy**: [`ProviderProxy`] resolves the app-level network-proxy
//!   setting (app settings `network` block + keystore-encrypted password)
//!   into a `reqwest` client configuration, and [`provider_client`] is the
//!   single builder every provider-facing call site must use.
//! - **Error detail extraction**: when a provider answers a non-2xx status,
//!   the response body is *never* surfaced verbatim (it could echo request
//!   material). Instead the structured `error.code` / `error.type` field is
//!   extracted and sanitized into a short code-owned token, so the UI can
//!   show `http status 403 (invalid_api_key)` instead of a bare status code.

use serde_json::Value;

use crate::db::AppDatabase;

/// The `User-Agent` sent with every outbound provider request.
pub(crate) const PROVIDER_USER_AGENT: &str = concat!("NonaCode/", env!("CARGO_PKG_VERSION"));

/// Proxy modes persisted in the app settings `network` block (mirrors
/// `AppNetworkSettings['proxyMode']` in src/domain/appSettings.ts). Shared
/// with the app_settings validators.
pub(crate) const PROXY_MODES: [&str; 3] = ["system", "custom", "direct"];

/// Schemes accepted for a custom proxy URL. `socks5` requires the reqwest
/// `socks` feature (enabled in Cargo.toml).
const PROXY_SCHEMES: [&str; 3] = ["http", "https", "socks5"];

/// UTF-16 bound for the persisted proxy URL, mirroring the provider
/// base-url bound (`MAX_PROVIDER_BASE_URL_LENGTH`).
pub(crate) const MAX_PROXY_URL_UTF16: usize = 512;

/// UTF-16 bound for a proxy password supplied through a mutation.
pub(crate) const MAX_PROXY_PASSWORD_UTF16: usize = 256;

/// A validated custom proxy URL, split into its persistable and usable
/// parts. The input may embed userinfo (`http://user:pass@host:port`); the
/// password never survives into any persisted or logged form.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ParsedProxyUrl {
    /// URL with the password stripped but the username kept, e.g.
    /// `http://user@host:port` — the persisted/displayed form.
    pub(crate) sanitized: String,
    /// URL with all userinfo stripped, e.g. `http://host:port` — the form
    /// handed to `reqwest::Proxy` so auth is applied only explicitly.
    pub(crate) bare: String,
    /// Percent-encoded username from the URL userinfo, when present.
    pub(crate) username: Option<String>,
    /// Percent-encoded password from the URL userinfo, when present.
    pub(crate) password: Option<String>,
}

/// Parses and validates a proxy URL: absolute, scheme in
/// [`PROXY_SCHEMES`], non-empty host. Returns `None` for anything else,
/// including empty or whitespace-only input.
pub(crate) fn parse_proxy_url(input: &str) -> Option<ParsedProxyUrl> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return None;
    }
    let url = url::Url::parse(trimmed).ok()?;
    if !PROXY_SCHEMES.contains(&url.scheme()) {
        return None;
    }
    if url.host_str().unwrap_or_default().is_empty() {
        return None;
    }
    let username = {
        let user = url.username();
        (!user.is_empty()).then(|| user.to_owned())
    };
    let password = url
        .password()
        .filter(|value| !value.is_empty())
        .map(str::to_owned);
    let mut sanitized = url.clone();
    sanitized.set_password(None).ok()?;
    let mut bare = url;
    bare.set_username("").ok()?;
    bare.set_password(None).ok()?;
    Some(ParsedProxyUrl {
        sanitized: display_url(sanitized),
        bare: display_url(bare),
        username,
        password,
    })
}

/// Renders a proxy `Url` for persistence/display: drops the meaningless
/// trailing slash the url crate adds for an empty path.
fn display_url(mut url: url::Url) -> String {
    if url.path() == "/" && url.query().is_none() && url.fragment().is_none() {
        url.set_path("");
        let mut text = url.to_string();
        if text.ends_with('/') && url.query().is_none() && url.fragment().is_none() {
            text.pop();
        }
        text
    } else {
        url.to_string()
    }
}

/// How outbound provider traffic reaches the network, resolved from the app
/// settings `network` block. Falls back to [`ProviderProxy::System`] on any
/// configuration or decryption problem so a broken proxy row can never brick
/// provider requests entirely.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) enum ProviderProxy {
    /// System-detected proxy (env vars first, then the OS registry via the
    /// reqwest `system-proxy` feature) — the reqwest default.
    #[default]
    System,
    /// Bypass every proxy and connect directly.
    Direct,
    /// Route through the configured proxy URL. `url` carries no userinfo;
    /// basic auth is applied explicitly from `username` + `password`.
    Custom {
        url: String,
        username: Option<String>,
        password: Option<String>,
    },
}

impl ProviderProxy {
    /// Resolves the proxy configuration from the config DB in a single
    /// connection borrow. Never fails: malformed settings, a bad URL, or an
    /// undecryptable credential degrades to [`ProviderProxy::System`] with a
    /// code-owned warning (never the URL or credential material).
    pub(crate) fn resolve(db: &AppDatabase) -> Self {
        db.with_config_read(|connection| {
            let network = crate::services::app_settings::store::read_network_settings(connection);
            match network.proxy_mode.as_str() {
                "direct" => Ok(ProviderProxy::Direct),
                "custom" => {
                    let Some(parsed) = parse_proxy_url(&network.proxy_url) else {
                        tracing::warn!("custom proxy url is invalid; using system proxy");
                        return Ok(ProviderProxy::System);
                    };
                    let password = match read_proxy_password(connection) {
                        Ok(password) => password,
                        Err(_) => {
                            tracing::warn!(
                                "proxy credential could not be decrypted; proxy auth disabled"
                            );
                            None
                        }
                    };
                    Ok(ProviderProxy::Custom {
                        url: parsed.bare,
                        username: parsed.username,
                        password,
                    })
                }
                _ => Ok(ProviderProxy::System),
            }
        })
        .unwrap_or_else(|_| {
            tracing::warn!("proxy settings could not be read; using system proxy");
            ProviderProxy::System
        })
    }
}

/// Reads and decrypts the keystore-protected proxy password. `Ok(None)`
/// means no credential is stored. A decrypt failure is an error (the caller
/// decides whether to degrade), so a corrupt row is visible in logs instead
/// of silently dropping authentication.
fn read_proxy_password(connection: &rusqlite::Connection) -> anyhow::Result<Option<String>> {
    use rusqlite::OptionalExtension;

    let row = connection
        .query_row(
            "SELECT ciphertext, nonce FROM proxy_credential WHERE singleton_id = 1",
            [],
            |row| Ok((row.get::<_, Vec<u8>>(0)?, row.get::<_, Vec<u8>>(1)?)),
        )
        .optional()?;
    let Some((ciphertext, nonce)) = row else {
        return Ok(None);
    };
    Ok(Some(crate::services::keystore::Keystore::decrypt(
        &ciphertext,
        &nonce,
    )?))
}

/// Builds the shared provider-facing client. Every outbound provider request
/// must come from here so the User-Agent and proxy policy stay uniform.
pub(crate) fn provider_client(
    proxy: &ProviderProxy,
    timeout: Option<std::time::Duration>,
) -> anyhow::Result<reqwest::Client> {
    let mut builder = reqwest::Client::builder().user_agent(PROVIDER_USER_AGENT);
    if let Some(timeout) = timeout {
        builder = builder.timeout(timeout);
    }
    match proxy {
        ProviderProxy::System => {}
        ProviderProxy::Direct => {
            builder = builder.no_proxy();
        }
        ProviderProxy::Custom {
            url,
            username,
            password,
        } => {
            let mut proxy = reqwest::Proxy::all(url)
                .map_err(|_| anyhow::anyhow!("provider proxy could not be applied"))?;
            if let (Some(username), Some(password)) = (username.as_deref(), password.as_deref()) {
                proxy = proxy.basic_auth(username, password);
            }
            builder = builder.proxy(proxy);
        }
    }
    builder
        .build()
        .map_err(|_| anyhow::anyhow!("provider client could not be created"))
}

/// Sanitized label for a transport-level request failure (connection refused,
/// proxy CONNECT rejected, DNS, timeout). Classifies via reqwest's
/// code-owned kind flags; the error's Display (which embeds the URL) is never
/// surfaced, matching the redaction rules in the streaming adapters.
pub(crate) fn transport_error_label(operation: &str, error: &reqwest::Error) -> String {
    if error.is_timeout() {
        format!("{operation} request failed (timeout)")
    } else if error.is_connect() {
        // Includes a proxy CONNECT rejection (e.g. 407 from an authenticated
        // proxy without credentials) — the reqwest error carries no code-owned
        // distinction, so both surface as (connect).
        format!("{operation} request failed (connect)")
    } else {
        format!("{operation} request failed")
    }
}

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
        Some(detail) => format!(
            "{operation} returned http status {} ({detail})",
            status.as_u16()
        ),
        None => format!("{operation} returned http status {}", status.as_u16()),
    }
}

/// Whether `base_url` parses as a URL whose path is empty (`""` or `"/"`),
/// e.g. `https://api.openai.com` without a `/v1` suffix.
pub(crate) fn has_empty_url_path(base_url: &str) -> bool {
    url::Url::parse(base_url.trim()).is_ok_and(|url| matches!(url.path(), "" | "/"))
}

fn sanitize_error_token(value: &Value) -> Option<String> {
    let raw = value
        .as_str()
        .map(str::to_string)
        .or_else(|| value.as_i64().map(|number| number.to_string()))?;
    let sanitized: String = raw
        .chars()
        .take(64)
        .filter(|character| {
            character.is_ascii_alphanumeric() || matches!(character, '_' | '.' | ':' | '-')
        })
        .collect();
    if sanitized.is_empty() || sanitized == "error" {
        None
    } else {
        Some(sanitized)
    }
}

/// Maps well-known provider error phrases in `error.message` to strict
/// code-owned tokens when the structured `code` / `type` fields are absent or
/// generic. Free text is never echoed.
fn classify_known_error_message(message: &str) -> Option<&'static str> {
    let lower = message.to_ascii_lowercase();
    if lower.contains("invalid api key")
        || lower.contains("incorrect api key")
        || lower.contains("invalid x-api-key")
        || lower.contains("authentication fails")
    {
        Some("invalid_api_key")
    } else if lower.contains("insufficient_quota")
        || lower.contains("insufficient quota")
        || lower.contains("insufficient balance")
    {
        Some("insufficient_quota")
    } else if lower.contains("model not found")
        || lower.contains("does not exist")
        || lower.contains("unknown model")
    {
        Some("model_not_found")
    } else if lower.contains("rate limit") || lower.contains("too many requests") {
        Some("rate_limit_exceeded")
    } else if lower.contains("maximum context length") || lower.contains("context_length_exceeded")
    {
        Some("context_length_exceeded")
    } else if lower.contains("stream_options") {
        Some("unsupported_stream_options")
    } else {
        None
    }
}

/// Extracts a sanitized `error.code` / `error.type` / `error.status` token
/// from a provider error body. Returns `None` when the body is not JSON, has
/// no such field, or sanitizes to nothing (including the uninformative bare
/// token `error`, which would render as `http status 500 (error)`).
pub(crate) fn provider_error_detail(body: &[u8]) -> Option<String> {
    let value: Value = serde_json::from_slice(body).ok()?;
    let from_error = value.get("error").and_then(|error| {
        error
            .get("code")
            .and_then(sanitize_error_token)
            .or_else(|| error.get("type").and_then(sanitize_error_token))
            .or_else(|| error.get("status").and_then(sanitize_error_token))
            .or_else(|| {
                error
                    .get("message")
                    .and_then(Value::as_str)
                    .and_then(classify_known_error_message)
                    .map(str::to_string)
            })
    });
    from_error.or_else(|| value.get("code").and_then(sanitize_error_token))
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
    fn extracts_error_type_when_code_is_absent_or_null() {
        let body =
            br#"{"error":{"message":"Incorrect API key provided","type":"invalid_request_error"}}"#;
        assert_eq!(
            provider_error_detail(body).as_deref(),
            Some("invalid_request_error")
        );
        let null_code =
            br#"{"error":{"message":"Bad request","type":"invalid_request_error","code":null}}"#;
        assert_eq!(
            provider_error_detail(null_code).as_deref(),
            Some("invalid_request_error")
        );
        let empty_code_known_phrase =
            br#"{"error":{"message":"Authentication Fails (invalid api key)","type":"error","code":""}}"#;
        assert_eq!(
            provider_error_detail(empty_code_known_phrase).as_deref(),
            Some("invalid_api_key")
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
        assert_eq!(
            provider_error_detail(br#"{"error":{"message":"secret"}}"#),
            None
        );
        // Tokens that sanitize to nothing are dropped.
        assert_eq!(provider_error_detail(br#"{"error":{"code":"!!!"}}"#), None);
        // Non-JSON bodies carry no detail.
        assert_eq!(provider_error_detail(b"<html>Forbidden</html>"), None);
        // The bare token "error" carries no signal either — a body like
        // {"error":{"type":"error"}} renders as a plain status code instead
        // of the useless "http status 500 (error)".
        assert_eq!(
            provider_error_detail(br#"{"error":{"type":"error"}}"#),
            None
        );
    }

    #[test]
    fn proxy_url_splits_userinfo_and_strips_password() {
        let parsed = parse_proxy_url("http://user:secret@192.168.3.19:8080").expect("valid");
        assert_eq!(parsed.sanitized, "http://user@192.168.3.19:8080");
        assert_eq!(parsed.bare, "http://192.168.3.19:8080");
        assert_eq!(parsed.username.as_deref(), Some("user"));
        assert_eq!(parsed.password.as_deref(), Some("secret"));
    }

    #[test]
    fn proxy_url_without_userinfo_round_trips() {
        let parsed = parse_proxy_url("https://proxy.example.test:8443").expect("valid");
        assert_eq!(parsed.sanitized, "https://proxy.example.test:8443");
        assert_eq!(parsed.bare, "https://proxy.example.test:8443");
        assert_eq!(parsed.username, None);
        assert_eq!(parsed.password, None);
    }

    #[test]
    fn proxy_url_username_without_password_is_kept() {
        let parsed = parse_proxy_url("socks5://corp-user@127.0.0.1:1080").expect("valid");
        assert_eq!(parsed.sanitized, "socks5://corp-user@127.0.0.1:1080");
        assert_eq!(parsed.username.as_deref(), Some("corp-user"));
        assert_eq!(parsed.password, None);
    }

    #[test]
    fn proxy_url_rejects_unusable_input() {
        // Empty / whitespace.
        assert!(parse_proxy_url("").is_none());
        assert!(parse_proxy_url("   ").is_none());
        // Unsupported scheme.
        assert!(parse_proxy_url("ftp://proxy.example.test").is_none());
        assert!(parse_proxy_url("proxy.example.test:8080").is_none());
        // No host.
        assert!(parse_proxy_url("http://").is_none());
        // Not a URL.
        assert!(parse_proxy_url("not a url").is_none());
    }

    #[test]
    fn proxy_url_trailing_slash_is_dropped_for_empty_path() {
        let parsed = parse_proxy_url("http://proxy.example.test").expect("valid");
        assert_eq!(parsed.sanitized, "http://proxy.example.test");
    }
}
