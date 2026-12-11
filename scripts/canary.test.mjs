// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const sourceRoot = resolve(import.meta.dirname, '..');
const root = resolve(process.env.SITE_ROOT || process.cwd());
const EXPECTED_FPR = 'F4021E4B0F82127A15D41CA5110A2F92B7E132B0';
const POSITIVE_ATTESTATION_PHRASE = 'have not received any ATO-initiated written or oral communication';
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
  const candidates = process.platform === 'win32'
    ? ['gpg', 'C:\\Program Files\\Git\\usr\\bin\\gpg.exe']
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
  const fields = {};
  for (const line of yamlText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = /^([a-z_]+):\s*(.*)$/.exec(trimmed);
    if (!match) continue;
    const key = match[1];
    assert.ok(!(key in fields), `duplicate YAML key in _data/canary.yml: ${key}`);
    fields[key] = match[2].trim().replace(/^["']|["']$/g, '');
  }
  return fields;
}

function readCanaryYaml() {
  return parseCanaryYaml(readUtf8(join(sourceRoot, '_data', 'canary.yml')));
}

function hasFieldLine(body, line) {
  return body.split(/\r?\n/).includes(line);
}

function countFieldLines(body, prefix) {
  return body.split(/\r?\n/).filter((line) => line.startsWith(prefix)).length;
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
  const expectedTrigCount = meta.status === 'triggered' ? 1 : 0;
  assert.equal(countFieldLines(body, 'Triggered-Date:'), expectedTrigCount, 'Triggered-Date cardinality mismatch');

  if (meta.status === 'alive') {
    assert.ok(
      body.includes(`# Attestation (${meta.coverage_start} to ${meta.statement_date}):`),
      'alive signed prose header dates must match Coverage-Start and Statement-Date',
    );
    assert.ok(
      body.includes(`From ${meta.coverage_start_long} to ${meta.statement_date_long}`),
      'alive signed prose long dates must match YAML metadata',
    );
  } else {
    assert.ok(!body.includes(POSITIVE_ATTESTATION_PHRASE), 'triggered signed body must remove positive attestation');
  }
}

function assertRenderedCanaryPage(renderedPage, meta) {
  assert.doesNotMatch(renderedPage, /\{%/, 'rendered /canary/ page must not leak raw Liquid tags');
  const alive = escapeHtml(readUtf8(join(sourceRoot, '_includes', 'canary-alive.txt')).trim());
  const dead = escapeHtml(readUtf8(join(sourceRoot, '_includes', 'canary-dead.txt')).trim());
  const activeArt = meta.status === 'alive' ? alive : dead;
  const inactiveArt = meta.status === 'alive' ? dead : alive;
  assert.ok(renderedPage.includes(activeArt), `rendered /canary/ page must include ${meta.status} canary art`);
  assert.ok(!renderedPage.includes(inactiveArt), 'rendered /canary/ page must not leak inactive canary art');
  assert.ok(renderedPage.includes(meta.signing_fingerprint), 'rendered /canary/ page must display signing fingerprint');
  assert.ok(renderedPage.includes(meta.coverage_start_long), 'rendered /canary/ page must display coverage start date');
  assert.ok(renderedPage.includes(meta.statement_date_long), 'rendered /canary/ page must display statement date');

  if (meta.status === 'alive') {
    assert.ok(renderedPage.includes('canary-status--alive'), 'alive page must display alive status badge');
    assert.ok(renderedPage.includes('<td>Alive</td>'), 'alive page table must display Alive status');
    assert.ok(renderedPage.includes(meta.expires), 'alive page must display exact Expires UTC timestamp');
    assert.ok(renderedPage.includes(meta.expires_long), 'alive page must display formatted Expires date');
    assert.ok(renderedPage.includes(POSITIVE_ATTESTATION_PHRASE), 'alive page must include positive attestation');
    assert.ok(!renderedPage.includes('canary-status--triggered'), 'alive page must not display triggered badge');
    assert.ok(!renderedPage.includes('Triggered (withdrawn)'), 'alive page must not display triggered table status');
    assert.ok(!renderedPage.includes(WITHDRAWAL_PHRASE), 'alive page must not display withdrawal statement');
  } else {
    assert.ok(renderedPage.includes('canary-status--triggered'), 'triggered page must display triggered badge');
    assert.ok(renderedPage.includes('Triggered (withdrawn)'), 'triggered page table must display Triggered status');
    assert.ok(renderedPage.includes(meta.triggered_date), 'triggered page must display ISO Triggered-Date');
    assert.ok(renderedPage.includes(meta.triggered_date_long), 'triggered page must display formatted Triggered-Date');
    assert.ok(renderedPage.includes(WITHDRAWAL_PHRASE), 'triggered page must display withdrawal statement');
    assert.ok(!renderedPage.includes('canary-status--alive'), 'triggered page must not display alive badge');
    assert.ok(!renderedPage.includes(POSITIVE_ATTESTATION_PHRASE), 'triggered page must omit positive attestation');
  }
}

function renderCanaryTemplate(template, meta) {
  const aliveArt = readUtf8(join(sourceRoot, '_includes', 'canary-alive.txt'));
  const deadArt = readUtf8(join(sourceRoot, '_includes', 'canary-dead.txt'));
  let out = template.replace(/^---\r?\n---\r?\n/, '');
  out = out.replace(/\{%\s*include site-header\.html\s*%\}/g, '');
  out = out.replace(/\{%\s*include site-footer\.html\s*%\}/g, '');
  out = out.replace(
    /\{%\s*if site\.data\.canary\.status == "alive"\s*%\}([\s\S]*?)\{%\s*else\s*%\}([\s\S]*?)\{%\s*endif\s*%\}/g,
    (_, aliveBlock, triggeredBlock) => (meta.status === 'alive' ? aliveBlock : triggeredBlock),
  );
  out = out.replace(
    /\{%\s*capture canary_art\s*%\}\{%\s*include canary-alive\.txt\s*%\}\{%\s*endcapture\s*%\}\{\{\s*canary_art \| escape\s*\}\}/g,
    () => escapeHtml(aliveArt),
  );
  out = out.replace(
    /\{%\s*capture canary_art\s*%\}\{%\s*include canary-dead\.txt\s*%\}\{%\s*endcapture\s*%\}\{\{\s*canary_art \| escape\s*\}\}/g,
    () => escapeHtml(deadArt),
  );
  out = out.replace(/\{\{\s*site\.data\.canary\.([a-z_]+)\s*\}\}/g, (_, key) => meta[key] ?? '');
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
  assert.ok(meta.status === 'alive' || meta.status === 'triggered');
  assert.equal(meta.signing_fingerprint_compact, EXPECTED_FPR);
  assertSignedBodyCardinalityAndProse(body, meta);
  assert.ok(hasFieldLine(body, `Status: ${meta.status}`), 'signed Status mismatch');
  assert.ok(hasFieldLine(body, `Scope: ${meta.scope}`), 'signed Scope mismatch');
  assert.ok(hasFieldLine(body, `Coverage-Start: ${meta.coverage_start}`), 'signed Coverage-Start mismatch');
  assert.ok(hasFieldLine(body, `Statement-Date: ${meta.statement_date}`), 'signed Statement-Date mismatch');
  assert.ok(hasFieldLine(body, `Expires: ${meta.expires}`), 'signed Expires mismatch');
  assert.ok(
    hasFieldLine(body, `Signing-Fingerprint: openpgp4fpr:${meta.signing_fingerprint_compact}`),
    'signed Signing-Fingerprint mismatch',
  );
  if (meta.status === 'triggered') {
    assert.ok(hasFieldLine(body, `Triggered-Date: ${meta.triggered_date}`), 'signed Triggered-Date mismatch');
  }

  // Negative envelope and YAML fixtures.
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
});

test('OpenPGP cleartext signature verifies with SHA-512 in an isolated keyring and rejects tampering', (t) => {
  const gpg = findGpg();
  if (!gpg) {
    if (process.env.CI === 'true') {
      assert.fail('gpg binary must be installed in CI to verify canary.txt');
    }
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
    writeUtf8(tampered, mutateCanaryStatus(primaryRaw, meta.status));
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
    const aliveMeta = { ...meta, status: 'alive', triggered_date: '', triggered_date_long: '' };
    const triggeredMeta = {
      ...meta,
      status: 'triggered',
      triggered_date: '2026-12-12',
      triggered_date_long: '12 December 2026',
    };
    const renderedAlive = renderCanaryTemplate(pageText, aliveMeta);
    const renderedTriggered = renderCanaryTemplate(pageText, triggeredMeta);
    assertRenderedCanaryPage(renderedAlive, aliveMeta);
    assertRenderedCanaryPage(renderedTriggered, triggeredMeta);

    // Contradictory page (alive art + triggered text) must be rejected.
    const contradictory = renderedAlive.replace('canary-status--alive', 'canary-status--triggered');
    assert.throws(() => assertRenderedCanaryPage(contradictory, aliveMeta), /alive status badge|triggered badge/);
  } else {
    const contradictory = meta.status === 'alive'
      ? pageText.replace(POSITIVE_ATTESTATION_PHRASE, WITHDRAWAL_PHRASE)
      : pageText.replace(WITHDRAWAL_PHRASE, POSITIVE_ATTESTATION_PHRASE);
    assert.throws(() => assertRenderedCanaryPage(contradictory, meta));
  }
});
