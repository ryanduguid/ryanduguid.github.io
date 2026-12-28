// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { checkExpiry } from '../assets/canary-expiry.mjs';

const sourceRoot = resolve(import.meta.dirname, '..');
const root = resolve(process.env.SITE_ROOT || process.cwd());
const EXPECTED_FPR = 'F4021E4B0F82127A15D41CA5110A2F92B7E132B0';
const POSITIVE_ATTESTATION_PHRASE = 'have not received any ato-initiated written or oral communication';
const WITHDRAWAL_PHRASE = 'withdrawn the previous positive attestation';

function readUtf8(filePath) {
  return readFileSync(filePath, 'utf8'); // eslint-disable-line security/detect-non-literal-fs-filename -- fixed repo or temp test path
}

function writeUtf8(filePath, content) {
  writeFileSync(filePath, content, 'utf8'); // eslint-disable-line security/detect-non-literal-fs-filename -- fixed temp test path
}

function fileExists(filePath) {
  return existsSync(filePath); // eslint-disable-line security/detect-non-literal-fs-filename -- fixed repo or _site test path
}

function findGpg() {
  // Git Bash's bare gpg may be the MSYS build. Keep its path for gpgPath.
  const candidates = process.platform === 'win32'
    ? ['C:\\Program Files\\Git\\usr\\bin\\gpg.exe', 'gpg']
    : ['gpg'];
  for (const bin of candidates) {
    const res = spawnSync(bin, ['--version'], { encoding: 'utf8' });
    if (res.status === 0) return bin;
  }
  return null;
}

