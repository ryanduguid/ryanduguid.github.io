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

test('canary ASCII art files are distinct, rectangular printable ASCII within 56 columns', () => {
  const alive = readFileSync(join(sourceRoot, '_includes', 'canary-alive.txt'), 'utf8');
  const dead = readFileSync(join(sourceRoot, '_includes', 'canary-dead.txt'), 'utf8');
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

test('canary.txt endpoints are byte-identical and match _data/canary.yml', () => {
  const primary = readFileSync(join(sourceRoot, '.well-known', 'canary.txt'), 'utf8');
  const fallback = readFileSync(join(sourceRoot, 'canary.txt'), 'utf8');
  const pubKey = readFileSync(join(sourceRoot, '.well-known', 'pgp-key.txt'), 'utf8');
  const yaml = readFileSync(join(sourceRoot, '_data', 'canary.yml'), 'utf8');

  assert.equal(primary, fallback, 'fallback /canary.txt must match /.well-known/canary.txt');
  assert.match(pubKey, /-----BEGIN PGP PUBLIC KEY BLOCK-----/);
  assert.match(pubKey, /-----END PGP PUBLIC KEY BLOCK-----/);
  assert.doesNotMatch(pubKey, /PRIVATE KEY/);

  const status = /^status:\s*(\S+)/m.exec(yaml)?.[1];
  const statementDate = /^statement_date:\s*"([^"]+)"/m.exec(yaml)?.[1];
  const expires = /^expires:\s*"([^"]+)"/m.exec(yaml)?.[1];
  const fpr = /^signing_fingerprint_compact:\s*"([0-9A-F]{40})"/m.exec(yaml)?.[1];

  assert.ok(status === 'alive' || status === 'triggered');
  assert.ok(statementDate && expires && fpr);
  assert.match(primary, new RegExp(`^Status: ${status}$`, 'm'));
  assert.match(primary, new RegExp(`^Statement-Date: ${statementDate}$`, 'm'));
  assert.match(primary, new RegExp(`^Expires: ${expires.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'));
  assert.match(primary, new RegExp(`^Signing-Fingerprint: openpgp4fpr:${fpr}$`, 'm'));
  assert.match(primary, /^Hash: SHA512$/m);
});

test('OpenPGP cleartext signature verifies in an isolated keyring and rejects tampering', (t) => {
  const gpg = findGpg();
  if (!gpg) {
    t.skip('gpg binary not installed');
    return;
  }
  const home = mkdtempSync(join(tmpdir(), 'canary-gpg-'));
  try {
    const homeArg = gpgPath(home, gpg);
    const keyPath = gpgPath(join(sourceRoot, '.well-known', 'pgp-key.txt'), gpg);
    const canaryPath = gpgPath(join(sourceRoot, '.well-known', 'canary.txt'), gpg);

    execFileSync(gpg, ['--homedir', homeArg, '--batch', '--import', keyPath], { stdio: 'pipe' });
    const verify = spawnSync(gpg, ['--homedir', homeArg, '--batch', '--status-fd', '1', '--verify', canaryPath], {
      encoding: 'utf8',
    });
    assert.equal(verify.status, 0, `gpg --verify failed: ${verify.stderr}`);
    assert.match(verify.stdout, /GOODSIG /);
    assert.match(verify.stdout, /VALIDSIG F4021E4B0F82127A15D41CA5110A2F92B7E132B0 /);

    // Tampered copy must fail verification.
    const tampered = join(home, 'tampered.txt');
    const raw = readFileSync(join(sourceRoot, '.well-known', 'canary.txt'), 'utf8');
    writeFileSync(tampered, raw.replace('Status: alive', 'Status: tampered'), 'utf8');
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

test('canary page template separates alive and triggered states and _site does not leak _includes', () => {
  const template = readFileSync(join(sourceRoot, 'canary', 'index.html'), 'utf8');
  assert.match(template, /\{%\s*if site\.data\.canary\.status == "alive"\s*%\}/);
  assert.match(template, /\{%\s*include canary-alive\.txt\s*%\}/);
  assert.match(template, /\{%\s*include canary-dead\.txt\s*%\}/);
  assert.match(template, /withdrawn the previous positive attestation/);

  const builtPage = join(root, 'canary', 'index.html');
  if (existsSync(builtPage) && root !== sourceRoot) {
    const html = readFileSync(builtPage, 'utf8');
    const alive = readFileSync(join(sourceRoot, '_includes', 'canary-alive.txt'), 'utf8').trim();
    const dead = readFileSync(join(sourceRoot, '_includes', 'canary-dead.txt'), 'utf8').trim();
    assert.ok(html.includes(alive), 'built /canary/ page must include alive canary art');
    assert.ok(!html.includes(dead), 'built /canary/ page must not leak dead canary art when alive');
    assert.ok(!existsSync(join(root, '_includes')), '_site must not publish _includes/');
  }
});
