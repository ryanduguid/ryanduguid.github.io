// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! OAuth2 PKCE loopback flow, Google token refresh and authenticated HTTPS client.

use super::SCOPE;
use super::store::{CredentialStore, KEYRING_ACCOUNT, KEYRING_SERVICE, MemoryCredentialStore};
use crate::pyjson::{self, Json};
use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::Path;
use std::process::Command;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub const TOKEN_ENDPOINT: &str = "https://oauth2.googleapis.com/token";
pub const REFRESH_THRESHOLD_SECS: i64 = 300;
pub const DEFAULT_AUTH_TIMEOUT: Duration = Duration::from_secs(120);

const ALLOWED_AUTH_HOSTS: [&str; 1] = ["accounts.google.com"];
const ALLOWED_TOKEN_HOSTS: [&str; 3] = [
    "oauth2.googleapis.com",
    "accounts.google.com",
    "www.googleapis.com",
];
const MAX_HTTP_BODY_BYTES: u64 = 16 * 1024 * 1024;
const MAX_CALLBACK_REQUESTS: usize = 16;

const NOT_AUTH_ERR: &str =
    "Search Console is not authenticated. Run auth with a Google Desktop OAuth client file.";
const INVALID_CRED_ERR: &str =
    "The stored Search Console credential is invalid. Run logout, then auth.";
const SCOPE_CRED_ERR: &str = "The stored Search Console credential does not have the exact read-only scope. Run logout, then auth.";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HttpResponse {
    pub status: u16,
    pub body: String,
}

pub trait HttpTransport {
    fn post_form(&self, url: &str, form: &[(&str, &str)]) -> Result<HttpResponse, String>;
    fn post_json(
        &self,
        url: &str,
        bearer: &str,
        body: &serde_json::Value,
    ) -> Result<HttpResponse, String>;
    fn get(&self, url: &str, bearer: &str) -> Result<HttpResponse, String>;
}

pub trait BrowserOpener {
    fn open(&self, url: &str) -> Result<(), String>;
}

pub struct UreqTransport {
    agent: ureq::Agent,
}

impl Default for UreqTransport {
    fn default() -> Self {
        Self::new(Duration::from_secs(30))
    }
}

impl UreqTransport {
    pub fn new(timeout: Duration) -> Self {
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .timeout_global(Some(timeout))
            .http_status_as_error(false)
            .max_redirects(0)
            .user_agent("duguid-search-console/1.0")
            .build()
            .into();
        Self { agent }
    }

    fn read_response(
        mut response: ureq::http::Response<ureq::Body>,
    ) -> Result<HttpResponse, String> {
        let status = response.status().as_u16();
        let body = response
            .body_mut()
            .with_config()
            .limit(MAX_HTTP_BODY_BYTES)
            .read_to_string()
            .map_err(|_| "Search Console HTTP response was unreadable".to_owned())?;
        Ok(HttpResponse { status, body })
    }

    fn map_err(error: &ureq::Error) -> String {
        match error {
            ureq::Error::Timeout(_) => "Search Console HTTP request timed out".into(),
            ureq::Error::TooManyRedirects => "Search Console HTTP redirects are disabled".into(),
            _ => "Search Console HTTP transport failed".into(),
        }
    }
}

impl HttpTransport for UreqTransport {
    fn post_form(&self, url: &str, form: &[(&str, &str)]) -> Result<HttpResponse, String> {
        let encoded = url::form_urlencoded::Serializer::new(String::new())
            .extend_pairs(form.iter().copied())
            .finish();
        let response = self
            .agent
            .post(url)
            .header("Content-Type", "application/x-www-form-urlencoded")
            .send(encoded.as_str())
            .map_err(|e| Self::map_err(&e))?;
        Self::read_response(response)
    }

    fn post_json(
        &self,
        url: &str,
        bearer: &str,
        body: &serde_json::Value,
    ) -> Result<HttpResponse, String> {
        let payload = serde_json::to_string(body).map_err(|e| e.to_string())?;
        let response = self
            .agent
            .post(url)
            .header("Authorization", &format!("Bearer {bearer}"))
            .header("Content-Type", "application/json")
            .send(payload.as_str())
            .map_err(|e| Self::map_err(&e))?;
        Self::read_response(response)
    }

    fn get(&self, url: &str, bearer: &str) -> Result<HttpResponse, String> {
        let response = self
            .agent
            .get(url)
            .header("Authorization", &format!("Bearer {bearer}"))
            .call()
            .map_err(|e| Self::map_err(&e))?;
        Self::read_response(response)
    }
}

pub struct SystemBrowserOpener;

pub(crate) fn browser_command(url: &str) -> Command {
    #[cfg(windows)]
    {
        let mut cmd = Command::new("powershell.exe");
        cmd.args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "Start-Process -FilePath $env:DUGUID_SC_AUTH_URL",
        ])
        .env("DUGUID_SC_AUTH_URL", url);
        cmd
    }
    #[cfg(not(windows))]
    {
        let mut cmd = Command::new("xdg-open");
        cmd.arg(url);
        cmd
    }
}

pub(crate) fn run_browser_command(mut cmd: Command) -> Result<(), String> {
    let status = cmd
        .status()
        .map_err(|_| "failed to start desktop browser".to_owned())?;
    if !status.success() {
        return Err("desktop browser launcher exited with an error".into());
    }
    Ok(())
}

impl BrowserOpener for SystemBrowserOpener {
    fn open(&self, url: &str) -> Result<(), String> /* LCOV_EXCL_LINE: cannot run in a passing suite: spawns desktop browser */
    {
        run_browser_command(browser_command(url)) // LCOV_EXCL_LINE: cannot run in a passing suite: spawns desktop browser
    } // LCOV_EXCL_LINE: cannot run in a passing suite: spawns desktop browser
}

