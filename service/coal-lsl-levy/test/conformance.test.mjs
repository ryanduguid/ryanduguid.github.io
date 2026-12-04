// The checker against a service whose evidence has been tampered with. Each
// case runs conformance/check.mjs through a proxy that rewrites one kind of
// response, because a check that cannot fail proves nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

import { createApp } from '../src/server.mjs';
import { loadRegister } from '../src/load-register.mjs';

const CHECKER = fileURLToPath(new URL('../conformance/check.mjs', import.meta.url));
const isListing = (url) => /^\/v1\/rates\/[^/]+$/.test(url);
const isEvidence = (url) => /^\/v1\/rates\/[^/]+\/[^/]+$/.test(url);
const isComputed = (method, status) => method === 'POST' && status === 200;
const listen = (server) => new Promise((resolve) => {
  server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
});

// `rewrite` sees each response and returns the fields to replace, if any: a status, a JSON
// body or raw text.
const revision = 'a'.repeat(40);
const releaseArgs = (month = loadRegister().supportedMonths().at(-1)) =>
  ['--expect-month', month, '--expect-revision', revision];

async function checkThrough(rewrite = () => undefined, args = []) {
  const app = createApp({ port: 0, rateLimitPerMinute: 100000, codeRevision: revision, log: () => {} });
  const upstream = await listen(app.server);
  const proxy = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const requestBody = request.method === 'POST' ? Buffer.concat(chunks) : undefined;
    const answer = await fetch(`${upstream}${request.url}`, {
      method: request.method,
      headers: { 'content-type': 'application/json' },
      body: requestBody,
    });
    const bytes = Buffer.from(await answer.arrayBuffer());
    const replaced = rewrite({ method: request.method, url: request.url, status: answer.status, bytes, requestBody }) ?? {};
    response.writeHead(replaced.status ?? answer.status, { 'content-type': 'application/json' });
    response.end(replaced.body ? JSON.stringify(replaced.body) : replaced.text ?? bytes);
  });
  const base = await listen(proxy);
  const close = () => {
    proxy.close();
    app.server.close();
  };
  let result;
  try {
    result = await new Promise((resolve) => {
      execFile(process.execPath, [CHECKER, '--base', base, ...args], { timeout: 20000 }, (error, stdout) => {
        resolve({ code: error ? error.code : 0, stdout });
      });
    });
  } catch (error) {
    close();
    throw error;
  }
  close();
  return result;
}

const failed = (stdout, name) => stdout.split('\n').some((line) => line.startsWith('FAIL') && line.includes(name));

test('the service as built passes every check', async () => {
  const { code, stdout } = await checkThrough();
  assert.equal(code, 0, stdout);
});

test('the release check verifies the requested month on the requested revision', async () => {
  const { code, stdout } = await checkThrough(undefined, releaseArgs());
  assert.equal(code, 0, stdout);
  assert.match(stdout, /PASS +release +the expected period computes on the expected revision/);
});

test('a healthy service without the expected newest month fails the release check', async () => {
  const { code, stdout } = await checkThrough(undefined, releaseArgs('2999-01'));
  assert.equal(code, 1, stdout);
  assert.ok(failed(stdout, 'newest advertised period'), stdout);
});

test('a stale revision fails even when the expected month computes', async () => {
  const { code, stdout } = await checkThrough(({ method, status, bytes }) => {
    if (!isComputed(method, status)) return undefined;
    const body = JSON.parse(bytes);
    body.manifest.engine.code_revision = 'b'.repeat(40);
    return { body };
  }, releaseArgs());
  assert.equal(code, 1, stdout);
  assert.ok(failed(stdout, 'the expected period computes on the expected revision'), stdout);
});

test('a manifest without a calculation fails for the expected release month', async () => {
  const month = loadRegister().supportedMonths().at(-1);
  const { code, stdout } = await checkThrough(({ method, url, status, bytes, requestBody }) => {
    if (!isComputed(method, status) || !url.endsWith(month)
      || JSON.parse(requestBody).pay?.base_rate_of_pay !== '6000.00') return undefined;
    return { body: { manifest: JSON.parse(bytes).manifest } };
  }, releaseArgs(month));
  assert.equal(code, 1, stdout);
  assert.ok(failed(stdout, 'the expected period computes on the expected revision'), stdout);
});

