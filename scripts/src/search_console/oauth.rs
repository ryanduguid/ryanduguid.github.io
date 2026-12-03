// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! OAuth2 PKCE helpers, strict Google URL validation, localhost loopback
//! callback listener and Google authorized-user credential JSON validation.

use super::SCOPE;
use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::Path;
use std::time::{Duration, Instant};

pub const TOKEN_ENDPOINT: &str = "https://oauth2.googleapis.com/token";
pub const REFRESH_THRESHOLD_SECS: i64 = 300;
pub const ALLOWED_AUTH_HOSTS: [&str; 1] = ["accounts.google.com"];
pub const ALLOWED_TOKEN_HOSTS: [&str; 3] = [
    "oauth2.googleapis.com",
    "accounts.google.com",
    "www.googleapis.com",
];
pub const MAX_CALLBACK_REQUESTS: usize = 16;

pub const INVALID_CRED_ERR: &str =
    "The stored Search Console credential is invalid. Run logout, then auth.";
pub const SCOPE_CRED_ERR: &str = "The stored Search Console credential does not have the exact read-only scope. Run logout, then auth.";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HttpResponse {
    pub status: u16,
    pub body: String,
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
    URL_SAFE_NO_PAD.encode(Sha256::digest(code_verifier.as_bytes()))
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
    let (a, b) = (a.as_bytes(), b.as_bytes());
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub struct CallbackGuard {
    expected_state: Option<String>,
}

impl CallbackGuard {
    pub fn new(expected_state: String) -> Self {
        Self {
            expected_state: Some(expected_state),
        }
    }

    pub fn validate_and_consume(&mut self, query: &url::Url) -> Result<String, String> {
        let Some(expected) = self.expected_state.take() else {
            return Err("OAuth state already consumed".into());
        };
        let (mut code, mut state, mut oauth_error) = (None, None, None);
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

/// Write within the time left before `deadline`; the timeout error if it passes meanwhile.
fn write_http_response(
    stream: &mut TcpStream,
    deadline: Instant,
    status_line: &str,
    body: &str,
) -> Result<(), String> {
    stream
        .set_write_timeout(Some(time_left(deadline)?))
        .map_err(|_| CALLBACK_SETUP_FAILED.to_owned())?; // LCOV_EXCL_LINE: cannot run in a passing suite: socket option failure on an accepted loopback stream
    let response = format!(
        "HTTP/1.1 {status_line}\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(response.as_bytes());
    let _ = stream.flush();
    time_left(deadline)?;
    Ok(())
}

enum RequestOutcome {
    Ignore,
    Done(Result<String, String>),
}

fn parse_callback_target(
    head: &str,
) -> Result<url::Url, (&'static str, &'static str, &'static str)> {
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

const CALLBACK_TIMED_OUT: &str = "Timed out waiting for OAuth callback";
const CALLBACK_SETUP_FAILED: &str = "failed to configure OAuth callback connection";

fn time_left(deadline: Instant) -> Result<Duration, String> {
    let left = deadline.saturating_duration_since(Instant::now());
    if left.is_zero() {
        return Err(CALLBACK_TIMED_OUT.into());
    }
    Ok(left)
}

/// Read one complete request line before the sign-in deadline.
/// `None` when the peer stops, the buffer fills or 5 s pass before a line ends.
fn read_request_line(stream: &mut TcpStream, deadline: Instant) -> Result<Option<String>, String> {
    let setup_failed = |_| CALLBACK_SETUP_FAILED.to_owned(); // LCOV_EXCL_LINE: cannot run in a passing suite: socket option failure on an accepted loopback stream
    // Windows sockets inherit the listener's non-blocking mode; these reads must block.
    stream.set_nonblocking(false).map_err(setup_failed)?;
    let until = Instant::now() + Duration::from_secs(5);
    let mut buf = [0u8; 8192];
    let mut n = 0;
    loop {
        let left = time_left(deadline)?;
        if let Some(end) = buf[..n].iter().position(|&b| b == b'\n') {
            return Ok(Some(String::from_utf8_lossy(&buf[..=end]).into_owned()));
        }
        // A zero timeout is an error, so stop before setting one.
        let wait = left.min(until.saturating_duration_since(Instant::now()));
        if wait.is_zero() || n == buf.len() {
            return Ok(None);
        }
        stream.set_read_timeout(Some(wait)).map_err(setup_failed)?;
        match stream.read(&mut buf[n..]) {
            Ok(read) if read > 0 => n += read,
            _ => return Ok(None),
        }
    }
}

fn handle_callback_connection(
    mut stream: TcpStream,
    guard: &mut CallbackGuard,
    deadline: Instant,
) -> Result<RequestOutcome, String> {
    // A browser's speculative preconnect sends nothing, and an incomplete line is never acted on;
    // neither ends the sign-in.
    let Some(head) = read_request_line(&mut stream, deadline)? else {
        return Ok(RequestOutcome::Ignore);
    };
    let parsed = match parse_callback_target(&head) {
        Ok(url) => url,
        Err((status, body, msg)) => {
            write_http_response(&mut stream, deadline, status, body)?;
            return Ok(RequestOutcome::Done(Err(msg.into())));
        }
    };
    if parsed.path() == "/favicon.ico" {
        write_http_response(&mut stream, deadline, "404 Not Found", "")?;
        return Ok(RequestOutcome::Ignore);
    }
    if parsed.path() != "/" {
        write_http_response(
            &mut stream,
            deadline,
            "404 Not Found",
            "Unexpected callback path.",
        )?;
        return Ok(RequestOutcome::Done(Err(
            "OAuth callback requested an unexpected path".into(),
        )));
    }
    time_left(deadline)?;
    match guard.validate_and_consume(&parsed) {
        Ok(code) => {
            write_http_response(
                &mut stream,
                deadline,
                "200 OK",
                "<!doctype html><html><body><p>Search Console authentication complete. You may close this window.</p></body></html>",
            )?;
            Ok(RequestOutcome::Done(Ok(code)))
        }
        Err(err) => {
            write_http_response(
                &mut stream,
                deadline,
                "400 Bad Request",
                "<!doctype html><html><body><p>Authorisation failed. Return to your terminal.</p></body></html>",
            )?;
            Ok(RequestOutcome::Done(Err(err)))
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
                if let RequestOutcome::Done(result) =
                    handle_callback_connection(stream, &mut guard, deadline)?
                {
                    return result;
                }
                if attempts >= MAX_CALLBACK_REQUESTS {
                    return Err("OAuth callback received too many unrelated requests".into());
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                time_left(deadline)?;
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

impl StoredCredentials {
    pub fn to_json_string(&self) -> Result<String, String> {
        let mut map = serde_json::Map::new();
        let token_val = self.token.as_ref().map_or(serde_json::Value::Null, |t| {
            serde_json::Value::String(t.clone())
        });
        map.insert("token".into(), token_val);
        map.insert("refresh_token".into(), self.refresh_token.clone().into());
        map.insert("token_uri".into(), self.token_uri.clone().into());
        map.insert("client_id".into(), self.client_id.clone().into());
        map.insert("client_secret".into(), self.client_secret.clone().into());
        map.insert(
            "scopes".into(),
            serde_json::Value::from(self.scopes.clone()),
        );
        map.insert("universe_domain".into(), "googleapis.com".into());
        map.insert("account".into(), String::new().into());
        if let Some(exp) = self.expiry {
            map.insert("expiry".into(), format_rfc3339_epoch(exp)?.into());
        }
        serde_json::to_string(&serde_json::Value::Object(map)).map_err(|e| e.to_string())
    }

    pub fn needs_refresh(&self, now: i64) -> bool {
        match (&self.token, self.expiry) {
            (Some(_), Some(exp)) => now.saturating_add(REFRESH_THRESHOLD_SECS) >= exp,
            _ => true,
        }
    }
}

pub fn parse_token_response(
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
