// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// The Server Card (MCP Server Card extension, schema v1) describes the hosted
// connector that .well-known/mcp.json lists. Server Cards cover remote
// connectivity only, so the card names the one server with a remote and must
// agree with its mcp.json entry.

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const sourceRoot = resolve(import.meta.dirname, '..');
const root = resolve(process.env.SITE_ROOT || process.cwd());
const CARD = join('.well-known', 'mcp', 'server-card.json');
const SCHEMA = 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json';

function readUtf8(path) {
  return readFileSync(path, 'utf8'); // eslint-disable-line security/detect-non-literal-fs-filename -- fixed repo or _site path
}

function readJson(path) {
  return JSON.parse(readUtf8(path));
}

test('the Server Card is valid v1 and agrees with mcp.json', () => {
  const card = readJson(join(sourceRoot, CARD));
  const discovery = readJson(join(sourceRoot, '.well-known', 'mcp.json'));

  assert.equal(card.$schema, SCHEMA);
  assert.equal(typeof card.name, 'string', 'card.name is required');
  assert.equal(typeof card.version, 'string', 'card.version is required');
  assert.equal(typeof card.description, 'string', 'card.description is required');
  assert.match(card.name, /^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/);
  assert.match(card.version, /^\d+\.\d+\.\d+$/, 'card.version must be an exact release');
  assert.ok(card.description.length >= 1 && card.description.length <= 100, 'card.description is 1 to 100 characters');
  const allowed = new Set(['$schema', 'name', 'version', 'description', 'title', 'websiteUrl', 'repository', 'icons', 'remotes', '_meta']);
  for (const key of Object.keys(card)) assert.ok(allowed.has(key), `card.${key} is not a v1 Server Card field`);

  const remoteServers = discovery.servers.filter((server) => server.remotes?.length);
  assert.equal(remoteServers.length, 1, 'mcp.json lists exactly one server with a remote');
  const [server] = remoteServers;
  assert.equal(card.name, server.name);
  assert.equal(card.websiteUrl, server.docs);
  assert.deepEqual(card.repository, { url: server.repository, source: 'github' });
  assert.deepEqual(card.remotes, server.remotes);
  for (const remote of card.remotes) assert.ok(server.transport.includes(remote.type));
  // The card describes only the hosted connector, so it opens with mcp.json's hosted clause.
  assert.ok(card.description.startsWith(server.description.split(' (HTTP)')[0]));

  // The version is the hosted connector release the site documents.
  const page = readUtf8(join(sourceRoot, 'works-with', 'claude', 'index.html'));
  assert.ok(page.includes(`aus-accounting-connector/v${card.version}`), 'card.version must match the documented connector release');

  if (process.env.SITE_ROOT || root !== sourceRoot) {
    const built = join(root, CARD);
    assert.ok(existsSync(built), '_site/.well-known/mcp/server-card.json must exist'); // eslint-disable-line security/detect-non-literal-fs-filename -- fixed _site path
    assert.deepEqual(readJson(built), card);
  }
});