function gpgPath(p, gpgBin) {
  if (process.platform === 'win32' && /Git[\\/]usr[\\/]bin/i.test(gpgBin)) {
    return p.replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`).replace(/\\/g, '/');
  }
  return p;
}

function extractSignedBody(raw) {
  const start = '-----BEGIN PGP SIGNED MESSAGE-----\n';
  const sigStart = '\n-----BEGIN PGP SIGNATURE-----\n';
  const sigEnd = '\n-----END PGP SIGNATURE-----';
  assert.ok(raw.startsWith(start), 'canary.txt must start with OpenPGP cleartext header');
  const afterStart = raw.slice(start.length);
  const blankIdx = afterStart.indexOf('\n\n');
  assert.ok(blankIdx >= 0, 'missing blank line after OpenPGP armor header');
  const headerLines = afterStart
    .slice(0, blankIdx)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  assert.deepEqual(headerLines, ['Hash: SHA512'], 'OpenPGP armor header must declare only Hash: SHA512');
  const rest = afterStart.slice(blankIdx + 2);
  const sigIdx = rest.indexOf(sigStart);
  assert.ok(sigIdx >= 0, 'missing OpenPGP signature block');
  const body = rest.slice(0, sigIdx);
  assert.ok(!body.includes('-----BEGIN PGP'), 'signed body must not contain nested OpenPGP armor markers');
  const sigTail = rest.slice(sigIdx + sigStart.length);
  const endIdx = sigTail.indexOf(sigEnd);
  assert.ok(endIdx >= 0, 'missing OpenPGP signature end marker');
  const trailing = sigTail.slice(endIdx + sigEnd.length);
  assert.equal(trailing.trim(), '', 'canary.txt must not contain trailing unsigned text');
  return body;
}

function parseCanaryYaml(yamlText) {
  const fields = new Map();
  for (const line of yamlText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = /^([a-z_]+):\s*(.*)$/.exec(line);
    assert.ok(match, `unsupported YAML syntax in _data/canary.yml: ${line}`);
    const key = match[1];
    assert.ok(!fields.has(key), `duplicate YAML key in _data/canary.yml: ${key}`);
    fields.set(key, match[2].trim().replace(/^["']|["']$/g, ''));
  }
  return fields;
}

function readCanaryYaml() {
  return parseCanaryYaml(readUtf8(join(sourceRoot, '_data', 'canary.yml')));
}

test('expiry changes the interpretation at the UTC boundary and fails closed on bad metadata', () => {
  const notice = { dataset: { expires: '2026-12-01T00:00:00Z' }, textContent: 'Check the date' };
  const end = Date.parse(notice.dataset.expires);
  assert.equal(checkExpiry(notice, end - 1), 1);
  assert.equal(notice.textContent, 'Check the date');
  assert.equal(checkExpiry(notice, end), 0);
  assert.match(notice.textContent, /Current status unknown/);
  notice.dataset.expires = 'invalid';
  assert.equal(checkExpiry(notice, end - 1), 0);
});

test('scheduled review of public expiry dates', { skip: process.env.CHECK_PUBLIC_EXPIRY !== '1' }, () => {
  const meta = readCanaryYaml();
  const page = readUtf8(join(sourceRoot, 'works-with', 'claude', 'index.html'));
  const sunset = /serve-until=(\d{4}-\d{2}-\d{2})/.exec(page);
  assert.ok(sunset, 'Missing connector cut-off');
  const deadlines = [['Hosted connector', Date.parse(sunset[1] + 'T00:00:00Z')]];
  const security = readUtf8(join(sourceRoot, '.well-known', 'security.txt'));
  const expires = /^Expires:\s*(\S+)/m.exec(security);
  assert.ok(expires, 'Missing security contact expiry');
  deadlines.push(['Security contact', Date.parse(expires[1])]);
  if (meta.get('status') === 'alive') deadlines.push(['Signed canary', Date.parse(meta.get('expires'))]);
  for (const [name, end] of deadlines) {
    assert.ok(Number.isFinite(end) && end > Date.now(), `${name} needs manual review. Check the published date.`);
    if (end - Date.now() < 14 * 86400000) console.warn(`::warning::${name} expires within 14 days. Review manually.`);
  }
});

function hasFieldLine(body, line) {
  return body.split(/\r?\n/).includes(line);
}

function countFieldLines(body, prefix) {
  return body.split(/\r?\n/).filter((line) => line.startsWith(prefix)).length;
}

function normaliseCommentProse(body) {
  return body
    .split(/\r?\n/)
    .filter((line) => line.startsWith('#'))
    .map((line) => line.slice(1).trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ');
}

function escapeHtml(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function mutateCanaryStatus(raw, currentStatus) {
  const mutated = raw.replace(`Status: ${currentStatus}`, 'Status: tampered');
  assert.notEqual(mutated, raw, `tamper fixture must mutate Status: ${currentStatus}`);
  return mutated;
}

function assertSignedBodyCardinalityAndProse(body, meta) {
  assert.equal(countFieldLines(body, 'Canonical:'), 2, 'must carry exactly two Canonical fields');
  assert.ok(countFieldLines(body, 'Contact:') >= 1, 'must carry at least one Contact field');
  const singlePrefixes = [
    'Signing-Key:',
    'Signing-Fingerprint:',
    'Expires:',
    'Policy:',
    'Preferred-Languages:',
    'Status:',
    'Scope:',
    'Coverage-Start:',
    'Statement-Date:',
  ];
  for (const prefix of singlePrefixes) {
    assert.equal(countFieldLines(body, prefix), 1, `signed body must carry exactly one ${prefix} field`);
  }
  const status = meta.get('status');
  const expectedTrigCount = status === 'triggered' ? 1 : 0;
  assert.equal(countFieldLines(body, 'Triggered-Date:'), expectedTrigCount, 'Triggered-Date cardinality mismatch');

  const prose = normaliseCommentProse(body);
  const proseLower = prose.toLowerCase();
  if (status === 'alive') {
    assert.ok(
      prose.includes(`Attestation (${meta.get('coverage_start')} to ${meta.get('statement_date')}):`),
      'alive signed prose header dates must match Coverage-Start and Statement-Date',
    );
    assert.ok(
      prose.includes(`From ${meta.get('coverage_start_long')} to ${meta.get('statement_date_long')}`),
      'alive signed prose long dates must match YAML metadata',
    );
    assert.ok(proseLower.includes(POSITIVE_ATTESTATION_PHRASE), 'alive signed prose must carry positive attestation');
  } else {
    assert.ok(!proseLower.includes(POSITIVE_ATTESTATION_PHRASE), 'triggered signed body must remove positive attestation');
  }
}

function visibleText(markup) {
  return markup
    .split(/[<>]/)
    .filter((_, idx) => idx % 2 === 0)
    .join('')
    .replace(/\s+/g, ' ');
}

function assertRenderedCanaryPage(renderedPage, meta) {
  assert.doesNotMatch(renderedPage, /\{%/, 'rendered /canary/ page must not leak raw Liquid tags');
  const alive = escapeHtml(readUtf8(join(sourceRoot, '_includes', 'canary-alive.txt')).trim());
  const dead = escapeHtml(readUtf8(join(sourceRoot, '_includes', 'canary-dead.txt')).trim());
  const status = meta.get('status');
  const activeArt = status === 'alive' ? alive : dead;
  const inactiveArt = status === 'alive' ? dead : alive;
  assert.ok(renderedPage.includes(activeArt), `rendered /canary/ page must include ${status} canary art`);
  assert.ok(!renderedPage.includes(inactiveArt), 'rendered /canary/ page must not leak inactive canary art');
  assert.ok(renderedPage.includes(meta.get('signing_fingerprint')), 'rendered /canary/ page must display signing fingerprint');

  const statementMatch = /<section id="statement">([\s\S]*?)<\/section>/.exec(renderedPage);
  assert.ok(statementMatch, 'rendered /canary/ page must contain #statement section');
  const statementMarkup = statementMatch[1];
  const statementTimePairs = Array.from(
    statementMarkup.matchAll(/<time\s+datetime="([^"]+)">([^<]+)<\/time>/g),
    (m) => `${m[1]}=${m[2]}`,
  );
  const statementText = visibleText(statementMarkup);
  const statementLower = statementText.toLowerCase();
  const pageLower = visibleText(renderedPage).toLowerCase();

  if (status === 'alive') {
    const covIso = meta.get('coverage_start');
    const covLong = meta.get('coverage_start_long');
    const stmtIso = meta.get('statement_date');
    const stmtLong = meta.get('statement_date_long');
    assert.ok(renderedPage.includes('canary-status--alive'), 'alive page must display alive status badge');
    assert.ok(renderedPage.includes(`data-expires="${meta.get('expires')}"`), 'expiry notice must use signed deadline');
    assert.ok(renderedPage.includes('/assets/canary-expiry.mjs'), 'alive page must check the expiry');
    assert.match(renderedPage, /Last signed status<\/th><td>Alive<\/td>/, 'alive page table must display Alive status');
    assert.ok(renderedPage.includes(meta.get('expires')), 'alive page must display exact Expires UTC timestamp');
    assert.ok(renderedPage.includes(meta.get('expires_long')), 'alive page must display formatted Expires date');
    assert.ok(
      statementTimePairs.includes(`${covIso}=${covLong}`),
      'statement Coverage-Start datetime attribute must match its visible text',
    );
    assert.ok(
      statementTimePairs.includes(`${stmtIso}=${stmtLong}`),
      'statement Statement-Date datetime attribute must match its visible text',
    );
    assert.ok(
      statementText.includes(`From ${covLong} to ${stmtLong}, to the best of my knowledge`),
      'statement attestation dates must match signed Coverage-Start and Statement-Date',
    );
    assert.ok(statementLower.includes(POSITIVE_ATTESTATION_PHRASE), 'alive statement must include positive attestation');
    assert.ok(!renderedPage.includes('canary-status--triggered'), 'alive page must not display triggered badge');
    assert.ok(!renderedPage.includes('Triggered (withdrawn)'), 'alive page must not display triggered table status');
    assert.ok(!pageLower.includes(WITHDRAWAL_PHRASE), 'alive page must not display withdrawal text');
  } else {
    const trigIso = meta.get('triggered_date');
    const trigLong = meta.get('triggered_date_long');
    assert.ok(renderedPage.includes('canary-status--triggered'), 'triggered page must display triggered badge');
    assert.ok(!renderedPage.includes('/assets/canary-expiry.mjs'), 'withdrawal must not be marked stale');
    assert.ok(renderedPage.includes('Triggered (withdrawn)'), 'triggered page table must display Triggered status');
    assert.ok(
      statementTimePairs.includes(`${trigIso}=${trigLong}`),
      'withdrawal Triggered-Date datetime attribute must match its visible text',
    );
    assert.ok(
      statementText.includes(`withdrawn the previous positive attestation on ${trigLong}`),
      'withdrawal statement must display formatted Triggered-Date',
    );
    assert.ok(!renderedPage.includes('canary-status--alive'), 'triggered page must not display alive badge');
    assert.ok(!pageLower.includes(POSITIVE_ATTESTATION_PHRASE), 'triggered page must omit positive attestation everywhere');
  }
}

function renderCanaryTemplate(template, meta) {
  const aliveArt = readUtf8(join(sourceRoot, '_includes', 'canary-alive.txt'));
  const deadArt = readUtf8(join(sourceRoot, '_includes', 'canary-dead.txt'));
  let out = template.replace(/^---\r?\n---\r?\n/, '');
  out = out.replace(/\{%\s*include site-head\.html\b[^%]*%\}/g, '');
  out = out.replace(/\{%\s*include site-header\.html\s*%\}/g, '');
  out = out.replace(/\{%\s*include site-footer\.html\s*%\}/g, '');
  out = out.replace(
    /\{%\s*if site\.data\.canary\.status == "alive"\s*%\}([\s\S]*?)\{%\s*else\s*%\}([\s\S]*?)\{%\s*endif\s*%\}/g,
    (_, aliveBlock, triggeredBlock) => (meta.get('status') === 'alive' ? aliveBlock : triggeredBlock),
  );
  out = out.replace(
    /\{%\s*capture canary_art\s*%\}\{%\s*include canary-alive\.txt\s*%\}\{%\s*endcapture\s*%\}\{\{\s*canary_art \| escape\s*\}\}/g,
    () => escapeHtml(aliveArt),
  );
  out = out.replace(
    /\{%\s*capture canary_art\s*%\}\{%\s*include canary-dead\.txt\s*%\}\{%\s*endcapture\s*%\}\{\{\s*canary_art \| escape\s*\}\}/g,
    () => escapeHtml(deadArt),
  );
  out = out.replace(/\{\{\s*site\.data\.canary\.([a-z_]+)\s*\}\}/g, (_, key) => meta.get(key) ?? '');
  return out;
}

test('canary ASCII art files are distinct, rectangular printable ASCII within 56 columns', () => {
  const alive = readUtf8(join(sourceRoot, '_includes', 'canary-alive.txt'));
  const dead = readUtf8(join(sourceRoot, '_includes', 'canary-dead.txt'));
  assert.notEqual(alive, dead, 'alive and dead canary art must differ');
  for (const [label, text] of [['alive', alive], ['dead', dead]]) {
    assert.ok(text.trim().length > 0, `${label} art must be non-empty`);
    assert.match(text, /^[\x20-\x7e\n]+$/, `${label} art must be pure printable ASCII`);
    const lines = text.replace(/\n$/, '').split('\n');
    const widths = new Set(lines.map((line) => line.length));
    assert.equal(widths.size, 1, `${label} art rows must be rectangular`);
    const width = lines[0].length;
    assert.ok(width > 0 && width <= 56, `${label} art width ${width} must be <= 56`);
  }
});

test('canary.txt endpoints are byte-identical, strictly enveloped and match _data/canary.yml', () => {
  const primary = readUtf8(join(sourceRoot, '.well-known', 'canary.txt'));
  const fallback = readUtf8(join(sourceRoot, 'canary.txt'));
  const pubKey = readUtf8(join(sourceRoot, '.well-known', 'pgp-key.txt'));
  const meta = readCanaryYaml();

  assert.equal(primary, fallback, 'fallback /canary.txt must match /.well-known/canary.txt');
  assert.match(pubKey, /-----BEGIN PGP PUBLIC KEY BLOCK-----/);
  assert.match(pubKey, /-----END PGP PUBLIC KEY BLOCK-----/);
  assert.doesNotMatch(pubKey, /PRIVATE KEY/);

  const body = extractSignedBody(primary);
  const status = meta.get('status');
  assert.ok(status === 'alive' || status === 'triggered');
  assert.equal(meta.get('signing_fingerprint_compact'), EXPECTED_FPR);
  assertSignedBodyCardinalityAndProse(body, meta);
  assert.ok(hasFieldLine(body, `Status: ${status}`), 'signed Status mismatch');
  assert.ok(hasFieldLine(body, `Scope: ${meta.get('scope')}`), 'signed Scope mismatch');
  assert.ok(hasFieldLine(body, `Coverage-Start: ${meta.get('coverage_start')}`), 'signed Coverage-Start mismatch');
  assert.ok(hasFieldLine(body, `Statement-Date: ${meta.get('statement_date')}`), 'signed Statement-Date mismatch');
  assert.ok(hasFieldLine(body, `Expires: ${meta.get('expires')}`), 'signed Expires mismatch');
  assert.ok(
    hasFieldLine(body, `Signing-Fingerprint: openpgp4fpr:${meta.get('signing_fingerprint_compact')}`),
    'signed Signing-Fingerprint mismatch',
  );
  if (status === 'triggered') {
    assert.ok(hasFieldLine(body, `Triggered-Date: ${meta.get('triggered_date')}`), 'signed Triggered-Date mismatch');
  }

  // Negative envelope, YAML and stale wrapped attestation fixtures.
  assert.throws(() => extractSignedBody(`Status: tampered\n${primary}`), /must start with OpenPGP cleartext header/);
  assert.throws(
    () => extractSignedBody(primary.replace('Hash: SHA512\n', 'Hash: SHA512\nHash: SHA256\n')),
    /only Hash: SHA512/,
  );
  assert.throws(
    () => extractSignedBody(primary.replace('Hash: SHA512\n', 'Hash: SHA512\nHash: SHA512\n')),
    /only Hash: SHA512/,
  );
  assert.throws(
    () => extractSignedBody(primary.replace('Status: ', '-----BEGIN PGP MESSAGE-----\nStatus: ')),
    /nested OpenPGP armor markers/,
  );
  assert.throws(
    () => extractSignedBody(`${primary}Coverage-Start: 1999-01-01\nSigning-Key: https://example.invalid/key.txt\n`),
    /trailing unsigned text/,
  );
  assert.throws(() => parseCanaryYaml('status: alive\nstatus: triggered\n'), /duplicate YAML key/);
  assert.throws(() => parseCanaryYaml('scope: ato-initiated-correspondence\n"scope": unrelated\n'), /unsupported YAML syntax/);

  const trigMeta = new Map(meta);
  trigMeta.set('status', 'triggered');
  trigMeta.set('triggered_date', '2026-12-12');
  const staleWrappedTriggeredBody = [
    '# Attestation (2020-01-01 to 2020-02-01):',
    '# From 1 January 2020 to 1 February 2020, I have not received any',
    '# ATO-initiated written or oral',
    '# communication.',
    'Canonical: https://duguid.com.au/.well-known/canary.txt',
    'Canonical: https://duguid.com.au/canary.txt',
    'Contact: mailto:ryan@duguid.com.au',
    'Signing-Key: https://duguid.com.au/.well-known/pgp-key.txt',
    `Signing-Fingerprint: openpgp4fpr:${EXPECTED_FPR}`,
    'Expires: 2027-03-11T13:00:00.000Z',
    'Policy: https://duguid.com.au/canary/',
    'Preferred-Languages: en',
    'Status: triggered',
    'Scope: ato-initiated-correspondence',
    'Coverage-Start: 2026-08-30',
    'Statement-Date: 2026-12-11',
    'Triggered-Date: 2026-12-12',
  ].join('\n');
  assert.throws(
    () => assertSignedBodyCardinalityAndProse(staleWrappedTriggeredBody, trigMeta),
    /must remove positive attestation/,
  );
});

