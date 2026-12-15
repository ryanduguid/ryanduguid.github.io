// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  buildYearPinnedCsvs,
  escapeText,
  extractChanges,
  extractSingleSchedules,
  extractYearPinnedSummary,
  formatDate,
  formatDollars,
  incomeYearStart,
  renderRatesChangelogHtml,
  runCli,
  sourceLabel,
} from './build-rates-changelog.mjs';

const RATES_JSON = resolve('rates/rates.json');
const OUTPUT_PATH = resolve('rates/changelog/index.html');
const readUtf8 = (filePath) => readFileSync(filePath, 'utf8'); // eslint-disable-line security/detect-non-literal-fs-filename -- fixed repo rate-table path
const ratesData = JSON.parse(readUtf8(RATES_JSON));

test('formatting helpers handle dates, dollars, entities and source hosts', () => {
  assert.equal(escapeText('A & B <"c"> \'d\''), 'A &amp; B &lt;&quot;c&quot;&gt; &#39;d&#39;');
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
  assert.equal(changes.length, 69);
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
  const iit = changes.find((c) => c.table === 'individual-income-tax-resident' && c.effectiveIso === '2026-07-01');
  assert.match(iit.before, /^0% \(\$0 to \$18,200\); 16% \(\$18,201 to \$45,000\)/);
  assert.match(iit.after, /^0% \(\$0 to \$18,200\); 15% \(\$18,201 to \$45,000\)/);
  const medicare = changes.find((c) => c.table === 'individual-income-tax-medicare' && c.effectiveIso === '2025-07-01');
  assert.equal(medicare.before, '$27,222 to $34,027 (2024-25)');
  assert.equal(medicare.after, '$28,011 to $35,013 (2025-26)');
  const study = changes.find((c) => c.table === 'study-loan-repayment' && c.effectiveIso === '2026-07-01');
  assert.equal(study.before, '$67,000 (marginal system) (2025-26)');
  assert.equal(study.after, '$69,528 (marginal system) (2026-27)');
  const gic = changes.find((c) => c.table === 'general-interest-charge' && c.effectiveIso === '2026-10-01');
  assert.equal(gic.before, '11.43%');
  assert.equal(gic.after, '11.51%');
  const gic2027 = changes.find((c) => c.table === 'general-interest-charge' && c.effectiveIso === '2027-01-01');
  assert.equal(gic2027.before, '11.51%');
  assert.equal(gic2027.after, '11.93%');
});

test('extractSingleSchedules covers FBT, PAYG and all 8 transfer duty jurisdictions', () => {
  const single = extractSingleSchedules(ratesData);
  assert.equal(single.fbt.rate, '47%');
  assert.equal(single.payg.appliesFrom, '2026-07-01');
  assert.equal(single.transferDuty.length, 8);
  const act = single.transferDuty.find((d) => d.jurisdiction === 'Australian Capital Territory');
  assert.equal(act.topRate, '6.4% marginal ($1,000,001 to $1,455,000); 4.54% flat over $1,455,000');
  const custom = {
    checks: [{ checked_at: '2026-11-10' }, { checked_at: '2026-11-17' }, { checked_at: '2026-11-12' }],
    tables: [
      ...ratesData.tables.filter((t) => t.table !== 'transfer-duty'),
      {
        table: 'transfer-duty',
        rows: [
          { jurisdiction: 'AU-XX', in_force_from: '2026-07-01', value_over: '0', value_to: '100', rate_percent: '5', rule: 'excess', source_url: 'https://example.org/a', checked_at: '2026-11-10' },
          { jurisdiction: 'AU-XX', in_force_from: '2026-07-02', value_over: '100', value_to: '200', rate_percent: '3', rule: 'excess', source_url: 'https://example.org/b', checked_at: '2026-11-12' },
          { jurisdiction: 'AU-XX', in_force_from: '2026-07-02', value_over: '200', value_to: '300', rate_percent: '2', rule: 'excess', source_url: 'https://example.org/c', checked_at: '2026-11-15' },
          { jurisdiction: 'AU-XX', in_force_from: '2025-07-01', value_over: '300', value_to: '500', rate_percent: '1', rule: 'excess', source_url: 'https://example.org/d', checked_at: '2026-11-20' },
        ],
      },
    ],
  };
  assert.equal(extractSingleSchedules(custom).transferDuty.at(0).jurisdiction, 'AU-XX');
  assert.equal(extractSingleSchedules(custom).transferDuty.at(0).topRate, '5%');
  assert.equal(extractSingleSchedules(custom).transferDuty.at(0).inForceFrom, '2026-07-02');
  assert.equal(extractSingleSchedules(custom).transferDuty.at(0).checkedAt, '2026-11-15');
  assert.match(renderRatesChangelogHtml(custom), /datetime="2026-11-17"/);
});

