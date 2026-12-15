// HTTP surface: node:http only, no dependencies.
//
// Routes follow the LodgeiT Labs publishing standard as read on 18
// September 2026 (discovery, OpenAPI, liveness, rate tables, invocation).
// Everything the calculation needs is loaded once at start-up; a request
// never touches the file system, the clock (beyond logging) or the network.

import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { MAX_WAGES_CENTS } from '../../../assets/levy.mjs';
import { calculate, REFUSAL_CLASSES, Refusal } from './calculate.mjs';
import { centsToString } from './money.mjs';
import { buildOpenApi } from './openapi.mjs';
import { loadRegister } from './load-register.mjs';
import { ValidationError, validateRequest } from './schema.mjs';

export const DEFAULTS = Object.freeze({
  host: '127.0.0.1',
  port: 8787,
  version: '0.4.0',
  calculatorUrn: 'urn:sbrm:calculator:coal-lsl:levy',
  calculatorUrnAliases: ['urn:sbrm:calc:coal-lsl-levy', 'urn:sbrm:calculator:coal-lsl-levy'],
  moduleUrn: 'urn:sbrm:module:coal-lsl',
  periodUrnPrefix: 'urn:sbrm:period:coal-lsl-levy:',
  rateUrnPrefix: 'urn:sbrm:rate:coal-lsl-levy:',
  methodUrnPrefix: 'urn:sbrm:method:coal-lsl-levy:',
  requestSchemaId: 'coal-lsl-levy-request/1',
  maxBodyBytes: 16 * 1024,
  rateLimitPerMinute: 60,
  allowedOrigins: [],
  trustProxy: false,
  trustedProxyDepth: 0,
  codeRevision: null,
  publicBaseUrl: null,
  rateLimitScope: 'per IPv4 address or IPv6 /64, per process, fixed minute window',
  log: (line) => process.stderr.write(`${line}\n`),
});

const JSON_TYPE = 'application/json; charset=utf-8';

function send(response, status, body, headers = {}, request) {
  const bytes = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : `${JSON.stringify(body)}\n`, 'utf8');
  if (request) {
    const tag = `"${createHash('sha256').update(bytes).digest('hex')}"`;
    headers = { ...headers, ETag: tag, Vary: 'Origin', 'Cache-Control': 'private, no-cache' };
    if (request.headers['if-none-match'] === tag) {
      response.writeHead(304, headers);
      response.end();
      return 304;
    }
  }
  response.writeHead(status, {
    'Content-Type': JSON_TYPE,
    'Content-Length': bytes.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...headers,
  });
  response.end(bytes);
  return status;
}

// ponytail: this process-local throttle covers a single Node instance. Use
// the platform rate-limit binding for a fleet, as the Worker entry point does.
// Fixed-window per-client throttle. One Map in process memory, enough for one
// instance behind an instance cap; a fleet needs a shared store, which is the
// documented upgrade path in deploy/README.md.
//
// The whole map is replaced when the window turns, rather than swept per
// insert. The old sweep only deleted entries from a previous window, so while
// one window was open it freed nothing and rescanned everything on every
// insert past its size threshold: a caller producing many distinct keys made
// each of its own later requests O(n).
export function createThrottle(limitPerMinute, now = Date.now, maxClients = 65536) {
  let windows = new Map();
  let openWindow = null;
  return {
    take(key) {
      const current = now();
      const windowStart = current - (current % 60000);
      if (windowStart !== openWindow) {
        windows = new Map();
        openWindow = windowStart;
      }
      const count = windows.get(key) ?? 0;
      if (count >= limitPerMinute || (count === 0 && windows.size >= maxClients)) {
        return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((windowStart + 60000 - current) / 1000)) };
      }
      windows.set(key, count + 1);
      return { allowed: true };
    },
    get size() {
      return windows.size;
    },
  };
}

