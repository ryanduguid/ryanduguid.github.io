# Live edge transform rule for the income tax embed route

Status: live and verified (11 December 2026). Cloudflare Response Header Transform Rules are deployed, live headers pass verification and the third-party `<iframe>` embed snippet is published on `/tools/individual-tax/income-tax/`.

`/tools/individual-tax/income-tax/embed/` is served in the repository as an unindexed (`noindex, follow`) embed view of the income tax calculator, excluded from `sitemap.xml`, `llms.txt` and `llms-full*`. Because GitHub Pages does not let repositories configure custom security response headers, Cloudflare enforces the Transform Rules below so `/tools/individual-tax/income-tax/embed/` allows `https:` framing whilst every other route keeps `Content-Security-Policy: frame-ancestors 'none'`.

## 1. Update Cloudflare Response Header Transform Rules

In the Cloudflare dashboard for `duguid.com.au` (**Rules > Transform Rules > Modify Response Header**):

1. Scope the existing site-wide security-headers rule to exclude the embed path so Cloudflare never emits conflicting `frame-ancestors 'none'` directives:
   - Expression:
     `http.host eq "duguid.com.au" and http.request.uri.path ne "/tools/individual-tax/income-tax/embed/"`
   - Keep the existing 5 response headers (`Strict-Transport-Security`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `Content-Security-Policy: frame-ancestors 'none'`).
2. Add a dedicated response-header rule for the embed path only:
   - Expression:
     `http.host eq "duguid.com.au" and http.request.uri.path eq "/tools/individual-tax/income-tax/embed/"`
   - Set static headers:
     - `Strict-Transport-Security`: `max-age=31536000; includeSubDomains`
     - `X-Content-Type-Options`: `nosniff`
     - `Referrer-Policy`: `strict-origin-when-cross-origin`
     - `Permissions-Policy`: `camera=(), microphone=(), geolocation=()`
     - `Content-Security-Policy`: `frame-ancestors https:`

Do not widen `frame-ancestors` to `*`.

## 2. Verify live headers in PowerShell 7

After deploying the Cloudflare rules and merging the site build, run:

```powershell
curl.exe -sSI https://duguid.com.au/tools/individual-tax/income-tax/embed/
curl.exe -sSI https://duguid.com.au/tools/individual-tax/income-tax/
cargo run --locked --release --manifest-path scripts\Cargo.toml -- build_site
cargo run --locked --release --manifest-path scripts\Cargo.toml -- check_production --source-root _site --check-embed
```

Expected headers:

- `https://duguid.com.au/tools/individual-tax/income-tax/embed/` returns `content-security-policy: frame-ancestors https:` and all 4 remaining required headers unchanged.
- `https://duguid.com.au/tools/individual-tax/income-tax/` and every other route continue returning `content-security-policy: frame-ancestors 'none'`.

## 3. Verification record (11 December 2026)

Verified against live `duguid.com.au`:

- `https://duguid.com.au/tools/individual-tax/income-tax/embed/`: `HTTP/1.1 200 OK`, `Content-Security-Policy: frame-ancestors https:`, `Strict-Transport-Security: max-age=31536000; includeSubDomains`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`.
- `https://duguid.com.au/tools/individual-tax/income-tax/`: `HTTP/1.1 200 OK`, `Content-Security-Policy: frame-ancestors 'none'`, plus all 4 remaining required headers unchanged.
