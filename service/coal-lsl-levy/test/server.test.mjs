import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { clientKey, createApp, createThrottle } from '../src/server.mjs';
import { REQUEST_SCHEMA } from '../src/openapi.mjs';
import { loadRegister } from '../src/load-register.mjs';
import { validateRequest } from '../src/schema.mjs';
import { centsToString, MoneyError, parseMoney } from '../src/money.mjs';
import { MAX_WAGES_CENTS } from '../../../assets/levy.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = JSON.parse(readFileSync(join(here, '..', 'fixtures', 'cases.json'), 'utf8'));
const PERIOD = 'urn:sbrm:period:coal-lsl-levy:2026-06';
const CALC = 'urn:sbrm:calculator:coal-lsl:levy';

let app;
let base;
const logs = [];
before(async () => {
  app = createApp({ port: 0, rateLimitPerMinute: 1000, allowedOrigins: ['https://duguid.com.au'], log: (line) => logs.push(line) });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(() => app.server.close());

const post = (path, body, headers = {}) => fetch(`${base}${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

// Writes bytes as given, because fetch rewrites a target's dot segments and
// hides what the connection does. Settles when the server closes the socket,
// or after `waitMs` with closed: false.
const rawExchange = (port, text, waitMs = 2000) => new Promise((resolve) => {
  let received = '';
  const socket = connect(port, '127.0.0.1');
  const timer = setTimeout(() => { resolve({ received, closed: false }); socket.destroy(); }, waitMs);
  socket.on('data', (chunk) => { received += chunk; });
  socket.on('error', () => {});
  socket.on('close', () => { clearTimeout(timer); resolve({ received, closed: true }); });
  socket.write(text);
});
const statusOf = (received) => Number(received.split(' ')[1]);

test('discovery lists the calculator, its periods, limits and refusal classes', async () => {
  const response = await fetch(`${base}/v1/calculators`);
  assert.equal(response.status, 200);
  const [entry] = await response.json();
  assert.equal(entry.calc_uri, CALC);
  assert.deepEqual(entry.calc_uri_aliases, ['urn:sbrm:calc:coal-lsl-levy', 'urn:sbrm:calculator:coal-lsl-levy']);
  assert.equal(entry.supported_periods[0], 'urn:sbrm:period:coal-lsl-levy:2024-01');
  assert.equal(entry.supported_periods.at(-1), 'urn:sbrm:period:coal-lsl-levy:2026-10');
  assert.equal(entry.supported_periods.length, 34);
  assert.ok(entry.refusal_classes.includes('unsupported_period'));
  assert.equal(entry.limits.max_body_bytes, 16384);
});

test('discovery and evidence support revalidation without caching private calculations', async () => {
  for (const path of ['/openapi.json', '/v1/modules', '/v1/calculators', `/v1/rates/${PERIOD}`, `/v1/rates/${PERIOD}/levy-rate`]) {
    const response = await fetch(base + path);
    const tag = response.headers.get('etag');
    assert.equal(tag, `"${createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex')}"`);
    const unchanged = await fetch(base + path, { headers: { 'If-None-Match': tag } });
    assert.equal(unchanged.status, 304);
    assert.equal(await unchanged.text(), '');
  }
  const error = await post(`/v1/calculators/${CALC}/${PERIOD}`, {});
  assert.equal(error.headers.get('cache-control'), 'no-store');
  assert.equal(error.headers.get('etag'), null);
});

test('liveness answers on both documented paths', async () => {
  for (const path of ['/healthz', '/livez']) {
    const response = await fetch(`${base}${path}`);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).status, 'ok');
  }
});

test('modules, filtering and schema discovery describe a usable first call', async () => {
  const modules = await (await fetch(`${base}/v1/modules`)).json();
  assert.deepEqual(modules[0].calculators, [CALC]);
  const entries = await (await fetch(`${base}/v1/calculators?module=${modules[0].module}`)).json();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].module, modules[0].module);
  assert.equal(entries[0].selection.kind, 'fact');
  assert.deepEqual(await (await fetch(`${base}/v1/calculators?module=unknown`)).json(), []);
  const [schemaUrl, pointer] = entries[0].input_schema_ref.split('#');
  let schema = await (await fetch(new URL(schemaUrl, base))).json();
  for (const key of pointer.split('/').slice(1)) schema = schema[key];
  assert.deepEqual(schema.required, ['reporting_month', 'branch', 'employee', 'pay']);
  const route = entries[0].invocation.path.replace('{period_uri}', PERIOD);
  assert.equal((await post(route, fixtures.cases[0].request)).status, 200);
});

test('an app owns its OpenAPI document, so changing one leaves the next untouched', () => {
  const first = createApp({ port: 0, log: () => {} });
  first.openapi.components.schemas.CoalLslLevyResult.required.push('changed');
  const second = createApp({ port: 0, log: () => {} });
  assert.ok(!second.openapi.components.schemas.CoalLslLevyResult.required.includes('changed'));
});

test('openapi.json is served and every request property it declares is one the validator reads', async () => {
  const response = await fetch(`${base}/openapi.json`);
  assert.equal(response.status, 200);
  const doc = await response.json();
  assert.equal(doc.openapi, '3.1.0');
  assert.ok(doc.paths[`/v1/calculators/${CALC}/{period_uri}`]);
  for (const alias of app.config.calculatorUrnAliases) {
    const { responses } = doc.paths[`/v1/calculators/${alias}/{period_uri}`].post;
    assert.equal(responses[429].headers['Retry-After'].schema.minimum, 1);
    assert.equal(responses[500].headers['X-Request-Id'].schema.format, 'uuid');
  }
  // Parity: build a request from the schema's declared properties per branch
  // and confirm the validator accepts it, then confirm an extra property is refused.
  const money = '1.00';
  const samples = {
    base_rate: { base_rate_of_pay: money, salary_sacrificed: money, overtime_and_penalty_rates: money, allowances: money, allowances_exclude_expense_reimbursements: true, bonuses: [] },
    annual_salary: { annual_salary_paid: money, salary_sacrificed: money, bonuses: [] },
    casual: { instrument_specifies_loading: true, loading_quantifiable: true, base_rate_of_pay: money, casual_loading: money, ordinary_rate_of_pay: money, salary_sacrificed: money, bonuses: [] },
  };
  for (const variant of REQUEST_SCHEMA.properties.pay.oneOf) {
    const declared = Object.keys(variant.properties).sort();
    assert.deepEqual(declared, [...variant.required].sort(), `${variant.title}: every property is required`);
    assert.deepEqual(declared, Object.keys(samples[variant.title]).sort(), `${variant.title}: sample covers the schema`);
    const validated = validateRequest({ reporting_month: '2026-06', branch: variant.title, employee: { eligible_employee: true }, pay: samples[variant.title] });
    assert.equal(validated.branch, variant.title);
    assert.throws(() => validateRequest({ reporting_month: '2026-06', branch: variant.title, employee: { eligible_employee: true }, pay: { ...samples[variant.title], extra: '1.00' } }), /unknown_field|not a field/);
  }
});

test('September and October 2026 are served and November is refused, by GET and POST', async () => {
  for (const [month, status] of [['2026-09', 200], ['2026-10', 200], ['2026-11', 404]]) {
    const period = `urn:sbrm:period:coal-lsl-levy:${month}`;
    assert.equal((await fetch(`${base}/v1/rates/${period}`)).status, status, `GET ${month}`);
    const response = await post(`/v1/calculators/${CALC}/${period}`, {
      reporting_month: month, branch: 'annual_salary', employee: { eligible_employee: true },
      pay: { annual_salary_paid: '10000.00', salary_sacrificed: '0.00', bonuses: [] },
    });
    assert.equal(response.status, status, `POST ${month}`);
  }
});

test('the served months follow the register row, not a fixed list', async () => {
  const series = JSON.parse(readFileSync(join(here, '..', '..', '..', 'rates', 'register', 'series', 'coal-lsl-levy.json'), 'utf8'));
  const directory = mkdtempSync(join(tmpdir(), 'coal-lsl-boundary-'));
  const statusesWith = async (verifiedAt) => {
    series.rows.at(-1).verified_at = verifiedAt;
    const rateSeriesPath = join(directory, `${verifiedAt}.json`);
    writeFileSync(rateSeriesPath, JSON.stringify(series));
    const moved = createApp({ port: 0, rateLimitPerMinute: 1000, log: () => {}, register: loadRegister({ rateSeriesPath }) });
    await new Promise((resolve) => moved.server.listen(0, '127.0.0.1', resolve));
    try {
      const root = `http://127.0.0.1:${moved.server.address().port}`;
      const statuses = [];
      for (const month of ['2026-09', '2026-10', '2026-11']) {
        const period = `urn:sbrm:period:coal-lsl-levy:${month}`;
        const listing = await fetch(`${root}/v1/rates/${period}`);
        const result = await fetch(`${root}/v1/calculators/${CALC}/${period}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            reporting_month: month, branch: 'annual_salary', employee: { eligible_employee: true },
            pay: { annual_salary_paid: '10000.00', salary_sacrificed: '0.00', bonuses: [] },
          }),
        });
        assert.equal(result.status, listing.status, `GET and POST agree on ${month}`);
        statuses.push(result.status);
      }
      return statuses;
    } finally {
      moved.server.close();
    }
  };
  assert.deepEqual(await statusesWith('2026-10-30'), [200, 404, 404], 'a check before month end drops October');
  assert.deepEqual(await statusesWith('2026-11-30'), [200, 200, 200], 'a check at month end admits November');
});

test('rate listing hashes equal the SHA-256 of the exact bytes the rate routes serve', async () => {
  const listing = await (await fetch(`${base}/v1/rates/${PERIOD}`)).json();
  assert.equal(listing.entries.length, 2);
  for (const entry of listing.entries) {
    const body = Buffer.from(await (await fetch(`${base}/v1/rates/${PERIOD}/${entry.rate_id}`)).arrayBuffer());
    assert.equal(createHash('sha256').update(body).digest('hex'), entry.content_hash, entry.rate_id);
  }
  const series = readFileSync(join(here, '..', '..', '..', 'rates', 'register', 'series', 'coal-lsl-levy.json'));
  assert.equal(createHash('sha256').update(series).digest('hex'), listing.entries[0].content_hash, 'served bytes are the committed series file');
  assert.equal((await fetch(`${base}/v1/rates/urn:sbrm:period:coal-lsl-levy:2023-12`)).status, 404);
  assert.equal((await fetch(`${base}/v1/rates/${PERIOD}/no-such-rate`)).status, 404);
});

test('fixtures reproduce over HTTP, including the routing-only cases', async () => {
  for (const fixture of fixtures.cases) {
    const period = fixture.period_urn ?? `${fixtures.period_urn_prefix}${fixture.request.reporting_month}`;
    const response = await post(`/v1/calculators/${CALC}/${period}`, fixture.request);
    assert.equal(response.status, fixture.expected_status, fixture.id);
    const body = await response.json();
    if (fixture.expected_status === 200) {
      assert.equal(body.levy, fixture.expected.levy, fixture.id);
      assert.equal(body.manifest.rate_table_uris[0].sha256, app.register.rateSha256);
    } else if (fixture.expected_status === 400) {
      assert.equal(body.refusal_class, fixture.expected.refusal_class, fixture.id);
    } else if (fixture.expected_status === 404) {
      assert.equal(body.error, 'not_found');
      assert.ok(body.accepted.period_urn_pattern);
    } else {
      assert.equal(body.error, 'validation_error', fixture.id);
      assert.equal(body.code, fixture.expected.code, fixture.id);
      assert.equal(body.field, fixture.expected.field, fixture.id);
    }
    assert.match(response.headers.get('x-request-id'), /^[0-9a-f-]{36}$/);
  }
});

test('the live-style long calculator URN is accepted as an alias', async () => {
  const response = await post(`/v1/calculators/urn:sbrm:calculator:coal-lsl-levy/${PERIOD}`, fixtures.cases[0].request);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).calculator, CALC, 'the manifest names the canonical URN');
});

test('unknown calculator URN, wrong method and bad media type are named', async () => {
  const unknown = await post(`/v1/calculators/urn:sbrm:calc:other/${PERIOD}`, {});
  assert.equal(unknown.status, 404);
  assert.ok((await unknown.json()).accepted.calculators.includes(CALC));
  const get = await fetch(`${base}/v1/calculators/${CALC}/${PERIOD}`);
  assert.equal(get.status, 405);
  assert.equal(get.headers.get('allow'), 'POST, OPTIONS');
  const text = await fetch(`${base}/v1/calculators/${CALC}/${PERIOD}`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' });
  assert.equal(text.status, 415);
  const bad = await post(`/v1/calculators/${CALC}/${PERIOD}`, '{not json');
  assert.equal(bad.status, 422);
  assert.equal((await bad.json()).code, 'invalid_json');
  assert.equal((await fetch(`${base}/nope`)).status, 404);
  const readOnly = await fetch(`${base}/healthz`, { method: 'DELETE' });
  assert.equal(readOnly.status, 405);
  assert.equal(readOnly.headers.get('allow'), 'GET, HEAD, OPTIONS');
  const invocation = await fetch(`${base}/v1/calculators/${CALC}/${PERIOD}`, { method: 'PUT' });
  assert.equal(invocation.status, 405);
  assert.equal(invocation.headers.get('allow'), 'POST, OPTIONS');
});

test('bodies above the limit are refused before parsing, with and without Content-Length', async () => {
  const padding = 'x'.repeat(20000);
  const declared = await post(`/v1/calculators/${CALC}/${PERIOD}`, { pad: padding });
  assert.equal(declared.status, 413);
  assert.equal((await declared.json()).max_body_bytes, 16384);
  const chunked = await fetch(`${base}/v1/calculators/${CALC}/${PERIOD}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode(`{"pad":"${padding}"}`)); controller.close(); } }),
    duplex: 'half',
  });
  assert.equal(chunked.status, 413);
});