test('later source checks leave editorial dates intact and the CSV count includes announced measures', () => {
  const html = renderRatesChangelogHtml({
    checks: [{ checked_at: '2027-01-03' }],
    tables: [...ratesData.tables, { table: 'extra-rate', rows: [] }],
  });
  assert.ok(html.includes('Published <time datetime="2026-12-07">7 December 2026</time>'));
  assert.ok(html.includes('Last reviewed <time datetime="2026-12-15">15 December 2026</time>'));
  assert.ok(html.includes('Latest rate-table source check <time datetime="2027-01-03">3 January 2027</time>'));
  assert.ok(html.includes('"datePublished": "2026-12-07"'));
  assert.ok(html.includes('"dateModified": "2026-12-15"'));
  assert.ok(html.includes('13 CSVs: 12 enacted rate tables and 1 announced-measures table'));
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

test('extractYearPinnedSummary covers all 6 income-year tables and falls back to slug', () => {
  const summary = extractYearPinnedSummary(ratesData);
  assert.deepEqual(
    summary.map((s) => s.table),
    [
      'car-limit',
      'cents-per-kilometre',
      'div7a-benchmark-rate',
      'individual-income-tax',
      'maximum-contribution-base',
      'study-loan-repayment',
    ],
  );
  assert.equal(summary.reduce((n, s) => n + s.years.length, 0), 40);
  const custom = {
    tables: [
      {
        table: 'custom-table',
        csv: 'https://duguid.com.au/rates/custom-table/custom-table.csv',
        rows: [{ income_year: '2026-27' }],
      },
    ],
  };
  assert.equal(extractYearPinnedSummary(custom).at(0).label, 'custom-table');
});

test('runCli supports --write, --check, missing/stale CSVs, drift and invalid usage', () => {
  const root = resolve('.');
  const summary = extractYearPinnedSummary(ratesData);
  const store = new Map([[RATES_JSON, JSON.stringify(ratesData)]]);
  const dirs = new Map();
  for (const entry of summary) {
    const srcPath = resolve(root, entry.sourceRel);
    store.set(srcPath, readUtf8(srcPath));
    dirs.set(resolve(root, 'rates', entry.table), [entry.sourceRel.split('/').at(-1)]);
  }
  const target = 'memory/rates-changelog.out';
  const created = [];
  const io = {
    mkdirSync: (p) => { created.push(p); },
    readdirSync: (p) => dirs.get(p) ?? [],
    readFileSync: (p) => {
      if (!store.has(p)) throw new Error('ENOENT');
      return store.get(p);
    },
    writeFileSync: (p, data) => {
      store.set(p, data);
      const dir = resolve(p, '..');
      const name = p.split(/[\\/]/).at(-1);
      if (dirs.has(dir) && !dirs.get(dir).includes(name)) dirs.get(dir).push(name);
    },
  };
  const paths = { ratesJson: RATES_JSON, outputPath: target, root };
  assert.equal(runCli(['--bad'], paths, io).status, 2);
  assert.equal(runCli(['--check'], paths, io).status, 1);
  assert.equal(runCli(['--write'], paths, io).status, 0);
  assert.ok(created.length > 1);
  assert.equal(runCli(['--check'], paths, io).status, 0);
  store.set(target, 'stale\n');
  assert.equal(runCli(['--check'], paths, io).status, 1);
  store.set(target, renderRatesChangelogHtml(ratesData));
  const firstCsv = resolve(root, 'rates/car-limit/car-limit-2026-27.csv');
  const firstCsvContent = store.get(firstCsv);
  store.delete(firstCsv);
  assert.equal(runCli(['--check'], paths, io).status, 1);
  store.set(firstCsv, 'stale\n');
  assert.equal(runCli(['--check'], paths, io).status, 1);
  store.set(firstCsv, firstCsvContent);
  dirs.get(resolve(root, 'rates/car-limit')).push('car-limit-1999-00.csv');
  assert.equal(runCli(['--check'], paths, io).status, 1);
});

test('committed rates/changelog/index.html and all 40 year-pinned CSVs match deterministic output with 0 CRLF bytes', () => {
  const result = runCli(['--check'], { ratesJson: RATES_JSON, outputPath: OUTPUT_PATH });
  assert.equal(result.status, 0, result.message);
  const committed = readUtf8(OUTPUT_PATH);
  assert.equal(committed.includes('\r'), false);
  assert.equal(committed, renderRatesChangelogHtml(ratesData));
  const yearCsvs = buildYearPinnedCsvs(ratesData);
  assert.equal(yearCsvs.length, 40);
  for (const file of yearCsvs) {
    const disk = readUtf8(resolve(file.relPath));
    assert.equal(disk.includes('\r'), false, file.relPath);
    assert.equal(disk, file.content, file.relPath);
    const sourceLines = readUtf8(resolve(file.sourceRel)).replaceAll('\r\n', '\n').trimEnd().split('\n');
    const expectedRows = sourceLines.slice(1).filter((line) => line.startsWith(`${file.year},`));
    assert.equal(disk, `${sourceLines[0]}\n${expectedRows.join('\n')}\n`, file.relPath);
    assert.ok(committed.includes(`href="${file.href}"`), `changelog missing link to ${file.href}`);
  }
});