pub fn now_epoch_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_secs()).unwrap_or(i64::MAX))
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ClientSecrets {
    pub client_id: String,
    pub client_secret: String,
    pub auth_uri: String,
    pub token_uri: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StoredCredentials {
    pub token: Option<String>,
    pub refresh_token: String,
    pub token_uri: String,
    pub client_id: String,
    pub client_secret: String,
    pub scopes: Vec<String>,
    pub expiry: Option<i64>,
}

pub fn validate_google_https_url(
    raw: &str,
    allowed_hosts: &[&str],
    label: &str,
) -> Result<String, String> {
    let parsed = url::Url::parse(raw)
        .map_err(|_| format!("{label} must be a valid HTTPS Google OAuth URL"))?;
    let host = parsed
        .host_str()
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    let valid = parsed.scheme() == "https"
        && parsed.username().is_empty()
        && parsed.password().is_none()
        && parsed.fragment().is_none()
        && parsed.port().is_none_or(|p| p == 443)
        && allowed_hosts.iter().any(|h| *h == host);
    if !valid {
        return Err(format!("{label} must be a valid HTTPS Google OAuth URL"));
    }
    Ok(parsed.into())
}

fn non_empty_field(obj: &serde_json::Map<String, serde_json::Value>, key: &str) -> Option<String> {
    obj.get(key)
        .and_then(serde_json::Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.chars().any(char::is_control))
        .map(str::to_owned)
}

pub fn parse_client_secrets_str(raw: &str) -> Result<ClientSecrets, String> {
    let value: serde_json::Value = serde_json::from_str(raw)
        .map_err(|_| "Desktop OAuth client file is not valid JSON".to_owned())?;
    let Some(installed) = value
        .get("installed")
        .and_then(serde_json::Value::as_object)
    else {
        return Err("Desktop OAuth client file must contain an 'installed' object".into());
    };
    let client_id = non_empty_field(installed, "client_id")
        .ok_or_else(|| "Desktop OAuth client file is missing client_id".to_owned())?;
    let client_secret = non_empty_field(installed, "client_secret")
        .ok_or_else(|| "Desktop OAuth client file is missing client_secret".to_owned())?;
    let auth_raw = non_empty_field(installed, "auth_uri")
        .ok_or_else(|| "Desktop OAuth client file is missing auth_uri".to_owned())?;
    let token_raw = non_empty_field(installed, "token_uri")
        .ok_or_else(|| "Desktop OAuth client file is missing token_uri".to_owned())?;
    Ok(ClientSecrets {
        client_id,
        client_secret,
        auth_uri: validate_google_https_url(&auth_raw, &ALLOWED_AUTH_HOSTS, "auth_uri")?,
        token_uri: validate_google_https_url(&token_raw, &ALLOWED_TOKEN_HOSTS, "token_uri")?,
    })
}

pub fn load_client_secrets(path: &Path) -> Result<ClientSecrets, String> {
    if !path.is_file() {
        return Err("the Desktop OAuth client file does not exist".into());
    }
    let text = std::fs::read_to_string(path)
        .map_err(|_| "the Desktop OAuth client file could not be read".to_owned())?;
    parse_client_secrets_str(&text)
}

pub fn random_urlsafe_token(num_bytes: usize) -> Result<String, String> {
    let mut bytes = vec![0u8; num_bytes];
    getrandom::fill(&mut bytes).map_err(|_| "random generator failed".to_owned())?; // LCOV_EXCL_LINE: OS CSPRNG failure cannot be triggered in tests
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

pub fn pkce_challenge(code_verifier: &str) -> String {
    let digest = Sha256::digest(code_verifier.as_bytes());
    URL_SAFE_NO_PAD.encode(digest)
}

pub fn pkce_pair() -> Result<(String, String), String> {
    let verifier = random_urlsafe_token(64)?;
    let challenge = pkce_challenge(&verifier);
    Ok((verifier, challenge))
}

pub fn build_auth_url(
    secrets: &ClientSecrets,
    redirect_uri: &str,
    state: &str,
    code_challenge: &str,
) -> Result<String, String> {
    let mut parsed =
        url::Url::parse(&secrets.auth_uri).map_err(|_| "invalid auth_uri".to_owned())?;
    parsed
        .query_pairs_mut()
        .append_pair("response_type", "code")
        .append_pair("client_id", &secrets.client_id)
        .append_pair("redirect_uri", redirect_uri)
        .append_pair("scope", SCOPE)
        .append_pair("state", state)
        .append_pair("code_challenge", code_challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("access_type", "offline")
        .append_pair("prompt", "consent");
    Ok(parsed.into())
}

fn constant_time_eq(a: &str, b: &str) -> bool {
    let a = a.as_bytes();
    let b = b.as_bytes();
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub(crate) struct CallbackGuard {
    expected_state: Option<String>,
}

impl CallbackGuard {
    pub(crate) fn new(expected_state: String) -> Self {
        Self {
            expected_state: Some(expected_state),
        }
    }

    pub(crate) fn validate_and_consume(&mut self, query: &url::Url) -> Result<String, String> {
        let Some(expected) = self.expected_state.take() else {
            return Err("OAuth state already consumed".into());
        };
        let mut code = None;
        let mut state = None;
        let mut oauth_error = None;
        for (k, v) in query.query_pairs() {
            match k.as_ref() {
                "code" => code = Some(v.into_owned()),
                "state" => state = Some(v.into_owned()),
                "error" => oauth_error = Some(v.into_owned()),
                _ => {}
            }
        }
        if let Some(err) = oauth_error {
            let safe: String = err
                .chars()
                .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-'))
                .take(64)
                .collect();
            let reason = if safe.is_empty() { "denied" } else { &safe };
            return Err(format!("OAuth authorisation denied: {reason}"));
        }
        let Some(given_state) = state else {
            return Err("OAuth state mismatch".into());
        };
        if !constant_time_eq(&given_state, &expected) {
            return Err("OAuth state mismatch".into());
        }
        match code.filter(|c| !c.is_empty()) {
            Some(c) => Ok(c),
            None => Err("OAuth callback missing authorization code".into()),
        }
    }
}

fn write_http_response(stream: &mut TcpStream, status_line: &str, body: &str) {
    let response = format!(
        "HTTP/1.1 {status_line}\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(response.as_bytes());
    let _ = stream.flush();
}

enum RequestOutcome {
    Ignore,
    Done(Result<String, String>),
}

fn parse_callback_target(
    stream: &mut TcpStream,
) -> Result<url::Url, (&'static str, &'static str, &'static str)> {
    let mut buf = [0u8; 8192];
    let n = match stream.read(&mut buf) {
        Ok(n) if n > 0 => n,
        _ => {
            return Err((
                "400 Bad Request",
                "Bad request.",
                "OAuth callback request was unreadable",
            ));
        }
    };
    let head = String::from_utf8_lossy(&buf[..n]);
    let request_line = head.lines().next().unwrap_or("");
    let mut parts = request_line.split_whitespace();
    let (Some(method), Some(target)) = (parts.next(), parts.next()) else {
        return Err((
            "400 Bad Request",
            "Invalid HTTP request.",
            "OAuth callback request line was malformed",
        ));
    };
    if method != "GET" {
        return Err((
            "405 Method Not Allowed",
            "Method not allowed.",
            "OAuth callback used unsupported HTTP method",
        ));
    }
    url::Url::parse(&format!("http://127.0.0.1{target}")).map_err(|_| {
        (
            "400 Bad Request",
            "Invalid callback target.",
            "OAuth callback target was invalid",
        )
    })
}

fn handle_callback_connection(mut stream: TcpStream, guard: &mut CallbackGuard) -> RequestOutcome {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let parsed = match parse_callback_target(&mut stream) {
        Ok(url) => url,
        Err((status, body, msg)) => {
            write_http_response(&mut stream, status, body);
            return RequestOutcome::Done(Err(msg.into()));
        }
    };
    if parsed.path() == "/favicon.ico" {
        write_http_response(&mut stream, "404 Not Found", "");
        return RequestOutcome::Ignore;
    }
    if parsed.path() != "/" {
        write_http_response(&mut stream, "404 Not Found", "Unexpected callback path.");
        return RequestOutcome::Done(Err("OAuth callback requested an unexpected path".into()));
    }
    match guard.validate_and_consume(&parsed) {
        Ok(code) => {
            write_http_response(
                &mut stream,
                "200 OK",
                "<!doctype html><html><body><p>Search Console authentication complete. You may close this window.</p></body></html>",
            );
            RequestOutcome::Done(Ok(code))
        }
        Err(err) => {
            write_http_response(
                &mut stream,
                "400 Bad Request",
                "<!doctype html><html><body><p>Authorisation failed. Return to your terminal.</p></body></html>",
            );
            RequestOutcome::Done(Err(err))
        }
    }
}

pub fn wait_for_oauth_callback(
    listener: &TcpListener,
    expected_state: &str,
    timeout: Duration,
) -> Result<String, String> {
    listener
        .set_nonblocking(true)
        .map_err(|_| "failed to configure loopback callback listener".to_owned())?; // LCOV_EXCL_LINE: cannot run in a passing suite: nonblocking failure on bound listener
    let mut guard = CallbackGuard::new(expected_state.to_owned());
    let deadline = Instant::now() + timeout;
    let mut attempts = 0usize;
    loop {
        match listener.accept() {
            Ok((stream, _)) => {
                attempts += 1;
                if let RequestOutcome::Done(result) = handle_callback_connection(stream, &mut guard)
                {
                    return result;
                }
                if attempts >= MAX_CALLBACK_REQUESTS {
                    return Err("OAuth callback received too many unrelated requests".into());
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                if Instant::now() >= deadline {
                    return Err("Timed out waiting for OAuth callback".into());
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            Err(_) => return Err("OAuth loopback listener failed".into()), // LCOV_EXCL_LINE: cannot run in a passing suite: kernel accept failure on bound listener
        }
    }
}

pub fn verify_exact_scope_string(scope_text: &str) -> Result<(), String> {
    let scopes: HashSet<&str> = scope_text.split_ascii_whitespace().collect();
    if scopes.len() != 1 || !scopes.contains(SCOPE) {
        return Err("Google did not grant the exact requested read-only scope".into());
    }
    Ok(())
}

fn parse_rfc3339_epoch(raw: &str) -> Result<i64, String> {
    let cleaned = raw.trim().trim_end_matches('Z');
    let base = cleaned.split('.').next().unwrap_or(cleaned);
    let ts: jiff::Timestamp = format!("{base}Z")
        .parse()
        .map_err(|_| INVALID_CRED_ERR.to_owned())?;
    Ok(ts.as_second())
}

fn format_rfc3339_epoch(secs: i64) -> Result<String, String> {
    let ts = jiff::Timestamp::from_second(secs).map_err(|_| INVALID_CRED_ERR.to_owned())?;
    Ok(ts.to_string())
}

pub fn parse_stored_credentials(raw: &str) -> Result<StoredCredentials, String> {
    let value: serde_json::Value =
        serde_json::from_str(raw).map_err(|_| INVALID_CRED_ERR.to_owned())?;
    let obj = value
        .as_object()
        .ok_or_else(|| INVALID_CRED_ERR.to_owned())?;
    let refresh_token =
        non_empty_field(obj, "refresh_token").ok_or_else(|| INVALID_CRED_ERR.to_owned())?;
    let client_id = non_empty_field(obj, "client_id").ok_or_else(|| INVALID_CRED_ERR.to_owned())?;
    let client_secret =
        non_empty_field(obj, "client_secret").ok_or_else(|| INVALID_CRED_ERR.to_owned())?;
    if let Some(universe) = obj.get("universe_domain")
        && universe.as_str() != Some("googleapis.com")
    {
        return Err(INVALID_CRED_ERR.to_owned());
    }
    let token_uri = match obj.get("token_uri") {
        Some(v) => {
            let raw_uri = v.as_str().ok_or_else(|| INVALID_CRED_ERR.to_owned())?;
            validate_google_https_url(raw_uri, &ALLOWED_TOKEN_HOSTS, "token_uri")
                .map_err(|_| INVALID_CRED_ERR.to_owned())?
        }
        None => TOKEN_ENDPOINT.to_owned(),
    };
    let scopes = parse_scopes_field(obj.get("scopes"))?;
    let expiry = match obj.get("expiry") {
        None | Some(serde_json::Value::Null) => None,
        Some(serde_json::Value::String(s)) => Some(parse_rfc3339_epoch(s)?),
        Some(_) => return Err(INVALID_CRED_ERR.to_owned()),
    };
    let token = match obj.get("token") {
        None | Some(serde_json::Value::Null) => None,
        Some(serde_json::Value::String(s)) => (!s.trim().is_empty()).then(|| s.clone()),
        Some(_) => return Err(INVALID_CRED_ERR.to_owned()),
    };
    Ok(StoredCredentials {
        token,
        refresh_token,
        token_uri,
        client_id,
        client_secret,
        scopes,
        expiry,
    })
}

fn parse_scopes_field(value: Option<&serde_json::Value>) -> Result<Vec<String>, String> {
    let list: Vec<String> = match value {
        Some(serde_json::Value::Array(items)) => items
            .iter()
            .map(|v| v.as_str().map(str::to_owned))
            .collect::<Option<Vec<_>>>()
            .ok_or_else(|| SCOPE_CRED_ERR.to_owned())?,
        Some(serde_json::Value::String(s)) => {
            s.split_ascii_whitespace().map(str::to_owned).collect()
        }
        _ => return Err(SCOPE_CRED_ERR.to_owned()),
    };
    let set: HashSet<&str> = list.iter().map(String::as_str).collect();
    if set.len() != 1 || !set.contains(SCOPE) {
        return Err(SCOPE_CRED_ERR.to_owned());
    }
    Ok(vec![SCOPE.to_owned()])
}

impl StoredCredentials {
    pub fn to_json_string(&self) -> Result<String, String> {
        let mut map = serde_json::Map::new();
        map.insert(
            "token".into(),
            match &self.token {
                Some(t) => serde_json::Value::String(t.clone()),
                None => serde_json::Value::Null,
            },
        );
        map.insert(
            "refresh_token".into(),
            serde_json::Value::String(self.refresh_token.clone()),
        );
        map.insert(
            "token_uri".into(),
            serde_json::Value::String(self.token_uri.clone()),
        );
        map.insert(
            "client_id".into(),
            serde_json::Value::String(self.client_id.clone()),
        );
        map.insert(
            "client_secret".into(),
            serde_json::Value::String(self.client_secret.clone()),
        );
        map.insert(
            "scopes".into(),
            serde_json::Value::Array(
                self.scopes
                    .iter()
                    .cloned()
                    .map(serde_json::Value::String)
                    .collect(),
            ),
        );
        map.insert(
            "universe_domain".into(),
            serde_json::Value::String("googleapis.com".into()),
        );
        map.insert("account".into(), serde_json::Value::String(String::new()));
        if let Some(exp) = self.expiry {
            map.insert(
                "expiry".into(),
                serde_json::Value::String(format_rfc3339_epoch(exp)?),
            );
        }
        serde_json::to_string(&serde_json::Value::Object(map)).map_err(|e| e.to_string())
    }

    fn needs_refresh(&self, now: i64) -> bool {
        match (&self.token, self.expiry) {
            (Some(_), Some(exp)) => now.saturating_add(REFRESH_THRESHOLD_SECS) >= exp,
            _ => true,
        }
    }
}

fn parse_token_response(
    resp: &HttpResponse,
    require_refresh_token: bool,
    require_scope: bool,
    now: i64,
    context: &str,
) -> Result<(String, Option<String>, Option<i64>), String> {
    if !(200..300).contains(&resp.status) {
        return Err(format!("{context} failed with HTTP {}", resp.status));
    }
    let val: serde_json::Value =
        serde_json::from_str(&resp.body).map_err(|_| format!("{context} returned invalid JSON"))?;
    let obj = val
        .as_object()
        .ok_or_else(|| format!("{context} returned an unexpected shape"))?;
    let access_token = non_empty_field(obj, "access_token")
        .ok_or_else(|| format!("{context} did not return an access_token"))?;
    if let Some(kind) = obj.get("token_type").and_then(serde_json::Value::as_str)
        && !kind.eq_ignore_ascii_case("Bearer")
    {
        return Err(format!("{context} returned an unsupported token_type"));
    }
    match obj.get("scope").and_then(serde_json::Value::as_str) {
        Some(scope_text) => verify_exact_scope_string(scope_text)?,
        None if require_scope => {
            return Err("Google did not grant the exact requested read-only scope".into());
        }
        None => {}
    }
    let refresh_token = non_empty_field(obj, "refresh_token");
    if require_refresh_token && refresh_token.is_none() {
        return Err(format!("{context} did not return a refresh_token"));
    }
    let expiry = obj
        .get("expires_in")
        .and_then(serde_json::Value::as_i64)
        .filter(|secs| *secs > 0)
        .map(|secs| now.saturating_add(secs));
    Ok((access_token, refresh_token, expiry))
}

pub fn authenticate_with(
    client_secrets_path: &Path,
    store: &dyn CredentialStore,
    http: &dyn HttpTransport,
    browser: &dyn BrowserOpener,
    timeout: Duration,
    now: i64,
) -> Result<String, String> {
    let secrets = load_client_secrets(client_secrets_path)?;
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|_| "failed to bind localhost OAuth callback listener".to_owned())?; // LCOV_EXCL_LINE: cannot run in a passing suite: ephemeral localhost bind failure
    let port = listener
        .local_addr()
        .map_err(|_| "failed to inspect localhost OAuth callback port".to_owned())? // LCOV_EXCL_LINE: cannot run in a passing suite: local_addr failure on bound listener
        .port();
    let redirect_uri = format!("http://127.0.0.1:{port}/");
    let (code_verifier, code_challenge) = pkce_pair()?;
    let state = random_urlsafe_token(32)?;
    let auth_url = build_auth_url(&secrets, &redirect_uri, &state, &code_challenge)?;
    let _ = crate::print_text(
        &format!("Open this URL in your browser to authorise Search Console:\n{auth_url}\n"),
        true,
    );
    browser.open(&auth_url)?;
    let code = wait_for_oauth_callback(&listener, &state, timeout)?;
    let form = [
        ("grant_type", "authorization_code"),
        ("code", code.as_str()),
        ("redirect_uri", redirect_uri.as_str()),
        ("client_id", secrets.client_id.as_str()),
        ("client_secret", secrets.client_secret.as_str()),
        ("code_verifier", code_verifier.as_str()),
    ];
    let token_resp = http.post_form(&secrets.token_uri, &form)?;
    let (access_token, refresh_token, expiry) =
        parse_token_response(&token_resp, true, true, now, "OAuth token exchange")?;
    let creds = StoredCredentials {
        token: Some(access_token),
        refresh_token: refresh_token.expect("required refresh_token validated"),
        token_uri: secrets.token_uri,
        client_id: secrets.client_id,
        client_secret: secrets.client_secret,
        scopes: vec![SCOPE.to_owned()],
        expiry,
    };
    let encoded = creds.to_json_string()?;
    store.set(KEYRING_SERVICE, KEYRING_ACCOUNT, &encoded)?;
    Ok("Search Console read-only credential stored in Windows Credential Manager.".into())
}

pub fn logout_with(store: &dyn CredentialStore) -> Result<String, String> {
    if store.delete(KEYRING_SERVICE, KEYRING_ACCOUNT)? {
        Ok("Search Console credential removed from Windows Credential Manager.".into())
    } else {
        Ok("No Search Console credential is stored.".into())
    }
}

pub fn load_credentials(store: &dyn CredentialStore) -> Result<StoredCredentials, String> {
    let raw = store
        .get(KEYRING_SERVICE, KEYRING_ACCOUNT)?
        .ok_or_else(|| NOT_AUTH_ERR.to_owned())?;
    parse_stored_credentials(&raw)
}

fn refresh_credentials(
    creds: &mut StoredCredentials,
    store: &dyn CredentialStore,
    http: &dyn HttpTransport,
    now: i64,
) -> Result<String, String> {
    let form = [
        ("grant_type", "refresh_token"),
        ("client_id", creds.client_id.as_str()),
        ("client_secret", creds.client_secret.as_str()),
        ("refresh_token", creds.refresh_token.as_str()),
    ];
    let resp = http.post_form(&creds.token_uri, &form)?;
    let (access_token, rotated_refresh, expiry) =
        parse_token_response(&resp, false, false, now, "OAuth token refresh")?;
    creds.token = Some(access_token.clone());
    if let Some(next_refresh) = rotated_refresh {
        creds.refresh_token = next_refresh;
    }
    creds.expiry = expiry;
    let encoded = creds.to_json_string()?;
    store.set(KEYRING_SERVICE, KEYRING_ACCOUNT, &encoded)?;
    Ok(access_token)
}

pub struct AuthorizedClient<'a> {
    pub store: &'a dyn CredentialStore,
    pub http: &'a dyn HttpTransport,
    pub now: fn() -> i64,
}

impl AuthorizedClient<'_> {
    fn ensure_token(&self, creds: &mut StoredCredentials) -> Result<String, String> {
        let now = (self.now)();
        if creds.needs_refresh(now) {
            return refresh_credentials(creds, self.store, self.http, now);
        }
        Ok(creds.token.clone().expect("non-empty token validated"))
    }

    fn send(
        &self,
        url: &str,
        bearer: &str,
        body: Option<&serde_json::Value>,
    ) -> Result<HttpResponse, String> {
        match body {
            Some(payload) => self.http.post_json(url, bearer, payload),
            None => self.http.get(url, bearer),
        }
    }

    pub fn request_json(
        &self,
        url: &str,
        body: Option<&serde_json::Value>,
    ) -> Result<Json, String> {
        let mut creds = load_credentials(self.store)?;
        let bearer = self.ensure_token(&mut creds)?;
        let mut resp = self.send(url, &bearer, body)?;
        if resp.status == 401 {
            let refreshed = refresh_credentials(&mut creds, self.store, self.http, (self.now)())?;
            resp = self.send(url, &refreshed, body)?;
        }
        if !(200..300).contains(&resp.status) {
            return Err(format!(
                "Search Console API request failed with HTTP {}",
                resp.status
            ));
        }
        pyjson::loads(&resp.body)
            .map_err(|_| "Search Console returned an unexpected response shape".to_owned())
    }
}

/// Offline self-test checks covering PKCE URLs, credential validation and token hygiene.
pub fn self_test_auth() -> Result<(), String> {
    let secrets = parse_client_secrets_str(
        r#"{"installed":{"client_id":"fabricated-client","client_secret":"fabricated-secret","auth_uri":"https://accounts.google.com/o/oauth2/auth","token_uri":"https://oauth2.googleapis.com/token"}}"#,
    )?;
    let (verifier, challenge) = pkce_pair()?;
    let url_text = build_auth_url(
        &secrets,
        "http://127.0.0.1:12345/",
        "fabricated-state",
        &challenge,
    )?;
    let parsed = url::Url::parse(&url_text).map_err(|e| e.to_string())?;
    let pairs: std::collections::HashMap<String, String> =
        parsed.query_pairs().into_owned().collect();
    let url_ok = pairs.get("scope").map(String::as_str) == Some(SCOPE)
        && pairs.get("redirect_uri").map(String::as_str) == Some("http://127.0.0.1:12345/")
        && pairs.get("state").map(String::as_str) == Some("fabricated-state")
        && pairs.get("code_challenge_method").map(String::as_str) == Some("S256")
        && pairs.get("code_challenge").map(String::as_str) == Some(challenge.as_str())
        && verifier.len() >= 43;
    super::ensure(url_ok, "PKCE authorization URL validation failed")?;
    let store = MemoryCredentialStore::new();
    for bad in ["[]", "null", "true", "42", "\"fabricated\""] {
        store.set(KEYRING_SERVICE, KEYRING_ACCOUNT, bad)?;
        let err = load_credentials(&store).unwrap_err();
        super::ensure(
            err.contains("credential is invalid"),
            "non-object credential accepted or wrong error",
        )?;
    }
    store.set(
        KEYRING_SERVICE,
        KEYRING_ACCOUNT,
        r#"{"refresh_token":"r","client_id":"c","client_secret":"s","scopes":["https://www.googleapis.com/auth/webmasters"]}"#,
    )?;
    let scope_err = load_credentials(&store).unwrap_err();
    super::ensure(
        scope_err.contains("exact read-only scope"),
        "escalated scope credential accepted or wrong error",
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    struct FakeHttp {
        responses: RefCell<std::collections::VecDeque<Result<HttpResponse, String>>>,
        calls: RefCell<Vec<(String, String)>>,
    }

    impl FakeHttp {
        fn with(items: Vec<Result<HttpResponse, String>>) -> Self {
            Self {
                responses: RefCell::new(items.into()),
                calls: RefCell::new(Vec::new()),
            }
        }
    }

    impl HttpTransport for FakeHttp {
        fn post_form(&self, url: &str, form: &[(&str, &str)]) -> Result<HttpResponse, String> {
            let keys: Vec<&str> = form.iter().map(|(k, _)| *k).collect();
            self.calls
                .borrow_mut()
                .push(("POST_FORM".into(), format!("{url}:{}", keys.join(","))));
            self.responses.borrow_mut().pop_front().unwrap()
        }

        fn post_json(
            &self,
            url: &str,
            bearer: &str,
            _body: &serde_json::Value,
        ) -> Result<HttpResponse, String> {
            self.calls
                .borrow_mut()
                .push(("POST_JSON".into(), format!("{url}|{bearer}")));
            self.responses.borrow_mut().pop_front().unwrap()
        }

        fn get(&self, url: &str, bearer: &str) -> Result<HttpResponse, String> {
            self.calls
                .borrow_mut()
                .push(("GET".into(), format!("{url}|{bearer}")));
            self.responses.borrow_mut().pop_front().unwrap()
        }
    }

    fn fixed_now() -> i64 {
        1_700_000_000
    }

    fn spawn_test_http_server() -> (std::net::SocketAddr, std::thread::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            for _ in 0..5 {
                let (mut stream, _) = listener.accept().unwrap();
                let mut buf = [0u8; 2048];
                let n = stream.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]);
                let resp: &[u8] = if req.starts_with("POST /token ") {
                    b"HTTP/1.1 200 OK\r\nContent-Length: 13\r\nConnection: close\r\n\r\n{\"ok\":\"form\"}"
                } else if req.starts_with("POST /json ") && req.contains("Bearer sec-tok") {
                    b"HTTP/1.1 200 OK\r\nContent-Length: 13\r\nConnection: close\r\n\r\n{\"ok\":\"json\"}"
                } else if req.starts_with("GET /redir ") {
                    b"HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1/other\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                } else if req.starts_with("GET /badutf8 ") {
                    b"HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\n\xff\xff\xff\xff"
                } else {
                    b"HTTP/1.1 401 Unauthorized\r\nContent-Length: 4\r\nConnection: close\r\n\r\nauth"
                };
                let _ = stream.write_all(resp);
            }
        });
        (addr, server)
    }

    #[test]
    fn ureq_transport_handles_http_statuses_and_bad_utf8() {
        let (addr, server) = spawn_test_http_server();
        let client = UreqTransport::new(Duration::from_secs(5));
        let form_resp = client
            .post_form(&format!("http://{addr}/token"), &[("k", "v")])
            .unwrap();
        assert_eq!(
            (form_resp.status, form_resp.body.as_str()),
            (200, "{\"ok\":\"form\"}")
        );
        let json_resp = client
            .post_json(
                &format!("http://{addr}/json"),
                "sec-tok",
                &serde_json::json!({"a": 1}),
            )
            .unwrap();
        assert_eq!(json_resp.status, 200);
        assert_eq!(
            client
                .get(&format!("http://{addr}/redir"), "sec-tok")
                .unwrap()
                .status,
            302
        );
        assert_eq!(
            client
                .get(&format!("http://{addr}/deny"), "sec-tok")
                .unwrap()
                .status,
            401
        );
        assert!(
            client
                .get(&format!("http://{addr}/badutf8"), "sec-tok")
                .is_err()
        );
        server.join().unwrap();
    }

    #[test]
    fn ureq_transport_maps_connection_and_timeout_errors_without_leaking_tokens() {
        let client = UreqTransport::new(Duration::from_secs(5));
        let dead = TcpListener::bind("127.0.0.1:0").unwrap();
        let dead_addr = dead.local_addr().unwrap();
        drop(dead);
        assert!(
            client
                .post_form(&format!("http://{dead_addr}/"), &[("k", "v")])
                .is_err()
        );
        assert!(
            client
                .post_json(
                    &format!("http://{dead_addr}/"),
                    "sec-tok",
                    &serde_json::json!({})
                )
                .is_err()
        );
        let err = client
            .get(&format!("http://{dead_addr}/"), "super-secret-token")
            .unwrap_err();
        assert!(!err.contains("super-secret-token") && err.contains("HTTP"));
        assert!(UreqTransport::map_err(&ureq::Error::TooManyRedirects).contains("redirects"));
        assert!(
            UreqTransport::map_err(&ureq::Error::Timeout(ureq::Timeout::Global))
                .contains("timed out")
        );
    }

    #[test]
    fn browser_command_and_runner_handle_errors_without_launching_a_browser() {
        let cmd = browser_command("https://accounts.google.com/o/oauth2/auth?a=1&b=2");
        let prog = cmd.get_program().to_string_lossy().to_ascii_lowercase();
        assert!(
            prog.contains("powershell") || prog.contains("xdg-open"),
            "{prog}"
        );
        let bad = Command::new("/definitely/missing/browser-binary-for-test");
        assert!(run_browser_command(bad).is_err());

        #[cfg(unix)]
        {
            assert!(run_browser_command(Command::new("true")).is_ok());
            assert!(run_browser_command(Command::new("false")).is_err());
        }
        #[cfg(windows)]
        {
            let mut ok_cmd = Command::new("cmd");
            ok_cmd.args(["/C", "exit 0"]);
            assert!(run_browser_command(ok_cmd).is_ok());
            let mut err_cmd = Command::new("cmd");
            err_cmd.args(["/C", "exit 1"]);
            assert!(run_browser_command(err_cmd).is_err());
        }
    }

    #[test]
    fn client_secrets_and_google_urls_reject_non_https_and_non_google_hosts() {
        for bad_url in [
            "http://accounts.google.com/o/oauth2/auth",
            "https://evil.example/o/oauth2/auth",
            "https://user@accounts.google.com/o/oauth2/auth",
            "https://accounts.google.com:8443/o/oauth2/auth",
            "https://accounts.google.com/o/oauth2/auth#frag",
            "not-a-url",
        ] {
            assert!(
                validate_google_https_url(bad_url, &ALLOWED_AUTH_HOSTS, "auth_uri").is_err(),
                "{bad_url}"
            );
        }

        let dir = tempfile::tempdir().unwrap();
        assert!(load_client_secrets(&dir.path().join("missing.json")).is_err());
        for bad_json in [
            "{",
            "{}",
            r#"{"web":{"client_id":"a","client_secret":"b","auth_uri":"https://accounts.google.com/auth","token_uri":"https://oauth2.googleapis.com/token"}}"#,
            r#"{"installed":{"client_id":"","client_secret":"b","auth_uri":"https://accounts.google.com/auth","token_uri":"https://oauth2.googleapis.com/token"}}"#,
            r#"{"installed":{"client_id":"a","client_secret":"b","auth_uri":"http://accounts.google.com/auth","token_uri":"https://oauth2.googleapis.com/token"}}"#,
        ] {
            assert!(parse_client_secrets_str(bad_json).is_err(), "{bad_json}");
        }
    }

    #[test]
    fn oauth_callback_rejects_denial_state_mismatch_replay_and_timeout() {
        let mut guard = CallbackGuard::new("expected-state".into());
        assert!(
            guard
                .validate_and_consume(
                    &url::Url::parse("http://127.0.0.1/?error=access_denied").unwrap()
                )
                .unwrap_err()
                .contains("access_denied")
        );
        assert!(
            guard
                .validate_and_consume(
                    &url::Url::parse("http://127.0.0.1/?code=abc&state=expected-state").unwrap()
                )
                .unwrap_err()
                .contains("consumed")
        );
        let mut bad_state = CallbackGuard::new("s1".into());
        assert!(
            bad_state
                .validate_and_consume(
                    &url::Url::parse("http://127.0.0.1/?code=abc&state=s2").unwrap()
                )
                .unwrap_err()
                .contains("mismatch")
        );
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        assert!(
            wait_for_oauth_callback(&listener, "s", Duration::from_millis(25))
                .unwrap_err()
                .contains("Timed out")
        );
    }

    #[test]
    fn oauth_callback_ignores_favicon_before_valid_code() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let sender = std::thread::spawn(move || {
            let mut s1 = TcpStream::connect(addr).unwrap();
            s1.write_all(b"GET /favicon.ico HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
                .unwrap();
            let _ = s1.read(&mut [0u8; 256]);
            let mut s2 = TcpStream::connect(addr).unwrap();
            s2.write_all(
                b"GET /?code=auth-code-123&state=good-state HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
            )
            .unwrap();
            let mut reply = String::new();
            let _ = s2.read_to_string(&mut reply);
            assert!(reply.contains("200 OK"), "{reply}");
        });
        assert_eq!(
            wait_for_oauth_callback(&listener, "good-state", Duration::from_secs(2)).unwrap(),
            "auth-code-123"
        );
        sender.join().unwrap();
    }

    struct TestCallbackBrowser;

    impl BrowserOpener for TestCallbackBrowser {
        fn open(&self, url: &str) -> Result<(), String> {
            trigger_test_callback(url, "")
        }
    }

    fn trigger_test_callback(auth_url: &str, suffix: &str) -> Result<(), String> {
        let parsed = url::Url::parse(auth_url).unwrap();
        let params: std::collections::HashMap<String, String> =
            parsed.query_pairs().into_owned().collect();
        let redirect = url::Url::parse(params.get("redirect_uri").unwrap()).unwrap();
        let state = params.get("state").unwrap().clone();
        let addr = format!("127.0.0.1:{}", redirect.port().unwrap());
        let req = format!(
            "GET /?code=fab-code&state={state}{suffix} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n"
        );
        std::thread::spawn(move || {
            let mut stream = TcpStream::connect(addr).unwrap();
            stream.write_all(req.as_bytes()).unwrap();
        });
        Ok(())
    }

    fn setup_auth_fixture() -> (
        tempfile::TempDir,
        std::path::PathBuf,
        MemoryCredentialStore,
        String,
    ) {
        let dir = tempfile::tempdir().unwrap();
        let secrets_path = dir.path().join("client.json");
        std::fs::write(
            &secrets_path,
            r#"{"installed":{"client_id":"cid","client_secret":"fab-sec","auth_uri":"https://accounts.google.com/o/oauth2/auth","token_uri":"https://oauth2.googleapis.com/token"}}"#,
        )
        .unwrap();
        let store = MemoryCredentialStore::new();
        let existing = r#"{"token":"old-tok","refresh_token":"old-ref","token_uri":"https://oauth2.googleapis.com/token","client_id":"cid","client_secret":"fab-sec","scopes":["https://www.googleapis.com/auth/webmasters.readonly"],"expiry":"2099-01-01T00:00:00Z"}"#.to_owned();
        store
            .set(KEYRING_SERVICE, KEYRING_ACCOUNT, &existing)
            .unwrap();
        (dir, secrets_path, store, existing)
    }

    #[test]
    fn authenticate_preserves_existing_credentials_on_scope_escalation_or_missing_refresh() {
        let (_dir, secrets_path, store, existing) = setup_auth_fixture();
        let escalated_body = format!(
            r#"{{"access_token":"new-tok","refresh_token":"new-ref","expires_in":3600,"token_type":"Bearer","scope":"{SCOPE} https://www.googleapis.com/auth/webmasters"}}"#
        );
        let no_refresh_body = format!(
            r#"{{"access_token":"new-tok","expires_in":3600,"token_type":"Bearer","scope":"{SCOPE}"}}"#
        );
        for (body, needle) in [
            (escalated_body, "exact requested read-only scope"),
            (no_refresh_body, "refresh_token"),
        ] {
            let http = FakeHttp::with(vec![Ok(HttpResponse { status: 200, body })]);
            let err = authenticate_with(
                &secrets_path,
                &store,
                &http,
                &TestCallbackBrowser,
                Duration::from_secs(2),
                fixed_now(),
            )
            .unwrap_err();
            assert!(err.contains(needle), "{err}");
            assert_eq!(
                store.get(KEYRING_SERVICE, KEYRING_ACCOUNT).unwrap(),
                Some(existing.clone())
            );
        }
    }

    #[test]
    fn authenticate_stores_valid_grant_and_logout_deletes_it() {
        let (_dir, secrets_path, store, _existing) = setup_auth_fixture();
        let good_http = FakeHttp::with(vec![Ok(HttpResponse {
            status: 200,
            body: format!(
                r#"{{"access_token":"fresh-tok","refresh_token":"fresh-ref","expires_in":3600,"token_type":"Bearer","scope":"{SCOPE}"}}"#
            ),
        })]);
        let msg = authenticate_with(
            &secrets_path,
            &store,
            &good_http,
            &TestCallbackBrowser,
            Duration::from_secs(2),
            fixed_now(),
        )
        .unwrap();
        assert!(msg.contains("stored in Windows Credential Manager"));
        let loaded = load_credentials(&store).unwrap();
        assert_eq!(
            (loaded.token.as_deref(), loaded.refresh_token.as_str()),
            (Some("fresh-tok"), "fresh-ref")
        );
        assert!(logout_with(&store).unwrap().contains("removed"));
        assert!(logout_with(&store).unwrap().contains("No Search Console"));
    }

    #[test]
    fn authorized_client_refreshes_on_expiry_and_on_401_without_leaking_secrets() {
        let store = MemoryCredentialStore::new();
        let expired = format!(
            r#"{{"token":"stale-tok","refresh_token":"fab-refresh-secret","token_uri":"{TOKEN_ENDPOINT}","client_id":"cid","client_secret":"fab-client-secret","scopes":["{SCOPE}"],"expiry":"2020-01-01T00:00:00Z"}}"#
        );
        store
            .set(KEYRING_SERVICE, KEYRING_ACCOUNT, &expired)
            .unwrap();
        let http = FakeHttp::with(vec![
            Ok(HttpResponse {
                status: 200,
                body: format!(r#"{{"access_token":"refreshed-tok-1","expires_in":3600,"token_type":"Bearer","scope":"{SCOPE}"}}"#),
            }),
            Ok(HttpResponse { status: 401, body: "{\"error\":{\"code\":401}}".into() }),
            Ok(HttpResponse {
                status: 200,
                body: r#"{"access_token":"refreshed-tok-2","refresh_token":"rotated-refresh","expires_in":3600,"token_type":"Bearer"}"#.into(),
            }),
            Ok(HttpResponse { status: 200, body: r#"{"sitemap":[]}"#.into() }),
            Ok(HttpResponse { status: 403, body: "sensitive-leak-marker fab-client-secret".into() }),
        ]);
        let client = AuthorizedClient {
            store: &store,
            http: &http,
            now: fixed_now,
        };
        let json = client
            .request_json(
                "https://www.googleapis.com/webmasters/v3/sites/x/sitemaps",
                Some(&serde_json::json!({})),
            )
            .unwrap();
        assert_eq!(json.get("sitemap"), Some(&Json::Array(vec![])));
        let saved = load_credentials(&store).unwrap();
        assert_eq!(
            (saved.token.as_deref(), saved.refresh_token.as_str()),
            (Some("refreshed-tok-2"), "rotated-refresh")
        );

        let err = client
            .request_json(
                "https://www.googleapis.com/webmasters/v3/sites/x/sitemaps",
                None,
            )
            .unwrap_err();
        assert_eq!(err, "Search Console API request failed with HTTP 403");
        assert!(!err.contains("sensitive-leak-marker") && !err.contains("refreshed-tok-2"));
    }

    #[test]
    fn client_secrets_and_stored_credentials_reject_all_malformed_variants() {
        let dir = tempfile::tempdir().unwrap();
        let bad_utf8 = dir.path().join("bad-utf8.json");
        std::fs::write(&bad_utf8, [0xffu8, 0xfe]).unwrap();
        assert!(load_client_secrets(&bad_utf8).is_err());

        for bad_secret in [
            r#"{"installed":{"client_id":"a","auth_uri":"https://accounts.google.com/auth","token_uri":"https://oauth2.googleapis.com/token"}}"#,
            r#"{"installed":{"client_id":"a","client_secret":"b","token_uri":"https://oauth2.googleapis.com/token"}}"#,
            r#"{"installed":{"client_id":"a","client_secret":"b","auth_uri":"https://accounts.google.com/auth"}}"#,
        ] {
            assert!(
                parse_client_secrets_str(bad_secret).is_err(),
                "{bad_secret}"
            );
        }

        let valid_min = StoredCredentials {
            token: None,
            refresh_token: "fab-ref".into(),
            token_uri: TOKEN_ENDPOINT.into(),
            client_id: "cid".into(),
            client_secret: "fab-sec".into(),
            scopes: vec![SCOPE.into()],
            expiry: None,
        };
        assert!(valid_min.needs_refresh(fixed_now()));
        let roundtrip = parse_stored_credentials(&valid_min.to_json_string().unwrap()).unwrap();
        assert_eq!((roundtrip.token, roundtrip.expiry), (None, None));

        for bad_cred in [
            r#"{"refresh_token":"r","client_id":"c","client_secret":"s","scopes":["https://www.googleapis.com/auth/webmasters.readonly"],"universe_domain":"evil"}"#,
            r#"{"refresh_token":"r","client_id":"c","client_secret":"s","scopes":["https://www.googleapis.com/auth/webmasters.readonly"],"token_uri":"http://oauth2.googleapis.com/token"}"#,
            r#"{"refresh_token":"r","client_id":"c","client_secret":"s","scopes":["https://www.googleapis.com/auth/webmasters.readonly"],"expiry":"bad-date"}"#,
            r#"{"refresh_token":"r","client_id":"c","client_secret":"s","scopes":["https://www.googleapis.com/auth/webmasters.readonly"],"expiry":123}"#,
            r#"{"refresh_token":"r","client_id":"c","client_secret":"s","scopes":["https://www.googleapis.com/auth/webmasters.readonly"],"token":123}"#,
            r#"{"refresh_token":"r","client_id":"c","client_secret":"s","scopes":[123]}"#,
            r#"{"refresh_token":"r","client_id":"c","client_secret":"s","scopes":123}"#,
        ] {
            assert!(parse_stored_credentials(bad_cred).is_err(), "{bad_cred}");
        }
        let str_scope = format!(
            r#"{{"refresh_token":"r","client_id":"c","client_secret":"s","scopes":"{SCOPE}"}}"#
        );
        assert_eq!(
            parse_stored_credentials(&str_scope).unwrap().scopes,
            vec![SCOPE]
        );
    }

    #[test]
    fn callback_listener_and_guard_reject_malformed_http_and_request_floods() {
        let mut g = CallbackGuard::new("expected-state".into());
        for q in [
            "http://127.0.0.1/?code=a&extra=1",
            "http://127.0.0.1/?code=a&state=short",
            "http://127.0.0.1/?state=expected-state",
        ] {
            let mut single = CallbackGuard::new("expected-state".into());
            assert!(
                single
                    .validate_and_consume(&url::Url::parse(q).unwrap())
                    .is_err(),
                "{q}"
            );
        }
        assert!(
            g.validate_and_consume(
                &url::Url::parse("http://127.0.0.1/?state=expected-state&code=ok").unwrap()
            )
            .is_ok()
        );

        for req in [
            b"".as_slice(),
            b"GARBAGE\r\n\r\n",
            b"POST / HTTP/1.1\r\n\r\n",
            b"GET :999999/ HTTP/1.1\r\n\r\n",
            b"GET /other?code=a&state=s HTTP/1.1\r\n\r\n",
            b"GET /?state=wrong HTTP/1.1\r\n\r\n",
        ] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let addr = listener.local_addr().unwrap();
            let raw = req.to_vec();
            let t = std::thread::spawn(move || {
                let mut stream = TcpStream::connect(addr).unwrap();
                let _ = stream.write_all(&raw);
                let _ = stream.shutdown(std::net::Shutdown::Write);
                let mut sink = [0u8; 256];
                let _ = stream.read(&mut sink);
            });
            assert!(wait_for_oauth_callback(&listener, "s", Duration::from_secs(2)).is_err());
            t.join().unwrap();
        }
    }

    #[test]
    fn callback_flood_is_rejected() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let t = std::thread::spawn(move || {
            for _ in 0..MAX_CALLBACK_REQUESTS {
                let mut stream = TcpStream::connect(addr).unwrap();
                let _ = stream.write_all(b"GET /favicon.ico HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
                let _ = stream.read(&mut [0u8; 128]);
            }
        });
        let err = wait_for_oauth_callback(&listener, "s", Duration::from_secs(2)).unwrap_err();
        assert!(err.contains("too many unrelated"));
        t.join().unwrap();
    }

    #[test]
    fn token_response_and_api_shape_errors_are_rejected() {
        for (status, body, req_scope) in [
            (400, "{}", true),
            (200, "[]", true),
            (200, r#"{"scope":"x"}"#, true),
            (200, r#"{"access_token":"t","token_type":"MAC"}"#, true),
            (200, r#"{"access_token":"t","token_type":"Bearer"}"#, true),
        ] {
            let resp = HttpResponse {
                status,
                body: body.into(),
            };
            assert!(parse_token_response(&resp, false, req_scope, 0, "tx").is_err());
        }

        let http = FakeHttp::with(vec![Ok(HttpResponse {
            status: 200,
            body: "{bad".into(),
        })]);
        let store = MemoryCredentialStore::new();
        let valid = format!(
            r#"{{"token":"ok","refresh_token":"r","token_uri":"{TOKEN_ENDPOINT}","client_id":"cid","client_secret":"fab","scopes":["{SCOPE}"],"expiry":"2099-01-01T00:00:00Z"}}"#
        );
        store.set(KEYRING_SERVICE, KEYRING_ACCOUNT, &valid).unwrap();
        let client = AuthorizedClient {
            store: &store,
            http: &http,
            now: fixed_now,
        };
        assert!(
            client
                .request_json("https://www.googleapis.com/x", None)
                .unwrap_err()
                .contains("unexpected response shape")
        );
    }
}