test('CORS headers appear only for an allowed origin, and CORS is not authentication', async () => {
  const allowed = await fetch(`${base}/v1/calculators`, { headers: { origin: 'https://duguid.com.au' } });
  assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://duguid.com.au');
  assert.equal(allowed.headers.get('vary'), 'Origin');
  const other = await fetch(`${base}/v1/calculators`, { headers: { origin: 'https://example.com' } });
  assert.equal(other.headers.get('access-control-allow-origin'), null);
  assert.equal(other.status, 200, 'a disallowed origin still gets an answer; CORS only governs the browser');
  const preflight = await fetch(`${base}/v1/calculators/${CALC}/${PERIOD}`, { method: 'OPTIONS', headers: { origin: 'https://duguid.com.au' } });
  assert.equal(preflight.status, 204);
  const noOrigin = await fetch(`${base}/v1/calculators`, { method: 'OPTIONS' });
  assert.equal(noOrigin.status, 404);
});

test('temporary and compressed IPv6 addresses share only their /64 bucket', () => {
  const key = (remoteAddress) => clientKey({ headers: {}, socket: { remoteAddress } });
  assert.equal(key('2001:db8::1'), key('2001:0db8:0:0:1:2:3:4'));
  assert.notEqual(key('2001:db8::1'), key('2001:db8:0:1::1'));
  assert.equal(key('::ffff:192.0.2.1'), '192.0.2.1');
  assert.equal(key('::ffff:c000:201'), '192.0.2.1');
  assert.equal(key('::1'), '0:0:0:0::/64');
  assert.equal(key('2001:db8::'), key('2001:db8::1'));
  assert.equal(key('not:an:address'), 'unknown');
  assert.equal(key('1:::1'), 'unknown');
});

