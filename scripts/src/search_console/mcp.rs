// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Local stdio JSON-RPC 2.0 MCP server exposing the 3 bounded read-only
//! Search Console tools (`compare_search_performance`, `inspect_url`,
//! `list_sitemaps`). Stdout carries only newline-delimited JSON-RPC messages;
//! authentication commands (`auth`, `logout`) stay CLI-only.

use super::auth::{HttpResponse, HttpTransport, UreqTransport};
use super::store::{
    CredentialStore, DefaultCredentialStore, KEYRING_ACCOUNT, KEYRING_SERVICE,
    MemoryCredentialStore,
};
use super::{
    ALLOWED_DIMENSIONS, DEFAULT_DAYS, MAX_DAYS, MAX_ROWS, compare_search_performance_with,
    default_dimensions, inspect_url_with, json_to_serde, list_sitemaps_with, parse_date,
};
use crate::pyjson::{self, Dump, Json};
use serde_json::{Map, Value, json};
use std::collections::VecDeque;
use std::io::{self, BufRead, Write};

const SERVER_NAME: &str = "duguid-search-console";
const SERVER_VERSION: &str = "1.0.0";
const SERVER_INSTRUCTIONS: &str = "Bounded, read-only evidence from one Search Console property.";
const DEFAULT_PROTOCOL_VERSION: &str = "2025-03-26";
const SUPPORTED_PROTOCOLS: [&str; 3] = ["2025-06-18", "2025-03-26", "2024-11-05"];

fn error_response(id: Value, code: i64, message: &str) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": {
            "code": code,
            "message": message,
        }
    })
}

fn ok_response(id: Value, result: Value) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": result,
    })
}

fn negotiate_protocol(params: Option<&Map<String, Value>>) -> String {
    let requested = params
        .and_then(|map| map.get("protocolVersion"))
        .and_then(Value::as_str);
    match requested {
        Some(version) if SUPPORTED_PROTOCOLS.contains(&version) => version.to_owned(),
        _ => DEFAULT_PROTOCOL_VERSION.to_owned(),
    }
}

fn optional_object_params(
    params: Option<&Value>,
) -> Result<Option<&Map<String, Value>>, (i64, String)> {
    match params {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Object(map)) => Ok(Some(map)),
        Some(_) => Err((-32602, "Invalid params: expected object".into())),
    }
}

fn ro_annotations() -> Value {
    json!({
        "readOnlyHint": true,
        "idempotentHint": true,
    })
}

fn compare_tool_def() -> Value {
    json!({
        "name": "compare_search_performance",
        "description": "Compare adjacent finalised periods and rank click/impression changes.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "end_date": { "type": "string", "description": "Finalised inclusive end date in YYYY-MM-DD format." },
                "days": { "type": "integer", "default": DEFAULT_DAYS, "minimum": 1, "maximum": MAX_DAYS },
                "dimensions": { "type": "array", "items": { "type": "string", "enum": ALLOWED_DIMENSIONS }, "default": ["page", "query"], "minItems": 1 },
                "row_limit": { "type": "integer", "default": MAX_ROWS, "minimum": 1, "maximum": MAX_ROWS }
            },
            "required": ["end_date"],
            "additionalProperties": false
        },
        "annotations": ro_annotations()
    })
}

fn inspect_tool_def() -> Value {
    json!({
        "name": "inspect_url",
        "description": "Read Google's index status for one exact same-site HTTPS URL.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "url": { "type": "string", "description": "Exact HTTPS URL on duguid.com.au or www.duguid.com.au." }
            },
            "required": ["url"],
            "additionalProperties": false
        },
        "annotations": ro_annotations()
    })
}

fn sitemaps_tool_def() -> Value {
    json!({
        "name": "list_sitemaps",
        "description": "List the sitemaps currently reported for the fixed property.",
        "inputSchema": {
            "type": "object",
            "properties": {},
            "additionalProperties": false
        },
        "annotations": ro_annotations()
    })
}

fn tool_definitions() -> Value {
    json!({
        "tools": [compare_tool_def(), inspect_tool_def(), sitemaps_tool_def()]
    })
}