test('a wrong levy with valid scales and provenance fails for the expected release month', async () => {
  const month = loadRegister().supportedMonths().at(-1);
  const { code, stdout } = await checkThrough(({ method, url, status, bytes, requestBody }) => {
    if (!isComputed(method, status) || !url.endsWith(month)
      || JSON.parse(requestBody).pay?.base_rate_of_pay !== '6000.00') return undefined;
    const body = JSON.parse(bytes);
    body.levy = '999.99';
    body.levy_before_rounding = '999.99000000';
    return { body };
  }, releaseArgs(month));
  assert.equal(code, 1, stdout);
  assert.ok(failed(stdout, 'the expected period returns the expected levy'), stdout);
  assert.match(stdout, /levy: expected \d+\.\d{2}, received 999\.99/);
});

test('a computation citing another rate row fails for the expected release month', async () => {
  const month = loadRegister().supportedMonths().at(-1);
  const { code, stdout } = await checkThrough(({ method, url, status, bytes, requestBody }) => {
    if (!isComputed(method, status) || !url.endsWith(month)
      || JSON.parse(requestBody).pay?.base_rate_of_pay !== '6000.00') return undefined;
    const body = JSON.parse(bytes);
    body.manifest.rate_table_uris[0].row_id = 'another-row';
    return { body };
  }, releaseArgs(month));
  assert.equal(code, 1, stdout);
  assert.ok(failed(stdout, 'cites the expected period’s verified rate and method'), stdout);
});

test('malformed arguments are usage errors, not failed checks', async () => {
  for (const args of [['--base'], ['--base='], ['--unknown'], ['--base', 'http://127.0.0.1:9', '--expect-month', '2026-13', '--expect-revision', 'a'.repeat(40)],
    ['--base', 'http://127.0.0.1:9', '--expect-month', '2026-06'], ['--base', 'http://127.0.0.1:9', '--expect-revision', 'a'.repeat(40)]]) {
    const code = await new Promise((resolve) => {
      execFile(process.execPath, [CHECKER, ...args], { timeout: 20000 }, (error) => resolve(error?.code ?? 0));
    });
    assert.equal(code, 2, args.join(' '));
  }
});

test('no listed evidence and no cited hashes fail each evidence check', async () => {
  const { code, stdout } = await checkThrough(({ method, url, status, bytes }) => {
    if (isListing(url)) return { body: { ...JSON.parse(bytes), entries: [] } };
    if (isComputed(method, status)) {
      const body = JSON.parse(bytes);
      delete body.manifest.method;
      body.manifest.rate_table_uris = [];
      return { body };
    }
    return undefined;
  });
  assert.equal(code, 1, stdout);
  assert.ok(failed(stdout, 'lists rate tables with content hashes'), stdout);
  assert.ok(failed(stdout, 'each declared content hash'), stdout);
  assert.ok(failed(stdout, 'every 200 carries a complete manifest'), stdout);
});

test('a listing that omits the method fails even when the manifest omits it too', async () => {
  const { code, stdout } = await checkThrough(({ method, url, status, bytes }) => {
    if (isListing(url)) {
      const body = JSON.parse(bytes);
      return { body: { ...body, entries: body.entries.slice(0, 1) } };
    }
    if (isComputed(method, status)) {
      const body = JSON.parse(bytes);
      delete body.manifest.method;
      return { body };
    }
    return undefined;
  });
  assert.equal(code, 1, stdout);
  assert.ok(failed(stdout, 'lists rate tables with content hashes'), stdout);
  assert.ok(failed(stdout, 'every 200 carries a complete manifest'), stdout);
});

test('an evidence route that fails is not evidence, even when its bytes match', async () => {
  const { code, stdout } = await checkThrough(({ url }) => (isEvidence(url) ? { status: 500 } : undefined));
  assert.equal(code, 1, stdout);
  assert.ok(failed(stdout, 'each declared content hash'), stdout);
});

test('checks about computed results fail when no fixture computes', async () => {
  const { code, stdout } = await checkThrough(({ method, status }) => (
    isComputed(method, status) ? { status: 500 } : undefined
  ));
  assert.equal(code, 1, stdout);
  for (const name of ['decimal strings', 'complete manifest', 'rounding policy', 'advisory block']) {
    assert.ok(failed(stdout, name), `${name}\n${stdout}`);
  }
});