test('a full throttle refuses new clients until rollover without evicting existing budgets', () => {
  let now = 0;
  const throttle = createThrottle(2, () => now, 1);
  assert.ok(throttle.take('a').allowed);
  assert.deepEqual(throttle.take('b'), { allowed: false, retryAfterSeconds: 60 });
  assert.ok(throttle.take('a').allowed);
  assert.equal(throttle.take('a').allowed, false);
  now = 60000;
  assert.ok(throttle.take('b').allowed);
});

test('throttling returns 429 with Retry-After and is keyed per client', () => {
  let now = 1_000_000;
  const throttle = createThrottle(2, () => now);
  assert.equal(throttle.take('a').allowed, true);
  assert.equal(throttle.take('a').allowed, true);
  const third = throttle.take('a');
  assert.equal(third.allowed, false);
  assert.ok(third.retryAfterSeconds >= 1 && third.retryAfterSeconds <= 60);
  assert.equal(throttle.take('b').allowed, true, 'another client is not throttled by the first');
  now += 60000;
  assert.equal(throttle.take('a').allowed, true, 'a new window resets the count');
});

test('a throttled server answers 429 over HTTP', async () => {
  const strict = createApp({ port: 0, rateLimitPerMinute: 1, log: () => {} });
  await new Promise((resolve) => strict.server.listen(0, '127.0.0.1', resolve));
  try {
    const url = `http://127.0.0.1:${strict.server.address().port}/healthz`;
    assert.equal((await fetch(url)).status, 200);
    const second = await fetch(url);
    assert.equal(second.status, 429);
    assert.match(second.headers.get('retry-after'), /^[0-9]+$/);
  } finally {
    strict.server.close();
  }
});

