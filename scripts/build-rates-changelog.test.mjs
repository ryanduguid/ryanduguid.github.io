// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  escapeText,
  extractChanges,
  extractSingleSchedules,
  formatDate,
  formatDollars,
  incomeYearStart,
  renderRatesChangelogHtml,
  runCli,
  sourceLabel,
} from './build-rates-changelog.mjs';

const RATES_JSON = resolve('rates/rates.json');
const OUTPUT_PATH = resolve('rates/changelog/index.html');
const ratesData = JSON.parse(readFileSync(RATES_JSON, 'utf8'));

test('formatting helpers handle dates, dollars, entities and source hosts', () => {
  assert.equal(escapeText('A & B <"c">'), 'A &amp; B &lt;&quot;c&quot;&gt;');
  assert.equal(formatDate('2026-07-01'), '1 July 2026');
  assert.equal(incomeYearStart('2026-27'), '2026-07-01');
  assert.equal(formatDollars('69883'), '$69,883');
  assert.equal(sourceLabel('https://www.ato.gov.au/x'), 'ATO');
  assert.equal(sourceLabel('https://www.rba.gov.au/x'), 'RBA');
  assert.equal(sourceLabel('https://www.legislation.gov.au/F2026L00785/asmade', 'F2026L00785'), 'Federal Register of Legislation (F2026L00785)');
  assert.equal(sourceLabel('https://www.revenue.nsw.gov.au/x'), 'Revenue NSW');
  assert.equal(sourceLabel('https://www.sro.vic.gov.au/x'), 'SRO Victoria');
  assert.equal(sourceLabel('https://qro.qld.gov.au/x'), 'Queensland Revenue Office');
  assert.equal(sourceLabel('https://www.wa.gov.au/x'), 'RevenueWA');
  assert.equal(sourceLabel('https://revenuesa.sa.gov.au/x'), 'RevenueSA');
  assert.equal(sourceLabel('https://www.sro.tas.gov.au/x'), 'SRO Tasmania');
  assert.equal(sourceLabel('https://www.legislation.act.gov.au/x'), 'ACT Legislation Register');
  assert.equal(sourceLabel('https://legislation.nt.gov.au/x'), 'NT Legislation');
  assert.equal(sourceLabel('https://example.org/x'), 'example.org');
});

test('extractChanges produces verified newest-first transitions from rates.json', () => {
  const changes = extractChanges(ratesData);
  assert.ok(changes.length >= 30);
  let previous = null;
  for (const item of changes) {
    if (previous !== null) assert.ok(previous.effectiveIso >= item.effectiveIso);
    previous = item;
  }
  const cpk = changes.find((c) => c.table === 'cents-per-kilometre');
  assert.equal(cpk.effectiveIso, '2026-07-01');
  assert.equal(cpk.before, '88 cents (2025-26)');
  assert.equal(cpk.after, '91 cents (2026-27)');
  const sg = changes.find((c) => c.table === 'super-guarantee' && c.effectiveIso === '2025-07-01');
  assert.equal(sg.before, '11.50%');
  assert.equal(sg.after, '12.00%');
});

test('extractSingleSchedules covers FBT, PAYG and all 8 transfer duty jurisdictions', () => {
  const single = extractSingleSchedules(ratesData);
  assert.equal(single.fbt.rate, '47%');
  assert.equal(single.payg.appliesFrom, '2026-07-01');
  assert.equal(single.transferDuty.length, 8);
  const custom = {
    tables: [
      ...ratesData.tables.filter((t) => t.table !== 'transfer-duty'),
      {
        table: 'transfer-duty',
        rows: [
          { jurisdiction: 'AU-XX', in_force_from: '2026-07-01', rate_percent: '5', source_url: 'https://example.org/a', checked_at: '2026-11-15' },
          { jurisdiction: 'AU-XX', in_force_from: '2026-07-01', rate_percent: '2', source_url: 'https://example.org/a', checked_at: '2026-11-15' },
        ],
      },
    ],
  };
  assert.equal(extractSingleSchedules(custom).transferDuty.at(0).jurisdiction, 'AU-XX');
  assert.equal(extractSingleSchedules(custom).transferDuty.at(0).topRate, '5%');
});

test('extractChanges ignores unknown individual-income-tax components', () => {
  const clone = structuredClone(ratesData);
  clone.tables.find((t) => t.table === 'individual-income-tax').rows.push({
    income_year: '2026-27',
    component: 'other_component',
    income_from: '0',
    income_to: '',
    base_amount: '',
    rate_percent: '',
    source_url: 'https://www.ato.gov.au/x',
    checked_at: '2026-11-14',
  });
  assert.equal(extractChanges(clone).length, extractChanges(ratesData).length);
});

test('runCli supports --write, --check, missing file, drift and invalid usage', () => {
  const store = new Map([[RATES_JSON, JSON.stringify(ratesData)]]);
  const target = 'memory/rates-changelog.out';
  const created = [];
  const io = {
    mkdirSync: (p) => { created.push(p); },
    readFileSync: (p) => {
      if (!store.has(p)) throw new Error('ENOENT');
      return store.get(p);
    },
    writeFileSync: (p, data) => { store.set(p, data); },
  };
  const paths = { ratesJson: RATES_JSON, outputPath: target };
  assert.equal(runCli(['--bad'], paths, io).status, 2);
  assert.equal(runCli(['--check'], paths, io).status, 1);
  assert.equal(runCli(['--write'], paths, io).status, 0);
  assert.equal(created.length, 1);
  assert.equal(runCli(['--check'], paths, io).status, 0);
  store.set(target, 'stale\n');
  assert.equal(runCli(['--check'], paths, io).status, 1);
});

test('committed rates/changelog/index.html matches deterministic output with 0 CRLF bytes', () => {
  const result = runCli(['--check'], { ratesJson: RATES_JSON, outputPath: OUTPUT_PATH });
  assert.equal(result.status, 0, result.message);
  const committed = readFileSync(OUTPUT_PATH, 'utf8');
  assert.equal(committed.includes('\r'), false);
  assert.equal(committed, renderRatesChangelogHtml(ratesData));
});