// Canonicalise equivalent IPv6 spellings and count temporary addresses in the
// same /64 together. Keep distinct IPv4 clients on dual-stack Node sockets.
export function throttleKey(address) {
  if (!address.includes(':')) return address;
  if (!/^[a-f\d:.]+$/i.test(address)) return 'unknown';
  let host;
  try { host = new URL('https://[' + address + ']').hostname.slice(1, -1); }
  catch { return 'unknown'; }
  if (/^::ffff:[\da-f]+:[\da-f]+$/.test(host)) {
    return host.split(':').slice(-2).flatMap((word) => {
      const value = Number.parseInt(word, 16);
      return [value >> 8, value & 255];
    }).join('.');
  }
  const [start, end] = host.split('::');
  const left = start ? start.split(':') : [];
  const right = end ? end.split(':') : [];
  return [...left, ...Array(8 - left.length - right.length).fill('0'), ...right].slice(0, 4).join(':') + '::/64';
}

// X-Forwarded-For grows left to right: a client may send its own, and each
// proxy appends the address it saw. So the rightmost entries are the ones a
// client cannot forge, and the caller's real address is `trustedProxyDepth`
// places from the right. Reading element [0], as this did, reads whatever the
// client wrote: an unlimited bypass, and a way to spend another client's
// budget by naming it.
export function clientKey(request, { trustProxy = false, trustedProxyDepth = 0 } = {}) {
  if (trustProxy) {
    const forwarded = request.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
      const chain = forwarded.split(',').map((part) => part.trim()).filter(Boolean);
      const index = chain.length - 1 - trustedProxyDepth;
      if (index >= 0) return throttleKey(chain[index]);
      // The chain is shorter than the configured depth, so the entry that
      // should be there is missing. Fall through to the socket address rather
      // than trust the leftmost value.
    }
  }
  return throttleKey(request.socket.remoteAddress ?? 'unknown');
}

// Stop reading once the ceiling is passed, but leave the socket alone: the
// caller still has to write the 413 the contract promises. Destroying the
// request here closed the connection with no response at all, so a chunked
// oversized body got silence instead of the documented status.
function readBody(request, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;
    request.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > maxBytes) {
        done = true;
        request.pause();
        reject(Object.assign(new Error('body too large'), { code: 'body_too_large' }));
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => { if (!done) resolve(Buffer.concat(chunks)); });
    request.on('error', (issue) => { if (!done) reject(issue); });
  });
}

// JSON.parse has already verified the grammar. Inspect key tokens before
// accepting its last-value-wins result, including escaped spellings of keys.
function duplicateKeys(text) {
  const objects = [];
  for (const [token, key] of text.matchAll(/[{}]|"(?:[^"\\]|\\.)*"\s*(:)?/g)) {
    if (token === '{') objects.push(new Set());
    else if (token === '}') objects.pop();
    else if (key) {
      const name = JSON.parse(token.slice(0, -1));
      const seen = objects.at(-1);
      if (seen.has(name)) return true;
      seen.add(name);
    }
  }
  return false;
}

// Resolve a request target to the path the routing uses: dot segments
// resolved by `URL`, then each segment percent-decoded. Both the router and
// the log read this, so the record cannot describe a different route from the
// one that ran.
export function resolvePath(requestUrl) {
  if (requestUrl !== undefined && !/^\/(?![\\/])/.test(requestUrl)) return null;
  const url = new URL(requestUrl ?? '/', 'http://localhost');
  const segments = url.pathname.split('/').slice(1).map((segment) => {
    try { return decodeURIComponent(segment); } catch { return segment; }
  });
  return { pathname: `/${segments.join('/')}`, segments };
}