test('X-Forwarded-For is ignored unless the proxy is trusted', async () => {
  const strict = createApp({ port: 0, rateLimitPerMinute: 1, log: () => {} });
  await new Promise((resolve) => strict.server.listen(0, '127.0.0.1', resolve));
  try {
    const url = `http://127.0.0.1:${strict.server.address().port}/healthz`;
    assert.equal((await fetch(url, { headers: { 'x-forwarded-for': '203.0.113.1' } })).status, 200);
    assert.equal((await fetch(url, { headers: { 'x-forwarded-for': '203.0.113.2' } })).status, 429, 'a spoofed header does not buy a fresh bucket');
  } finally {
    strict.server.close();
  }
});

const LOG_FIELDS = ['method', 'ms', 'path', 'request_id', 'status'];

test('logs carry only the permitted fields, never bodies, amounts, queries or client addresses', async () => {
  const before = logs.length;
  const response = await post(`/v1/calculators/${CALC}/${PERIOD}?probe=query-sentinel`, {
    reporting_month: '2026-06', branch: 'annual_salary', employee: { eligible_employee: true },
    pay: { annual_salary_paid: '7654321.09', salary_sacrificed: '0.00', bonuses: [] },
  }, { 'x-forwarded-for': '203.0.113.77', 'user-agent': 'agent-sentinel' });
  assert.equal(response.status, 200);
  await response.text();
  const added = logs.slice(before);
  assert.equal(added.length, 1, 'the request logged exactly one line');
  const entry = JSON.parse(added[0]);
  assert.deepEqual(Object.keys(entry).sort(), LOG_FIELDS);
  assert.equal(entry.method, 'POST');
  assert.equal(entry.status, 200);
  assert.equal(entry.path, `/v1/calculators/${CALC}/${PERIOD}`);
  assert.equal(entry.request_id, response.headers.get('x-request-id'));
  for (const line of logs) assert.deepEqual(Object.keys(JSON.parse(line)).sort(), LOG_FIELDS);
  const joined = logs.join('\n');
  for (const secret of ['7654321.09', '6000.00', '127.0.0.1', '203.0.113.77', 'annual_salary_paid', 'base_rate_of_pay', 'query-sentinel', 'agent-sentinel']) {
    assert.ok(!joined.includes(secret), secret);
  }
});


