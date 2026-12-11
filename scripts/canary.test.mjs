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
  const header = afterStart.slice(0, blankIdx);
  assert.ok(
    header.split('\n').some((line) => line.trim() === 'Hash: SHA512'),
    'OpenPGP armor header must declare Hash: SHA512',
  );
  const rest = afterStart.slice(blankIdx + 2);
  const sigIdx = rest.indexOf(sigStart);
  assert.ok(sigIdx >= 0, 'missing OpenPGP signature block');
  const sigTail = rest.slice(sigIdx + sigStart.length);
  const endIdx = sigTail.indexOf(sigEnd);
  assert.ok(endIdx >= 0, 'missing OpenPGP signature end marker');
  const trailing = sigTail.slice(endIdx + sigEnd.length);
  assert.equal(trailing.trim(), '', 'canary.txt must not contain trailing unsigned text');
  return rest.slice(0, sigIdx);
}

function readCanaryYaml() {
  const yaml = readUtf8(join(sourceRoot, '_data', 'canary.yml'));
  const fields = {};
  for (const line of yaml.split(/\r?\n/)) {
    const match = /^([a-z_]+):\s*(.*)$/.exec(line);
    if (!match) continue;
    fields[match[1]] = match[2].trim().replace(/^["']|["']$/g, '');
  }
  return fields;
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
  assert.throws(
    () => extractSignedBody(`Status: tampered\n${primary}`),
    /must start with OpenPGP cleartext header/,
    'envelope parser must reject prepended unsigned lines',
  );
  assert.throws(
    () => extractSignedBody(`${primary}Coverage-Start: 1999-01-01\nSigning-Key: https://example.invalid/key.txt\n`),
    /trailing unsigned text/,
    'envelope parser must reject appended unsigned lines',
  );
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
    for (const prefix of ['Status:', 'Expires:', 'Coverage-Start:', 'Statement-Date:', 'Signing-Key:', 'Signing-Fingerprint:']) {
      assert.equal(countFieldLines(verifiedBody, prefix), 1, `verified plaintext must carry exactly one ${prefix} field`);
    }
    assert.ok(hasFieldLine(verifiedBody, `Status: ${meta.status}`), 'verified plaintext missing Status');
    assert.ok(hasFieldLine(verifiedBody, `Expires: ${meta.expires}`), 'verified plaintext missing Expires');

    // Status-aware tamper check must fail verification.
    const tampered = join(home, 'tampered.txt');
    const mutated = mutateCanaryStatus(primaryRaw, meta.status);
    writeUtf8(tampered, mutated);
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

function assertRenderedCanaryPage(renderedPage, meta) {
  assert.doesNotMatch(renderedPage, /\{%/, 'rendered /canary/ page must not leak raw Liquid tags');
  const alive = escapeHtml(readUtf8(join(sourceRoot, '_includes', 'canary-alive.txt')).trim());
  const dead = escapeHtml(readUtf8(join(sourceRoot, '_includes', 'canary-dead.txt')).trim());
  const activeArt = meta.status === 'alive' ? alive : dead;
  const inactiveArt = meta.status === 'alive' ? dead : alive;
  assert.ok(renderedPage.includes(activeArt), `built /canary/ page must include ${meta.status} canary art`);
  assert.ok(!renderedPage.includes(inactiveArt), 'built /canary/ page must not leak inactive canary art');
}

test('canary page separates alive and triggered states and publishes verified endpoints', () => {
  const pageText = readUtf8(join(sourceRoot, 'canary', 'index.html'));
  const meta = readCanaryYaml();
  const isTemplate = pageText.startsWith('---');

  if (isTemplate) {
    assert.match(pageText, /\{%\s*if site\.data\.canary\.status == "alive"\s*%\}/);
    assert.match(pageText, /\{%\s*include canary-alive\.txt\s*%\}/);
    assert.match(pageText, /\{%\s*include canary-dead\.txt\s*%\}/);
    assert.match(pageText, /withdrawn the previous positive attestation/);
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

test('alive and triggered state paths are exercised independently', () => {
  const aliveSample = 'Status: alive\nExpires: 2027-03-11T13:00:00.000Z\n';
  const triggeredSample = 'Status: triggered\nTriggered-Date: 2026-12-12\n';
  assert.ok(mutateCanaryStatus(aliveSample, 'alive').includes('Status: tampered'));
  assert.ok(mutateCanaryStatus(triggeredSample, 'triggered').includes('Status: tampered'));

  const pageText = readUtf8(join(sourceRoot, 'canary', 'index.html'));
  if (pageText.startsWith('---')) {
    const parts = pageText.split('{% else %}');
    assert.equal(parts.length, 5, 'template must separate alive and triggered branches across status, metadata and statement');
    assert.ok(parts[0].includes('canary-alive.txt') && !parts[0].includes('canary-dead.txt'));
    assert.ok(parts[1].includes('canary-dead.txt') && !parts[1].includes('canary-alive.txt'));
    assert.ok(parts[2].includes('Triggered (withdrawn)'));
    assert.ok(parts[3].includes('Triggered date'));
    assert.ok(parts[4].includes('withdrawn the previous positive attestation'));
  } else {
    const meta = readCanaryYaml();
    if (meta.status === 'alive') {
      assert.ok(pageText.includes('canary-status--alive') && !pageText.includes('withdrawn the previous positive attestation'));
    } else {
      assert.ok(pageText.includes('canary-status--triggered') && pageText.includes('withdrawn the previous positive attestation'));
    }
  }
});