fn reject_unknown_keys(args: &Map<String, Value>, allowed: &[&str]) -> Result<(), String> {
    if let Some(key) = args.keys().find(|k| !allowed.contains(&k.as_str())) {
        return Err(format!("unknown argument: {key}"));
    }
    Ok(())
}

fn extract_int_arg(args: &Map<String, Value>, name: &str, default: i64) -> Result<i64, String> {
    let Some(value) = args.get(name) else {
        return Ok(default);
    };
    let Value::Number(num) = value else {
        return Err(format!("{name} must be an integer"));
    };
    if let Some(i) = num.as_i64() {
        return Ok(i);
    }
    if num.is_u64() {
        return Ok(i64::MAX);
    }
    Err(format!("{name} must be an integer"))
}

fn extract_dimensions_arg(args: &Map<String, Value>) -> Result<Vec<String>, String> {
    let Some(value) = args.get("dimensions") else {
        return Ok(default_dimensions());
    };
    let Value::Array(items) = value else {
        return Err("dimensions must be a list of strings".into());
    };
    items
        .iter()
        .map(|item| {
            item.as_str()
                .map(str::to_owned)
                .ok_or_else(|| "dimensions must be a list of strings".to_owned())
        })
        .collect()
}

fn call_compare_tool(
    args: &Map<String, Value>,
    store: &dyn CredentialStore,
    http: &dyn HttpTransport,
) -> Result<Json, String> {
    reject_unknown_keys(args, &["end_date", "days", "dimensions", "row_limit"])?;
    let end_raw = args
        .get("end_date")
        .and_then(Value::as_str)
        .ok_or_else(|| "end_date must be an ISO date in YYYY-MM-DD format".to_owned())?;
    let end_date = parse_date(end_raw, "end_date")?;
    let days = extract_int_arg(args, "days", DEFAULT_DAYS)?;
    let dimensions = extract_dimensions_arg(args)?;
    let row_limit = extract_int_arg(args, "row_limit", MAX_ROWS)?;
    compare_search_performance_with(end_date, days, &dimensions, row_limit, store, http)
}

fn call_inspect_tool(
    args: &Map<String, Value>,
    store: &dyn CredentialStore,
    http: &dyn HttpTransport,
) -> Result<Json, String> {
    reject_unknown_keys(args, &["url"])?;
    let url = args
        .get("url")
        .and_then(Value::as_str)
        .ok_or_else(|| "url must be a string".to_owned())?;
    inspect_url_with(url, store, http)
}

fn call_sitemaps_tool(
    args: &Map<String, Value>,
    store: &dyn CredentialStore,
    http: &dyn HttpTransport,
) -> Result<Json, String> {
    reject_unknown_keys(args, &[])?;
    list_sitemaps_with(store, http)
}

fn format_tool_result(outcome: Result<Json, String>) -> Value {
    match outcome {
        Ok(payload) => match json_to_serde(&payload) {
            Ok(structured) => {
                let text = pyjson::dumps(
                    &payload,
                    Dump {
                        indent: Some(2),
                        sort_keys: true,
                        ..Dump::default()
                    },
                );
                json!({
                    "content": [{ "type": "text", "text": text }],
                    "structuredContent": structured,
                    "isError": false,
                })
            }
            Err(err) => json!({
                "content": [{ "type": "text", "text": err }],
                "isError": true,
            }),
        },
        Err(err) => json!({
            "content": [{ "type": "text", "text": err }],
            "isError": true,
        }),
    }
}