// -- regressions from the 18 September 2026 review ------------------------

test('a forwarded chain cannot buy a fresh bucket or spend another client\'s', () => {
  const socket = { remoteAddress: '10.0.0.1' };
  const withChain = (value) => ({ headers: { 'x-forwarded-for': value }, socket });
  const trusted = { trustProxy: true, trustedProxyDepth: 0 };

  // The leftmost entry is whatever the caller wrote. The rightmost is what the
  // proxy we trust appended, which is the one that identifies the caller.
  assert.equal(clientKey(withChain('1.2.3.4, 203.0.113.7'), trusted), '203.0.113.7');
  assert.equal(clientKey(withChain('9.9.9.9, 203.0.113.7'), trusted), '203.0.113.7',
    'a different spoofed prefix is still the same client');
  assert.equal(clientKey(withChain('203.0.113.9, 10.1.1.1'), trusted), '10.1.1.1',
    'naming a victim on the left does not spend the victim\'s budget');

  // Two proxies deep, the caller is two from the right.
  assert.equal(clientKey(withChain('1.2.3.4, 203.0.113.7, 10.1.1.1'),
    { trustProxy: true, trustedProxyDepth: 1 }), '203.0.113.7');
  // A chain shorter than the configured depth falls back to the socket.
  assert.equal(clientKey(withChain('1.2.3.4'), { trustProxy: true, trustedProxyDepth: 2 }), '10.0.0.1');
  // Untrusted, the header is ignored entirely.
  assert.equal(clientKey(withChain('1.2.3.4, 5.6.7.8'), { trustProxy: false }), '10.0.0.1');
});