function calculatorListing(config, register, periodUrns) {
  return [{
    calc_uri: config.calculatorUrn,
    calc_uri_aliases: config.calculatorUrnAliases,
    module: config.moduleUrn,
    label: 'Coal LSL payroll levy on eligible wages (s 3B)',
    description: 'Calculate eligible wages and levy for one eligible employee and one supported reporting month. The caller establishes eligibility and pay classification. Does not determine coverage, prepare a return or lodge it.',
    selection: { kind: 'fact' },
    method: 'eligible_wages_times_prescribed_percentage',
    supported_periods: [...periodUrns],
    input_schema_ref: '/openapi.json#/components/schemas/CoalLslLevyInput',
    invocation: { method: 'POST', path: `/v1/calculators/${config.calculatorUrn}/{period_uri}` },
    jurisdiction: 'AU',
    limits: {
      max_body_bytes: config.maxBodyBytes,
      requests_per_minute_per_client: config.rateLimitPerMinute,
      rate_limit_scope: config.rateLimitScope,
      money: `decimal strings, at most 2 decimal places, whole-cent amounts up to ${centsToString(MAX_WAGES_CENTS)} each`,
      max_amount: centsToString(MAX_WAGES_CENTS),
    },
    refusal_classes: Object.keys(REFUSAL_CLASSES),
    status: 'available',
    attestation: 'unattested',
    // Verified rate rows this build will not serve, because the engine
    // applies a different percentage from the one they record. Published
    // rather than hidden: a caller comparing the register against the served
    // months should be able to see why a month is absent.
    unimplemented_rate_rows: register.unimplementedRows,
  }];
}

function rateListing(config, register, periodUrn) {
  const month = periodUrn.slice(config.periodUrnPrefix.length);
  return {
    period_uri: periodUrn,
    entries: [
      {
        rate_id: 'levy-rate',
        uri: `${config.rateUrnPrefix}${month}:levy-rate`,
        content_hash: register.rateSha256,
        hash_algorithm: 'sha256',
        hashed_bytes: 'the exact body of GET /v1/rates/{period_uri}/levy-rate, which is rates/register/series/coal-lsl-levy.json as committed',
        row_id: register.rateFor(month).row_id,
      },
      {
        rate_id: 'eligible-wages-method',
        uri: `${config.methodUrnPrefix}${register.methodFor(month).record_id}`,
        content_hash: register.methodsSha256,
        hash_algorithm: 'sha256',
        hashed_bytes: 'the exact body of GET /v1/rates/{period_uri}/eligible-wages-method, which is service/coal-lsl-levy/methods.json as committed',
      },
    ],
  };
}