fn handle_tools_call(
    params: Option<&Value>,
    store: &dyn CredentialStore,
    http: &dyn HttpTransport,
) -> Result<Value, (i64, String)> {
    let map = optional_object_params(params)?.ok_or_else(|| {
        (
            -32602,
            "Invalid params: missing tools/call object".to_owned(),
        )
    })?;
    let name = map
        .get("name")
        .and_then(Value::as_str)
        .ok_or_else(|| (-32602, "Invalid params: missing tool name".to_owned()))?;
    let empty = Map::new();
    let args = match map.get("arguments") {
        None | Some(Value::Null) => &empty,
        Some(Value::Object(obj)) => obj,
        Some(_) => return Err((-32602, "Invalid params: arguments must be an object".into())),
    };
    let outcome = match name {
        "compare_search_performance" => call_compare_tool(args, store, http),
        "inspect_url" => call_inspect_tool(args, store, http),
        "list_sitemaps" => call_sitemaps_tool(args, store, http),
        _ => return Err((-32602, format!("Unknown tool: {name}"))),
    };
    Ok(format_tool_result(outcome))
}

fn handle_initialize(params: Option<&Value>) -> Result<Value, (i64, String)> {
    let map = optional_object_params(params)?;
    let protocol = negotiate_protocol(map);
    Ok(json!({
        "protocolVersion": protocol,
        "capabilities": {
            "tools": {
                "listChanged": false
            }
        },
        "serverInfo": {
            "name": SERVER_NAME,
            "version": SERVER_VERSION,
        },
        "instructions": SERVER_INSTRUCTIONS,
    }))
}

fn dispatch_request(
    method: &str,
    params: Option<&Value>,
    store: &dyn CredentialStore,
    http: &dyn HttpTransport,
) -> Result<Value, (i64, String)> {
    match method {
        "initialize" => handle_initialize(params),
        "ping" => {
            optional_object_params(params)?;
            Ok(json!({}))
        }
        "tools/list" => {
            optional_object_params(params)?;
            Ok(tool_definitions())
        }
        "tools/call" => handle_tools_call(params, store, http),
        _ => Err((-32601, format!("Method not found: {method}"))),
    }
}

fn valid_id(value: Option<&Value>) -> Option<Option<Value>> {
    match value {
        None => Some(None),
        Some(v @ (Value::String(_) | Value::Null)) => Some(Some(v.clone())),
        Some(v @ Value::Number(_)) => Some(Some(v.clone())),
        Some(_) => None,
    }
}

/// Process one newline-framed JSON-RPC 2.0 request or notification line.
/// Returns `None` for notifications, which JSON-RPC 2.0 forbids replying to.
pub fn handle_line(
    line: &str,
    store: &dyn CredentialStore,
    http: &dyn HttpTransport,
) -> Option<Value> {
    let Ok(Value::Object(obj)) = serde_json::from_str::<Value>(line) else {
        let code = if serde_json::from_str::<Value>(line).is_ok() {
            -32600
        } else {
            -32700
        };
        let msg = if code == -32700 {
            "Parse error"
        } else {
            "Invalid Request"
        };
        return Some(error_response(Value::Null, code, msg));
    };
    let Some(id_opt) = valid_id(obj.get("id")) else {
        return Some(error_response(Value::Null, -32600, "Invalid Request"));
    };
    let jsonrpc_ok = obj.get("jsonrpc").and_then(Value::as_str) == Some("2.0");
    let method = obj
        .get("method")
        .and_then(Value::as_str)
        .filter(|m| !m.is_empty());
    if !jsonrpc_ok || method.is_none() {
        return Some(error_response(
            id_opt.unwrap_or(Value::Null),
            -32600,
            "Invalid Request",
        ));
    }
    let method = method.expect("checked Some");
    let Some(req_id) = id_opt else {
        // Notifications (including `notifications/initialized`) never emit a reply.
        return None;
    };
    let params = obj.get("params");
    Some(match dispatch_request(method, params, store, http) {
        Ok(result) => ok_response(req_id, result),
        Err((code, msg)) => error_response(req_id, code, &msg),
    })
}