test('a preflight spends throttle budget like any other request', async () => {
  const strict = createApp({ port: 0, rateLimitPerMinute: 2, allowedOrigins: ['https://duguid.com.au'], log: () => {} });
  await new Promise((resolve) => strict.server.listen(0, '127.0.0.1', resolve));
  try {
    const url = `http://127.0.0.1:${strict.server.address().port}/healthz`;
    await fetch(url, { method: 'OPTIONS', headers: { origin: 'https://duguid.com.au' } });
    await fetch(url, { method: 'OPTIONS', headers: { origin: 'https://duguid.com.au' } });
    assert.equal((await fetch(url)).status, 429, 'the preflights consumed the budget');
  } finally {
    strict.server.close();
  }
});

test('the throttle map does not grow across windows', () => {
  let now = 1_000_000;
  const throttle = createThrottle(5, () => now);
  for (let i = 0; i < 20000; i += 1) throttle.take(`key-${i}`);
  assert.equal(throttle.size, 20000);
  // A key from the previous window starts fresh rather than accumulating.
  now += 60000;
  for (let i = 0; i < 5; i += 1) assert.equal(throttle.take('key-0').allowed, true);
  assert.equal(throttle.size, 1, 'the expired keys are gone');
  assert.equal(throttle.take('key-0').allowed, false);
});

test('a fault logs the permitted fields and none of its message', async () => {
  const seen = [];
  const secret = '7654321.09 from a caller';
  let takes = 0;
  const faulty = createApp({
    port: 0, log: (line) => seen.push(line), throttle: { take() { takes += 1; throw new Error(secret); } },
  });
  await new Promise((resolve) => faulty.server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${faulty.server.address().port}/healthz`);
    assert.equal(response.status, 500);
    assert.equal(takes, 1, 'the fault fired once');
    const body = await response.text();
    assert.ok(!body.includes(secret), 'the response does not echo it');
    assert.equal(seen.length, 1);
    assert.deepEqual(Object.keys(JSON.parse(seen[0])).sort(), LOG_FIELDS);
    assert.equal(JSON.parse(seen[0]).status, 500);
    assert.equal(JSON.parse(seen[0]).request_id, JSON.parse(body).request_id);
    assert.ok(!seen[0].includes(secret), 'the log does not carry it');
  } finally {
    faulty.server.close();
  }
});

test('a log sink that throws costs the log line, not the answer or the service', async () => {
  let attempts = 0;
  const faulty = createApp({ port: 0, log: () => { attempts += 1; throw new Error('sink down'); } });
  await new Promise((resolve) => faulty.server.listen(0, '127.0.0.1', resolve));
  try {
    const health = `http://127.0.0.1:${faulty.server.address().port}/healthz`;
    assert.equal((await fetch(health)).status, 200);
    assert.equal((await fetch(health)).status, 200, 'the service survived the first failure');
    assert.equal(attempts, 2);
  } finally {
    faulty.server.close();
  }
});

