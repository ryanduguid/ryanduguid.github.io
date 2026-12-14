// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! HTTPS transport, browser launch boundary, OAuth login/logout orchestration,
//! automatic token refresh and offline OAuth/credential hygiene self-tests.

use super::SCOPE;
pub use super::oauth::HttpResponse;
use super::oauth::{
    ClientSecrets, StoredCredentials, build_auth_url, load_client_secrets,
    parse_client_secrets_str, parse_stored_credentials, parse_token_response, pkce_pair,
    random_urlsafe_token, wait_for_oauth_callback,
};
use super::store::{CredentialStore, KEYRING_ACCOUNT, KEYRING_SERVICE, MemoryCredentialStore};
use crate::pyjson::{self, Json};
use std::net::TcpListener;
use std::path::Path;
use std::process::Command;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const DEFAULT_AUTH_TIMEOUT: Duration = Duration::from_secs(120);
const MAX_HTTP_BODY_BYTES: u64 = 16 * 1024 * 1024;
const NOT_AUTH_ERR: &str =
    "Search Console is not authenticated. Run auth with a Google Desktop OAuth client file.";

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

    pub fn map_err(error: &ureq::Error) -> String {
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

pub fn browser_command(url: &str) -> Command {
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

pub fn run_browser_command(mut cmd: Command) -> Result<(), String> {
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

fn exchange_and_store_grant(
    secrets: ClientSecrets,
    redirect_uri: &str,
    code: &str,
    code_verifier: &str,
    store: &dyn CredentialStore,
    http: &dyn HttpTransport,
    now: i64,
) -> Result<String, String> {
    let form = [
        ("grant_type", "authorization_code"),
        ("code", code),
        ("redirect_uri", redirect_uri),
        ("client_id", secrets.client_id.as_str()),
        ("client_secret", secrets.client_secret.as_str()),
        ("code_verifier", code_verifier),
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
    exchange_and_store_grant(
        secrets,
        &redirect_uri,
        &code,
        &code_verifier,
        store,
        http,
        now,
    )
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

impl<'a> AuthorizedClient<'a> {
    /// A client on the system clock; tests build the struct to fix the time.
    pub fn new(store: &'a dyn CredentialStore, http: &'a dyn HttpTransport) -> Self {
        AuthorizedClient {
            store,
            http,
            now: now_epoch_secs,
        }
    }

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