/// Serve newline-delimited JSON-RPC 2.0 over injected reader/writer streams.
pub fn serve_with<R: BufRead, W: Write>(
    reader: &mut R,
    writer: &mut W,
    store: &dyn CredentialStore,
    http: &dyn HttpTransport,
) -> Result<(), String> {
    let mut line = String::new();
    loop {
        line.clear();
        let bytes = reader
            .read_line(&mut line)
            .map_err(|e| format!("failed to read MCP stdin: {e}"))?;
        if bytes == 0 {
            return Ok(());
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some(response) = handle_line(trimmed, store, http) {
            let mut serialised = serde_json::to_string(&response).map_err(|e| e.to_string())?;
            serialised.push('\n');
            writer
                .write_all(serialised.as_bytes())
                .and_then(|()| writer.flush())
                .map_err(|e| format!("failed to write MCP stdout: {e}"))?;
        }
    }
}

/// Run the stdio JSON-RPC 2.0 MCP server until stdin closes.
pub fn serve_stdio() -> Result<(), String> {
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut reader = stdin.lock();
    let mut writer = stdout.lock();
    serve_with(
        &mut reader,
        &mut writer,
        &DefaultCredentialStore,
        &UreqTransport::default(),
    )
}

#[derive(Default)]
struct SelfTestHttp {
    posts: std::cell::RefCell<VecDeque<HttpResponse>>,
    gets: std::cell::RefCell<VecDeque<HttpResponse>>,
    calls: std::cell::RefCell<usize>,
}

impl HttpTransport for SelfTestHttp {
    fn post_form(&self, _url: &str, _form: &[(&str, &str)]) -> Result<HttpResponse, String> {
        Err("unexpected token refresh in MCP self-test".into())
    }

    fn post_json(&self, _url: &str, _bearer: &str, _body: &Value) -> Result<HttpResponse, String> {
        *self.calls.borrow_mut() += 1;
        Ok(self.posts.borrow_mut().pop_front().expect("fixture post"))
    }

    fn get(&self, _url: &str, _bearer: &str) -> Result<HttpResponse, String> {
        *self.calls.borrow_mut() += 1;
        Ok(self.gets.borrow_mut().pop_front().expect("fixture get"))
    }
}

fn self_test_store() -> Result<MemoryCredentialStore, String> {
    let store = MemoryCredentialStore::new();
    let cred = json!({
        "token": "fab-access",
        "refresh_token": "fab-refresh",
        "client_id": "fab-client",
        "client_secret": "fab-secret",
        "token_uri": "https://oauth2.googleapis.com/token",
        "scopes": [super::SCOPE],
        "expiry": "2099-01-01T00:00:00Z"
    });
    store.set(KEYRING_SERVICE, KEYRING_ACCOUNT, &cred.to_string())?;
    Ok(store)
}

fn check_tool_listing(store: &dyn CredentialStore, http: &dyn HttpTransport) -> Result<(), String> {
    let list_req = json!({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}).to_string();
    let list_resp = handle_line(&list_req, store, http).ok_or("missing tools/list response")?;
    let tools = list_resp["result"]["tools"]
        .as_array()
        .ok_or("tools/list missing array")?;
    let names: Vec<&str> = tools.iter().filter_map(|t| t["name"].as_str()).collect();
    super::ensure(
        names == ["compare_search_performance", "inspect_url", "list_sitemaps"],
        "MCP tool listing mismatch",
    )?;
    let annotations_ok = tools.iter().all(|t| {
        t["annotations"]["readOnlyHint"] == json!(true)
            && t["annotations"]["idempotentHint"] == json!(true)
            && t["inputSchema"]["additionalProperties"] == json!(false)
    });
    super::ensure(
        annotations_ok,
        "MCP tool annotations or schema strictness mismatch",
    )
}

fn check_mcp_calls(store: &dyn CredentialStore, http: &SelfTestHttp) -> Result<(), String> {
    let cmp_req = json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"compare_search_performance","arguments":{"end_date":"2026-08-28","days":7,"row_limit":50}}}).to_string();
    let cmp_resp = handle_line(&cmp_req, store, http).ok_or("missing compare response")?;
    let insp_req = json!({"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"inspect_url","arguments":{"url":"https://duguid.com.au/tools/coal-lsl-levy/"}}}).to_string();
    let insp_resp = handle_line(&insp_req, store, http).ok_or("missing inspect response")?;
    let sm_req =
        json!({"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"list_sitemaps"}})
            .to_string();
    let sm_resp = handle_line(&sm_req, store, http).ok_or("missing sitemaps response")?;
    let bad_req = json!({"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"inspect_url","arguments":{"url":"http://duguid.com.au/"}}}).to_string();
    let bad_resp = handle_line(&bad_req, store, http).ok_or("missing error response")?;
    super::ensure(
        cmp_resp["result"]["isError"] == json!(false)
            && insp_resp["result"]["isError"] == json!(false)
            && sm_resp["result"]["isError"] == json!(false)
            && bad_resp["result"]["isError"] == json!(true)
            && *http.calls.borrow() == 4,
        "MCP tools/call self-test failed",
    )
}

/// Offline self-test verifying MCP handshake, notifications, tool schemas and calls.
pub fn self_test_mcp() -> Result<(), String> {
    let store = self_test_store()?;
    let http = SelfTestHttp {
        posts: VecDeque::from([
            HttpResponse {
                status: 200,
                body: r#"{"rows":[{"keys":["https://duguid.com.au/","levy"],"clicks":3,"impressions":20}]}"#.into(),
            },
            HttpResponse {
                status: 200,
                body: r#"{"rows":[{"keys":["https://duguid.com.au/","levy"],"clicks":1,"impressions":10}]}"#.into(),
            },
            HttpResponse {
                status: 200,
                body: r#"{"inspectionResult":{"indexStatusResult":{"verdict":"PASS"}}}"#.into(),
            },
        ])
        .into(),
        gets: VecDeque::from([HttpResponse {
            status: 200,
            body: r#"{"sitemap":[{"path":"https://duguid.com.au/sitemap.xml"}]}"#.into(),
        }])
        .into(),
        calls: std::cell::RefCell::new(0),
    };
    check_tool_listing(&store, &http)?;
    let init_req = json!({"jsonrpc":"2.0","id":"init","method":"initialize","params":{"protocolVersion":"2025-03-26"}}).to_string();
    let init_resp = handle_line(&init_req, &store, &http).ok_or("missing initialize response")?;
    super::ensure(
        init_resp["result"]["serverInfo"]["name"] == json!(SERVER_NAME),
        "unexpected MCP serverInfo",
    )?;
    super::ensure(
        handle_line(
            r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#,
            &store,
            &http,
        )
        .is_none(),
        "notification produced a response",
    )?;
    let ping_resp = handle_line(r#"{"jsonrpc":"2.0","id":2,"method":"ping"}"#, &store, &http)
        .ok_or("missing ping response")?;
    super::ensure(ping_resp["result"] == json!({}), "unexpected ping result")?;
    check_mcp_calls(&store, &http)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn mcp_framing_and_error_codes_cover_invalid_lines_and_io() {
        let store = MemoryCredentialStore::new();
        let http = SelfTestHttp::default();
        let input = "\n   \n{bad\n[]\n{\"jsonrpc\":\"1.0\",\"id\":1,\"method\":\"ping\"}\n{\"jsonrpc\":\"2.0\",\"id\":true,\"method\":\"ping\"}\n{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"unknown\"}\n{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"initialize\",\"params\":{\"protocolVersion\":\"2020-01-01\"}}\n";
        let mut out = Vec::new();
        serve_with(&mut Cursor::new(input), &mut out, &store, &http).unwrap();
        let lines: Vec<Value> = String::from_utf8(out)
            .unwrap()
            .lines()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect();
        assert_eq!(lines.len(), 6);
        assert_eq!(lines[0]["error"]["code"], json!(-32700));
        assert_eq!(lines[1]["error"]["code"], json!(-32600));
        assert_eq!(lines[2]["error"]["code"], json!(-32600));
        assert_eq!(lines[3]["error"]["code"], json!(-32600));
        assert_eq!(lines[4]["error"]["code"], json!(-32601));
        assert_eq!(
            lines[5]["result"]["protocolVersion"],
            json!(DEFAULT_PROTOCOL_VERSION)
        );
    }

    #[test]
    fn mcp_param_and_tool_validation_rejects_malformed_and_extra_args() {
        let store = self_test_store().unwrap();
        let http = SelfTestHttp::default();
        for req in [
            r#"{"jsonrpc":"2.0","id":1,"method":"ping","params":123}"#,
            r#"{"jsonrpc":"2.0","id":2,"method":"tools/call"}"#,
            r#"{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{}}"#,
            r#"{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"ping","arguments":[]}}"#,
            r#"{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"bogus"}}"#,
        ] {
            let resp = handle_line(req, &store, &http).unwrap();
            assert_eq!(resp["error"]["code"], json!(-32602), "{req}");
        }
        for req in [
            r#"{"jsonrpc":"2.0","id":10,"method":"tools/call","params":{"name":"compare_search_performance","arguments":{"end_date":"2026-08-28","property":"sc-domain:other.invalid"}}}"#,
            r#"{"jsonrpc":"2.0","id":11,"method":"tools/call","params":{"name":"compare_search_performance","arguments":{}}}"#,
            r#"{"jsonrpc":"2.0","id":12,"method":"tools/call","params":{"name":"compare_search_performance","arguments":{"end_date":"2026-08-28","days":"bad"}}}"#,
            r#"{"jsonrpc":"2.0","id":13,"method":"tools/call","params":{"name":"compare_search_performance","arguments":{"end_date":"2026-08-28","days":1.5}}}"#,
            r#"{"jsonrpc":"2.0","id":14,"method":"tools/call","params":{"name":"compare_search_performance","arguments":{"end_date":"2026-08-28","days":18446744073709551615}}}"#,
            r#"{"jsonrpc":"2.0","id":15,"method":"tools/call","params":{"name":"compare_search_performance","arguments":{"end_date":"2026-08-28","dimensions":"page"}}}"#,
            r#"{"jsonrpc":"2.0","id":16,"method":"tools/call","params":{"name":"compare_search_performance","arguments":{"end_date":"2026-08-28","dimensions":[1]}}}"#,
            r#"{"jsonrpc":"2.0","id":17,"method":"tools/call","params":{"name":"inspect_url","arguments":{}}}"#,
            r#"{"jsonrpc":"2.0","id":18,"method":"tools/call","params":{"name":"inspect_url","arguments":{"url":"https://duguid.com.au/","extra":true}}}"#,
            r#"{"jsonrpc":"2.0","id":19,"method":"tools/call","params":{"name":"list_sitemaps","arguments":{"property":"sc-domain:other.invalid"}}}"#,
        ] {
            let resp = handle_line(req, &store, &http).unwrap();
            assert_eq!(resp["result"]["isError"], json!(true), "{req}");
        }
        assert_eq!(*http.calls.borrow(), 0);
    }

    #[test]
    fn mcp_io_errors_and_self_test_paths_are_handled() {
        struct FailRead;
        impl io::Read for FailRead {
            fn read(&mut self, _: &mut [u8]) -> io::Result<usize> {
                Err(io::Error::other("read boom"))
            }
        }
        struct FailWrite;
        impl io::Write for FailWrite {
            fn write(&mut self, _: &[u8]) -> io::Result<usize> {
                Err(io::Error::other("write boom"))
            }
            fn flush(&mut self) -> io::Result<()> {
                Ok(())
            }
        }
        let store = MemoryCredentialStore::new();
        let http = SelfTestHttp::default();
        let err = serve_with(
            &mut io::BufReader::new(FailRead),
            &mut Vec::new(),
            &store,
            &http,
        )
        .unwrap_err();
        assert!(err.contains("MCP stdin"));
        let werr = serve_with(
            &mut Cursor::new(r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#),
            &mut FailWrite,
            &store,
            &http,
        )
        .unwrap_err();
        assert!(werr.contains("MCP stdout"));
        assert!(FailWrite.flush().is_ok());
        assert!(http.post_form("https://example.invalid", &[]).is_err());
        assert!(format_tool_result(Ok(Json::Float(f64::NAN)))["isError"] == json!(true));
        self_test_mcp().unwrap();
    }
}