test('OpenPGP cleartext signature verifies with SHA-512 in an isolated keyring and rejects tampering', (t) => {
  const gpg = findGpg();
  if (!gpg) {
    if (process.env.CI === 'true') {
      assert.fail('gpg binary must be installed in CI to verify canary.txt');
    }
    process.emitWarning('Install gpg to verify the canary signature locally');
    t.skip('gpg binary not installed locally');
    return;
  }
  const meta = readCanaryYaml();
  const home = mkdtempSync(join(tmpdir(), 'canary-gpg-'));
  try {
    const homeArg = gpgPath(home, gpg);
    const keyPath = gpgPath(join(sourceRoot, '.well-known', 'pgp-key.txt'), gpg);
    const canaryPath = gpgPath(join(sourceRoot, '.well-known', 'canary.txt'), gpg);
    const verifiedOut = join(home, 'verified.txt');

    execFileSync(gpg, ['--homedir', homeArg, '--batch', '--import', keyPath], { stdio: 'pipe' });
    const decrypt = spawnSync(
      gpg,
      ['--homedir', homeArg, '--batch', '--status-fd', '1', '--output', gpgPath(verifiedOut, gpg), '--decrypt', canaryPath],
      { encoding: 'utf8' },
    );
    assert.equal(decrypt.status, 0, `gpg --decrypt failed: ${decrypt.stderr}`);
    assert.match(decrypt.stdout, /GOODSIG /);
    const validSigLine = decrypt.stdout
      .split(/\r?\n/)
      .find((line) => line.startsWith('[GNUPG:] VALIDSIG '));
    assert.ok(validSigLine, 'missing VALIDSIG status line');
    const parts = validSigLine.trim().split(/\s+/);
    assert.equal(parts[2], EXPECTED_FPR, 'VALIDSIG fingerprint must match pinned key');
    assert.equal(parts[9], '10', 'VALIDSIG digest algorithm must be 10 (SHA-512)');
    assert.equal(parts[11], EXPECTED_FPR, 'VALIDSIG primary key fingerprint must match pinned key');

    const verifiedBody = readUtf8(verifiedOut);
    const primaryRaw = readUtf8(join(sourceRoot, '.well-known', 'canary.txt'));
    assert.equal(verifiedBody.trim(), extractSignedBody(primaryRaw).trim(), 'verified plaintext must match enveloped body');
    assertSignedBodyCardinalityAndProse(verifiedBody, meta);

    // Status-aware tamper check must fail verification.
    const tampered = join(home, 'tampered.txt');
    writeUtf8(tampered, mutateCanaryStatus(primaryRaw, meta.get('status')));
    const badVerify = spawnSync(gpg, ['--homedir', homeArg, '--batch', '--verify', gpgPath(tampered, gpg)], {
      encoding: 'utf8',
    });
    assert.notEqual(badVerify.status, 0, 'tampered canary.txt must fail gpg --verify');

    // Empty keyring without the pinned public key must also fail verification.
    const emptyHome = mkdtempSync(join(tmpdir(), 'canary-gpg-empty-'));
    try {
      const noKeyVerify = spawnSync(
        gpg,
        ['--homedir', gpgPath(emptyHome, gpg), '--batch', '--verify', canaryPath],
        { encoding: 'utf8' },
      );
      assert.notEqual(noKeyVerify.status, 0, 'verification without the pinned key must fail');
    } finally {
      rmSync(emptyHome, { recursive: true, force: true });
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('canary page separates alive and triggered states and publishes verified endpoints', () => {
  const pageText = readUtf8(join(sourceRoot, 'canary', 'index.html'));
  const meta = readCanaryYaml();
  const isTemplate = pageText.startsWith('---');

  if (isTemplate) {
    assertRenderedCanaryPage(renderCanaryTemplate(pageText, meta), meta);
  } else {
    assertRenderedCanaryPage(pageText, meta);
  }

  if (process.env.SITE_ROOT || root !== sourceRoot) {
    const builtPage = join(root, 'canary', 'index.html');
    const builtPrimary = join(root, '.well-known', 'canary.txt');
    const builtFallback = join(root, 'canary.txt');
    const builtKey = join(root, '.well-known', 'pgp-key.txt');

    assert.ok(fileExists(builtPage), '_site/canary/index.html must exist');
    assert.ok(fileExists(builtPrimary), '_site/.well-known/canary.txt must exist');
    assert.ok(fileExists(builtFallback), '_site/canary.txt must exist');
    assert.ok(fileExists(builtKey), '_site/.well-known/pgp-key.txt must exist');
    assert.equal(readUtf8(builtPrimary), readUtf8(join(sourceRoot, '.well-known', 'canary.txt')));
    assert.equal(readUtf8(builtFallback), readUtf8(join(sourceRoot, 'canary.txt')));
    assert.equal(readUtf8(builtKey), readUtf8(join(sourceRoot, '.well-known', 'pgp-key.txt')));

    assertRenderedCanaryPage(readUtf8(builtPage), meta);
    assert.ok(!fileExists(join(root, '_includes')), '_site must not publish _includes/');
  }
});

test('alive and triggered state paths render independently and reject contradictory pages', () => {
  const aliveSample = 'Status: alive\nExpires: 2027-03-11T13:00:00.000Z\n';
  const triggeredSample = 'Status: triggered\nTriggered-Date: 2026-12-12\n';
  assert.ok(mutateCanaryStatus(aliveSample, 'alive').includes('Status: tampered'));
  assert.ok(mutateCanaryStatus(triggeredSample, 'triggered').includes('Status: tampered'));

  const meta = readCanaryYaml();
  const pageText = readUtf8(join(sourceRoot, 'canary', 'index.html'));
  if (pageText.startsWith('---')) {
    const aliveMeta = new Map(meta);
    aliveMeta.set('status', 'alive');
    aliveMeta.set('coverage_start', '2026-08-30');
    aliveMeta.set('coverage_start_long', '30 August 2026');
    aliveMeta.set('statement_date', '2026-12-11');
    aliveMeta.set('statement_date_long', '11 December 2026');
    aliveMeta.set('triggered_date', '');
    aliveMeta.set('triggered_date_long', '');

    const triggeredMeta = new Map(meta);
    triggeredMeta.set('status', 'triggered');
    triggeredMeta.set('triggered_date', '2026-12-12');
    triggeredMeta.set('triggered_date_long', '12 December 2026');

    const renderedAlive = renderCanaryTemplate(pageText, aliveMeta);
    const renderedTriggered = renderCanaryTemplate(pageText, triggeredMeta);
    assertRenderedCanaryPage(renderedAlive, aliveMeta);
    assertRenderedCanaryPage(renderedTriggered, triggeredMeta);

    // Contradictory page (alive art + triggered badge, or altered attestation dates in #statement) must fail.
    const wrongBadge = renderedAlive.replace('canary-status--alive', 'canary-status--triggered');
    assert.throws(() => assertRenderedCanaryPage(wrongBadge, aliveMeta), /alive page must display alive status badge/);
    const wrongStatementDates = renderedAlive.replace(
      /<section id="statement">([\s\S]*?)<\/section>/,
      (sec) => sec
        .replace(aliveMeta.get('coverage_start'), '1999-01-01')
        .replace(aliveMeta.get('coverage_start_long'), '1 January 1999'),
    );
    assert.throws(() => assertRenderedCanaryPage(wrongStatementDates, aliveMeta), /statement|Coverage-Start/);

    const swappedDatetimeAttrs = renderedAlive.replace(
      /<section id="statement">([\s\S]*?)<\/section>/,
      (sec) => sec
        .replace(`datetime="${aliveMeta.get('coverage_start')}"`, 'datetime="__SWAP__"')
        .replace(`datetime="${aliveMeta.get('statement_date')}"`, `datetime="${aliveMeta.get('coverage_start')}"`)
        .replace('datetime="__SWAP__"', `datetime="${aliveMeta.get('statement_date')}"`),
    );
    assert.throws(() => assertRenderedCanaryPage(swappedDatetimeAttrs, aliveMeta), /datetime attribute must match/);

    const leakedPositiveOutsideStatement = `${renderedTriggered}\n${POSITIVE_ATTESTATION_PHRASE}\n`;
    assert.throws(() => assertRenderedCanaryPage(leakedPositiveOutsideStatement, triggeredMeta), /omit positive attestation everywhere/);

    const lt = String.fromCharCode(60);
    const gt = String.fromCharCode(62);
    const leakedPositiveWithInlineTag = `${renderedTriggered}\n${POSITIVE_ATTESTATION_PHRASE.replace('written', `${lt}em${gt}written${lt}/em${gt}`)}\n`;
    assert.throws(() => assertRenderedCanaryPage(leakedPositiveWithInlineTag, triggeredMeta), /omit positive attestation everywhere/);
  } else {
    const contradictory = meta.get('status') === 'alive'
      ? pageText.replaceAll(meta.get('coverage_start_long'), '1 January 1999')
      : pageText.replaceAll(WITHDRAWAL_PHRASE, POSITIVE_ATTESTATION_PHRASE);
    assert.throws(() => assertRenderedCanaryPage(contradictory, meta), /Coverage-Start|coverage start|withdrawal|positive attestation/i);
  }
});