test('a failure over a started response closes that connection and leaves the service up', async () => {
  const seen = [];
  const faulty = createApp({ port: 0, log: (line) => seen.push(line) });
  faulty.server.prependOnceListener('request', (_, response) => {
    response.end = () => { throw new Error('failed after writeHead'); };
  });
  await new Promise((resolve) => faulty.server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = faulty.server.address();
    const { closed } = await rawExchange(port, `GET /v1/rates/${PERIOD}/levy-rate HTTP/1.1\r\nHost: x\r\n\r\n`);
    assert.equal(closed, true, 'the caller is not left waiting');
    assert.equal(seen.length, 0, 'the fault went past the log line');
    assert.equal((await fetch(`http://127.0.0.1:${port}/healthz`)).status, 200);
  } finally {
    faulty.server.close();
  }
});

test('the logged path is the route that ran, not the raw target', async () => {
  const seen = [];
  const app2 = createApp({ port: 0, rateLimitPerMinute: 1000, log: (line) => seen.push(JSON.parse(line)) });
  await new Promise((resolve) => app2.server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = app2.server.address();
    const get = (target) => rawExchange(port, `GET ${target} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`);
    // Dot segments resolve before routing, so this runs the liveness handler.
    const traversed = await get('/v1/rates/urn:sbrm:period:coal-lsl-levy:2026-06/../../../healthz');
    assert.equal(statusOf(traversed.received), 200);
    assert.ok(traversed.received.includes('"status":"ok"'), 'the liveness handler answered');
    assert.equal(seen.at(-1).path, '/healthz', 'the log names the handler that ran');
    // A percent-encoded segment routes decoded, and the log says so too.
    const encoded = await get('/v1/%72ates/urn:sbrm:period:coal-lsl-levy:2026-06');
    assert.equal(statusOf(encoded.received), 200);
    assert.equal(seen.at(-1).path, '/v1/rates/urn:sbrm:period:coal-lsl-levy:2026-06', 'the log is not the caller\'s spelling');
  } finally {
    app2.server.close();
  }
});

test('an oversized chunked body gets the documented 413, not a dropped connection', async () => {
  const padding = 'x'.repeat(40000);
  const response = await fetch(`${base}/v1/calculators/${CALC}/${PERIOD}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: new ReadableStream({
      start(controller) { controller.enqueue(new TextEncoder().encode(`{"pad":"${padding}"}`)); controller.close(); },
    }),
    duplex: 'half',
  });
  assert.equal(response.status, 413);
  assert.equal((await response.json()).max_body_bytes, 16384);
});

test('a chunked body within the limit is answered as usual', async () => {
  const response = await fetch(`${base}/v1/calculators/${CALC}/${PERIOD}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: new ReadableStream({
      start(controller) { controller.enqueue(new TextEncoder().encode(JSON.stringify(fixtures.cases[0].request))); controller.close(); },
    }),
    duplex: 'half',
  });
  assert.equal(response.status, 200);
});