test('a refusal with the expected status but another refusal class fails its fixture', async () => {
  const { code, stdout } = await checkThrough(({ method, status, bytes }) => (
    method === 'POST' && status === 400 ? { body: { ...JSON.parse(bytes), refusal_class: 'tampered' } } : undefined
  ));
  assert.equal(code, 1, stdout);
  assert.ok(failed(stdout, 'matches every expected value'), stdout);
});

const runChecker = (args) => new Promise((resolve) => {
  execFile(process.execPath, [CHECKER, ...args], { timeout: 20000 }, (error, stdout, stderr) => {
    resolve({ code: error ? error.code : 0, stdout, stderr });
  });
});

test('without --base the checker starts the service in-process and passes', async () => {
  const { code, stdout } = await runChecker([]);
  assert.equal(code, 0, stdout);
  assert.match(stdout, /checks passed against http:\/\/127\.0\.0\.1:\d+\n/);
});

test('a service that cannot be reached is an error, not a pass', async () => {
  const closed = createServer();
  const base = await listen(closed);
  await new Promise((resolve) => closed.close(resolve));
  const { code, stdout, stderr } = await runChecker(['--base', base]);
  assert.equal(code, 1, stdout);
  assert.doesNotMatch(stdout, /checks passed/);
  assert.match(stderr, /fetch failed/);
});

test('a computed levy sent as a JSON number fails the decimal-string check', async () => {
  const { code, stdout } = await checkThrough(({ method, status, bytes }) => {
    if (!isComputed(method, status)) return undefined;
    const body = JSON.parse(bytes);
    body.levy = Number(body.levy);
    return { body };
  });
  assert.equal(code, 1, stdout);
  assert.ok(failed(stdout, 'money and rates are decimal strings'), stdout);
});

test('a service whose repeated answer differs fails the determinism check', async () => {
  const asked = new Map();
  const { code, stdout } = await checkThrough(({ method, url, status, bytes, requestBody }) => {
    if (!isComputed(method, status)) return undefined;
    const key = `${url} ${requestBody}`;
    asked.set(key, (asked.get(key) ?? 0) + 1);
    if (asked.get(key) % 2 === 1) return undefined;
    return { body: { ...JSON.parse(bytes), answered: asked.get(key) } };
  });
  assert.equal(code, 1, stdout);
  assert.ok(failed(stdout, 'repeats byte-identically'), stdout);
});

test('discovery that is not a listing and an OpenAPI that is not JSON fail their checks', async () => {
  const { code, stdout } = await checkThrough(({ url }) => {
    if (url === '/v1/calculators') return { body: { calculators: [] } };
    if (url === '/openapi.json') return { text: 'not JSON' };
    return undefined;
  }, releaseArgs());
  assert.equal(code, 1, stdout);
  for (const name of ['answers 200 with a calculator array', 'carries calc_uri, input_schema_ref and supported_periods',
    'canonical identifiers agree', 'answers an OpenAPI 3 document', 'lists rate tables with content hashes',
    'declares the body and rate limits', 'an oversized body is refused with 413']) {
    assert.ok(failed(stdout, name), `${name}
${stdout}`);
  }
  assert.match(stdout, /FAIL +release +the newest advertised period is the expected period +\(none\)/);
  assert.match(stdout, /FAIL +3 manifest +every 200 names the rounding policy its OpenAPI documents +\(undocumented\)/);
});

test('answers without their manifest, advisory, refusal class, field or accepted values fail each check', async () => {
  const { code, stdout } = await checkThrough(({ method, status, bytes }) => {
    if (method !== 'POST') return undefined;
    const body = JSON.parse(bytes);
    if (status === 200) { delete body.manifest; delete body.advisory; }
    if (status === 400) delete body.refusal_class;
    if (status === 422) delete body.field;
    if (status === 404) delete body.accepted;
    return { body };
  });
  assert.equal(code, 1, stdout);
  for (const name of ['every 200 carries a complete manifest', 'every 200 names the rounding policy',
    'every 200 carries an advisory block', 'carries refusal_class and a reason', 'names the field that failed',
    'names what the calculator does accept']) {
    assert.ok(failed(stdout, name), `${name}
${stdout}`);
  }
});