export function createApp(options = {}) {
  const config = { ...DEFAULTS, ...options };
  const register = options.register ?? loadRegister();
  const throttle = options.throttle ?? createThrottle(config.rateLimitPerMinute, options.now);
  const months = register.supportedMonths();
  const periodUrns = new Set(months.map((month) => `${config.periodUrnPrefix}${month}`));
  const calculatorUrns = new Set([config.calculatorUrn, ...config.calculatorUrnAliases]);
  const openapi = buildOpenApi(config, register);
  const openapiText = `${JSON.stringify(openapi, null, 2)}\n`;
  const listing = calculatorListing(config, register, periodUrns);
  const listingText = `${JSON.stringify(listing)}\n`;
  const modules = [{
    module: config.moduleUrn,
    description: 'Australian coal industry long service leave payroll levy.',
    calculators: [config.calculatorUrn],
  }];

  function corsHeaders(request) {
    const origin = request.headers.origin;
    if (typeof origin !== 'string' || !config.allowedOrigins.includes(origin)) return {};
    return {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '600',
      Vary: 'Origin',
    };
  }

  async function handle(request, response) {
    const started = process.hrtime.bigint();
    const requestId = randomUUID();
    const cors = corsHeaders(request);
    // The path the routing actually used, not the raw request target, so a
    // caller cannot make the record disagree with what ran.
    let logPath = '(unparsed)';
    let status;
    try {
      const target = resolvePath(request.url);
      if (target) logPath = target.pathname;
      status = await route(request, response, cors, requestId, target);
    } catch {
      // Neither echo nor log the error: its text can carry caller input. The
      // request id links the response to the one log line every request gets.
      status = send(response, 500, { error: 'internal_error', request_id: requestId }, { 'X-Request-Id': requestId });
    }
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    // Minimal log: no bodies, no client address, no query strings.
    config.log(JSON.stringify({ request_id: requestId, method: request.method, path: logPath, status, ms: Math.round(ms) }));
  }

  function routeRead(request, response, headers, { pathname: path, segments }) {
    if (path === '/healthz' || path === '/livez') {
      return send(response, 200, { status: 'ok', service: 'coal-lsl-levy', version: config.version }, headers);
    }
    if (path === '/openapi.json') return send(response, 200, openapiText, headers, request);
    if (path === '/v1/modules') return send(response, 200, modules, headers, request);
    if (path === '/v1/calculators') {
      const module = new URL(request.url, 'http://localhost').searchParams.get('module');
      return send(response, 200, module === null || module === config.moduleUrn ? listingText : [], headers, request);
    }
    if (segments[0] === 'v1' && segments[1] === 'rates' && segments.length === 3) {
      if (!periodUrns.has(segments[2])) {
        return send(response, 404, { error: 'not_found', message: 'Unsupported period URN.', accepted: { periods: [...periodUrns] } }, headers);
      }
      return send(response, 200, rateListing(config, register, segments[2]), headers, request);
    }
    if (segments[0] === 'v1' && segments[1] === 'rates' && segments.length === 4) {
      if (!periodUrns.has(segments[2])) {
        return send(response, 404, { error: 'not_found', message: 'Unsupported period URN.', accepted: { periods: [...periodUrns] } }, headers);
      }
      if (segments[3] === 'levy-rate') {
        return send(response, 200, register.rateBytes, headers, request);
      }
      if (segments[3] === 'eligible-wages-method') {
        return send(response, 200, register.methodBytes, headers, request);
      }
      return send(response, 404, { error: 'not_found', message: 'Unknown rate id.', accepted: { rate_ids: ['levy-rate', 'eligible-wages-method'] } }, headers);
    }
    if (segments[0] === 'v1' && segments[1] === 'calculators' && segments.length === 4) {
      return send(response, 405, { error: 'method_not_allowed', message: 'Use POST to invoke the calculator.' }, { ...headers, Allow: 'POST, OPTIONS' });
    }
    return send(response, 404, { error: 'not_found', message: 'No such route.' }, headers);
  }

  async function routeCalculation(request, response, headers, { segments }) {
    if (!(segments[0] === 'v1' && segments[1] === 'calculators' && segments.length === 4)) {
      return send(response, 404, { error: 'not_found', message: 'No such route.' }, headers);
    }
    const [, , calculatorUrn, periodUrn] = segments;
    if (!calculatorUrns.has(calculatorUrn)) {
      return send(response, 404, { error: 'not_found', message: 'Unknown calculator URN.', accepted: { calculators: [...calculatorUrns] } }, headers);
    }
    if (!periodUrns.has(periodUrn)) {
      return send(response, 404, {
        error: 'not_found',
        message: 'This calculator does not accept that period URN.',
        accepted: { period_urn_pattern: `${config.periodUrnPrefix}YYYY-MM`, first: [...periodUrns][0], last: [...periodUrns][periodUrns.size - 1] },
      }, headers);
    }
    const [contentType, ...parameters] = String(request.headers['content-type'] ?? '').toLowerCase().split(';');
    const wrongEncoding = parameters.some((part) => /^\s*charset\b/.test(part)
      && !/^\s*charset\s*=\s*(?:"utf-8"|utf-8)\s*$/.test(part));
    if (contentType.trim() !== 'application/json' || wrongEncoding) {
      return send(response, 415, { error: 'unsupported_media_type', message: 'Send UTF-8 application/json.' }, headers);
    }
    // The rest of the upload stays unread, so the connection cannot carry
    // another request: close it once the 413 is out.
    const bodyTooLarge = () => send(response, 413, { error: 'body_too_large', max_body_bytes: config.maxBodyBytes }, { ...headers, Connection: 'close' });
    const declared = Number(request.headers['content-length'] ?? 0);
    if (declared > config.maxBodyBytes) return bodyTooLarge();
    let bytes;
    try {
      bytes = await readBody(request, config.maxBodyBytes);
    } catch (issue) {
      if (issue.code === 'body_too_large') return bodyTooLarge();
      throw issue;
    }
    let text;
    let body;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      body = JSON.parse(text);
    } catch (issue) {
      if (!(issue instanceof SyntaxError || issue instanceof TypeError)) throw issue;
      return send(response, 422, { error: 'validation_error', field: 'body', code: 'invalid_json', message: 'The body is not valid JSON.' }, headers);
    }
    if (duplicateKeys(text)) {
      return send(response, 422, { error: 'validation_error', field: 'body', code: 'duplicate_key', message: 'Use each JSON key only once per object.' }, headers);
    }
    return answerCalculation(response, body, periodUrn, headers);
  }

  function answerCalculation(response, body, periodUrn, headers) {
    try {
      const validated = validateRequest(body);
      const expectedMonth = periodUrn.slice(config.periodUrnPrefix.length);
      if (validated.reportingMonth !== expectedMonth) {
        return send(response, 422, {
          error: 'validation_error', field: 'reporting_month', code: 'period_mismatch',
          message: `reporting_month ${validated.reportingMonth} does not match the period URN month ${expectedMonth}.`,
        }, headers);
      }
      const result = calculate(validated, register, config);
      return send(response, 200, result, headers);
    } catch (issue) {
      if (issue instanceof ValidationError) return send(response, 422, issue.toJSON(), headers);
      if (issue instanceof Refusal) return send(response, 400, issue.toJSON(), headers);
      throw issue;
    }
  }

  async function route(request, response, cors, requestId, target) {
    const headers = { ...cors, 'X-Request-Id': requestId };

    // Throttle first, for every method. A preflight is a request the service
    // answers, so it spends budget like any other; skipping it left a method
    // outside the limit discovery publishes.
    const throttled = await throttle.take(clientKey(request, config), request);
    if (!throttled.allowed) {
      return send(response, 429, { error: 'throttled', retry_after_seconds: throttled.retryAfterSeconds },
        { ...headers, 'Retry-After': String(throttled.retryAfterSeconds) });
    }

    if (!target) return send(response, 400, { error: 'invalid_request_target' }, headers);
    if (request.method === 'OPTIONS') {
      response.writeHead(Object.keys(cors).length ? 204 : 404, headers);
      response.end();
      return Object.keys(cors).length ? 204 : 404;
    }

    if (request.method === 'GET' || request.method === 'HEAD') return routeRead(request, response, headers, target);
    if (request.method === 'POST') return routeCalculation(request, response, headers, target);
    const invocation = target.segments.length === 4 && target.pathname.startsWith('/v1/calculators/');
    const allow = invocation ? 'POST, OPTIONS' : 'GET, HEAD, OPTIONS';
    return send(response, 405, { error: 'method_not_allowed' }, { ...headers, Allow: allow });
  }

  // handle answers every route fault itself, so this sees only a failure past
  // that: a 500 that cannot be written over a started response, or a log sink
  // that throws. Drop an unfinished answer and leave the service running.
  const server = createServer((request, response) => {
    handle(request, response).catch(() => {
      if (!response.writableEnded) response.destroy();
    });
  });
  server.requestTimeout = 10000;
  server.headersTimeout = 5000;
  return { server, config, register, openapi, listing };
}

export function listen(options = {}) {
  const app = createApp(options);
  return new Promise((resolve) => {
    app.server.listen(app.config.port, app.config.host, () => resolve(app));
  });
}