test('a 413 closes the connection instead of holding the unread upload', async () => {
  const { port } = app.server.address();
  const target = `/v1/calculators/${CALC}/${PERIOD}`;
  const head = `POST ${target} HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\n`;
  // Both clients stop part way and keep the socket open.
  const declared = await rawExchange(port, `${head}Content-Length: 40000\r\n\r\n{"pad":"`);
  const chunk = 'x'.repeat(20000);
  const chunked = await rawExchange(port, `${head}Transfer-Encoding: chunked\r\n\r\n${chunk.length.toString(16)}\r\n${chunk}\r\n`);
  for (const [name, exchange] of Object.entries({ declared, chunked })) {
    assert.equal(statusOf(exchange.received), 413, name);
    assert.match(exchange.received, /\r\nConnection: close\r\n/i, name);
    assert.equal(exchange.closed, true, `${name}: the server closed the socket`);
  }
});

test('discovery publishes the real money ceiling, not a rounded one', async () => {
  const [entry] = await (await fetch(`${base}/v1/calculators`)).json();
  assert.equal(entry.limits.max_amount, '833999930994.53');
  assert.ok(entry.limits.money.includes('833999930994.53'));
  // The published figure is the one the boundary actually enforces.
  const over = await post(`/v1/calculators/${CALC}/${PERIOD}`, {
    reporting_month: '2026-06', branch: 'annual_salary', employee: { eligible_employee: true },
    pay: { annual_salary_paid: '833999930994.54', salary_sacrificed: '0.00', bonuses: [] },
  });
  assert.equal(over.status, 422);
  const at = await post(`/v1/calculators/${CALC}/${PERIOD}`, {
    reporting_month: '2026-06', branch: 'annual_salary', employee: { eligible_employee: true },
    pay: { annual_salary_paid: entry.limits.max_amount, salary_sacrificed: '0.00', bonuses: [] },
  });
  assert.equal(at.status, 200);
});

test('the published money pattern admits exactly what the validator accepts at the ceiling', async () => {
  // The schema once allowed a thirteenth dollar digit, so a request that
  // matched the published pattern was refused with amount_out_of_range. A
  // schema is a promise about what will be accepted, and it has to be kept.
  const doc = await (await fetch(`${base}/openapi.json`)).json();
  const money = doc.components.schemas.CoalLslLevyInput.properties.pay.oneOf[1].properties.annual_salary_paid;
  const pattern = new RegExp(money.pattern);
  const ceiling = centsToString(MAX_WAGES_CENTS);
  assert.equal(ceiling, '833999930994.53');
  assert.ok(money.description.includes(ceiling), 'the description states the ceiling');
  assert.ok(pattern.test(ceiling), 'the ceiling itself matches');
  assert.equal(pattern.test('833999930994.54'), false, 'one cent above does not');
  assert.equal(pattern.test('999999999999.99'), false, 'twelve digits above the ceiling do not');
  assert.equal(pattern.test('1000000000000.00'), false, 'a thirteenth digit does not');
  // The promise: whatever matches the published pattern, the validator
  // accepts, and whatever the validator refuses for size, the pattern
  // refuses. Checked around the boundary and across random amounts.
  const accepts = (text) => {
    try {
      parseMoney(text, 'f');
      return true;
    } catch (error) {
      if (error instanceof MoneyError && /largest amount/.test(error.message)) return false;
      throw error;
    }
  };
  const samples = ['0', '0.00', '0.5', '1', '9.99', '99999999999.99', '100000000000', '833999930993.99',
    '833999930994', '833999930994.0', '833999930994.5', '833999930994.50', '833999930994.53',
    '833999930994.54', '833999930994.6', '833999930995', '834000000000', '899999999999.99',
    '999999999999.99'];
  for (const text of samples) {
    assert.equal(pattern.test(text), accepts(text), `pattern and validator agree on ${text}`);
  }
  let seed = 20260918;
  const next = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed; };
  for (let i = 0; i < 20000; i += 1) {
    const digits = 1 + (next() % 12);
    let dollars = String(1 + (next() % 9));
    while (dollars.length < digits) dollars += String(next() % 10);
    const text = next() % 2 ? `${dollars}.${String(next() % 100).padStart(2, '0')}` : dollars;
    assert.equal(pattern.test(text), accepts(text), `pattern and validator agree on ${text}`);
  }
});
