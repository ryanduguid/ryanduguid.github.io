# Duguid Search Console reader

This local stdio MCP and CLI subcommand in `site-tools` reports bounded
evidence from the fixed Search Console property `sc-domain:duguid.com.au`. It
cannot add properties, submit sitemaps, request indexing or change Search
Console state.

It exposes 3 tools:

- `compare_search_performance` compares adjacent periods of up to 90 days and
  at most 1,000 top rows, using only `date`, `page`, `query`, `device` and
  `country` dimensions.
- `inspect_url` accepts HTTPS URLs only on `duguid.com.au` or
  `www.duguid.com.au`.
- `list_sitemaps` reads the property's current sitemap report.

Each period can return only top rows. A row absent from one returned set is
normalised to zero, so deltas are indicative rather than exhaustive. Position
is Google's average, where 1 is the top, so a negative change is a rise; it is
left out when a row has none, never shown as zero. Treat the results as
evidence for a decision, not as an instruction to change or publish the site.
MCP responses remain in the current conversation; CLI responses stay in the
operator's terminal. Never redirect, persist, commit or upload them. The one
exception is the owner's private weekly totals of clicks, impressions and
position by device and page group: they hold no query or page address and stay
out of every repository.

## Build and local registration

From the repository root, install `site-tools` from the locked Rust workspace:

```powershell
cargo install --locked --path scripts
codex mcp add duguid-search-console -- site-tools search_console
codex mcp get duguid-search-console
```

Running `site-tools search_console` with no subcommand starts the stdio
JSON-RPC 2.0 MCP server. Re-run `cargo install --locked --path scripts` after
pulling updates to `scripts/`.

## Authentication boundary

Registration and `self-test` do not authenticate or read Windows Credential
Manager. Authentication is an explicit CLI operator action (never an MCP tool)
and requests only `https://www.googleapis.com/auth/webmasters.readonly`:

```powershell
site-tools search_console auth --client-secrets C:\path\to\desktop-oauth-client.json
```

The command validates the supplied Google Desktop OAuth JSON without printing
or logging secrets, opens the browser for OAuth2 PKCE consent on `127.0.0.1`,
verifies the exact granted scope, and stores the credential directly in Windows
Credential Manager under service `duguid-search-console` and account
`sc-domain:duguid.com.au`. It writes no token file to disk. Do not run it until
the operator has supplied the Desktop OAuth client path and accepted the exact
read-only scope.

Remove the stored credential only through an explicit operator request:

```powershell
site-tools search_console logout
```

## Read-only CLI

The same validated handlers run directly from the CLI. These commands display
JSON only in the operator's terminal. Do not redirect, copy, persist, commit or
upload the responses:

```powershell
site-tools search_console compare_search_performance --end-date 2026-08-28 --days 28 --dimensions page query --row-limit 1000
site-tools search_console inspect_url https://duguid.com.au/tools/coal-lsl-levy/
site-tools search_console list_sitemaps
```

`scripts/Cargo.lock` pins all direct and transitive Rust dependencies.

## Network-free check

```powershell
cargo test --manifest-path scripts/Cargo.toml --locked --test search_console
site-tools search_console self-test
```
