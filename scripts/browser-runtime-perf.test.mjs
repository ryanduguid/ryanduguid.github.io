// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { payrollTaxGroup } from '../assets/payroll-tax-group.mjs';
import { SYNONYMS, flatten, fold, search } from '../assets/depreciation-rates.mjs';
import { depreciationTools as coreDepreciationTools, levyTools as coreLevyTools, ozzitTools as coreOzzitTools } from '../assets/webmcp-core.mjs';
import { depreciationTools } from '../assets/webmcp-depreciation.mjs';
import { levyTools } from '../assets/webmcp-levy.mjs';
import { ozzitTools } from '../assets/webmcp-ozzit.mjs';

const data = JSON.parse(
  readFileSync(new URL('../tools/depreciation-rates/effective-life.json', import.meta.url), 'utf8'),
);
const entries = flatten(data);

/** @param {number} depth @param {string} lowerPct */
function diamondCall(depth, lowerPct) {
  const persons = [{ id: 'top', taxable_wages: '100000.00', interstate_wages: '0.00', carries_on_business: true }];
  const voting = [];
  for (let i = 0; i < depth; i += 1) {
    const a = `a${i}`;
    const b = `b${i}`;
    const m = `m${i}`;
    persons.push(
      { id: a, taxable_wages: '100000.00', interstate_wages: '0.00', carries_on_business: true },
      { id: b, taxable_wages: '100000.00', interstate_wages: '0.00', carries_on_business: true },
      { id: m, taxable_wages: '100000.00', interstate_wages: '0.00', carries_on_business: true },
    );
    const prev = i === 0 ? 'top' : `m${i - 1}`;
    voting.push(
      { holders: [prev], corporation: a, percent: '60' },
      { holders: [prev], corporation: b, percent: '60' },
      { holders: [a], corporation: m, percent: lowerPct },
      { holders: [b], corporation: m, percent: lowerPct },
    );
  }
  return {
    jurisdiction: 'nsw',
    employer: 'top',
    persons,
    voting_interests: voting,
    employed_all_year: true,
    year: '2026-27',
    scope_confirmed: true,
  };
}

test('payroll-tax-group handles deep diamond voting DAGs without exponential blowup', () => {
  for (const depth of [14, 16, 25]) {
    const under = payrollTaxGroup(diamondCall(depth, '40'));
    assert.deepEqual(under.group, ['top', 'a0', 'b0']);

    const over = payrollTaxGroup(diamondCall(depth, '45'));
    assert.equal(over.group.length, 3 * depth + 1);
    assert.equal(over.amounts.taxable_wages, `${(3 * depth + 1) * 100000}.00`);
  }
});

test('payroll-tax-group keeps exact rational boundary around 50% indirect voting interest', () => {
  const base = {
    jurisdiction: 'nsw',
    employer: 'top',
    persons: ['top', 'a', 'b', 'target'].map((id) => ({
      id, taxable_wages: '100000.00', interstate_wages: '0.00', carries_on_business: true,
    })),
    employed_all_year: true,
    year: '2026-27',
    scope_confirmed: true,
  };
  const exactHalf = payrollTaxGroup({
    ...base,
    voting_interests: [
      { holders: ['top'], corporation: 'a', percent: '100' },
      { holders: ['top'], corporation: 'b', percent: '100' },
      { holders: ['a'], corporation: 'target', percent: '25' },
      { holders: ['b'], corporation: 'target', percent: '25' },
    ],
  });
  assert.deepEqual(exactHalf.group, ['top', 'a', 'b']);

  const justOverHalf = payrollTaxGroup({
    ...base,
    voting_interests: [
      { holders: ['top'], corporation: 'a', percent: '100' },
      { holders: ['top'], corporation: 'b', percent: '100' },
      { holders: ['a'], corporation: 'target', percent: '25' },
      { holders: ['b'], corporation: 'target', percent: '25.01' },
    ],
  });
  assert.deepEqual(justOverHalf.group, ['top', 'a', 'b', 'target']);
});

test('payroll-tax-group preserves cycle errors across self-loops, disconnected cycles and exclusions', () => {
  const make = (ids, voting, exclusions = []) => ({
    jurisdiction: 'nsw',
    employer: ids[0],
    persons: ids.map((id) => ({
      id, taxable_wages: '100000.00', interstate_wages: '0.00', carries_on_business: true,
    })),
    voting_interests: voting,
    exclusions,
    employed_all_year: true,
    year: '2026-27',
    scope_confirmed: true,
  });

  // Self-loop
  assert.throws(
    () => payrollTaxGroup(make(['a', 'b'], [{ holders: ['a'], corporation: 'a', percent: '60' }])),
    (err) => err.code === 'payroll_tax_group.interest_cycle',
  );
  // Disconnected 2-cycle
  assert.throws(
    () => payrollTaxGroup(make(
      ['a', 'b', 'x', 'y'],
      [
        { holders: ['a'], corporation: 'b', percent: '60' },
        { holders: ['x'], corporation: 'y', percent: '60' },
        { holders: ['y'], corporation: 'x', percent: '60' },
      ],
    )),
    (err) => err.code === 'payroll_tax_group.interest_cycle',
  );
  // Cycle broken by excluding an intermediate node
  const broken = payrollTaxGroup(make(
    ['a', 'b', 'x'],
    [
      { holders: ['a'], corporation: 'b', percent: '60' },
      { holders: ['b'], corporation: 'x', percent: '60' },
      { holders: ['x'], corporation: 'b', percent: '60' },
    ],
    ['x'],
  ));
  assert.deepEqual(broken.group, ['a', 'b']);
  assert.deepEqual(broken.excluded, ['x']);
});

test('payroll-tax-group traces joint holders through downstream single-holder diamonds', () => {
  const res = payrollTaxGroup({
    jurisdiction: 'nsw',
    employer: 'top',
    persons: ['h1', 'h2', 'top', 'a', 'b', 'm'].map((id) => ({
      id, taxable_wages: '100000.00', interstate_wages: '0.00', carries_on_business: true,
    })),
    voting_interests: [
      { holders: ['h1', 'h2'], corporation: 'top', percent: '60' },
      { holders: ['top'], corporation: 'a', percent: '60' },
      { holders: ['top'], corporation: 'b', percent: '60' },
      { holders: ['a'], corporation: 'm', percent: '45' },
      { holders: ['b'], corporation: 'm', percent: '45' },
    ],
    employed_all_year: true,
    year: '2026-27',
    scope_confirmed: true,
  });
  assert.deepEqual(res.group, ['h1', 'h2', 'top', 'a', 'b', 'm']);
});

// Brute-force reference search matching the original contract verbatim.
/** @param {string} word */
const refSingular = (word) => {
  if (word.endsWith('sses')) return word.slice(0, -2);
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  return word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word;
};
/** @param {string} word */
const refStem = (word) => {
  const one = refSingular(word);
  const ending = ['ing', 'er', 'ed'].find((end) => one.endsWith(end) && one.length - end.length > 3);
  return ending ? one.slice(0, -ending.length) : one;
};
/** @param {string} text */
const refTerms = (text) => (fold(text).match(/[a-z0-9]+/g) ?? []).map((word) => ({
  word, one: refSingular(word), stem: refStem(word),
}));
/** @param {{word: string, one: string, stem: string}} query @param {{word: string, one: string, stem: string}[]} list */
const refTermScore = (query, list) => {
  let best = 0;
  for (const term of list) {
    if (term.one === query.one) return 4;
    if (term.stem === query.stem) best = Math.max(best, 3);
    else if (term.word.startsWith(query.one)) best = Math.max(best, 2);
    else if (query.one.length > 3 && term.word.includes(query.one)) best = Math.max(best, 1);
  }
  return best;
};
/** @param {typeof entries} pool @param {string} query */
function referenceSearch(pool, query) {
  const wanted = refTerms((fold(query).match(/[a-z0-9]+/g) ?? []).join(' '))
    .filter((term, index, all) => all.findIndex((t) => t.one === term.one) === index)
    .map((term) => {
      const key = [term.word, term.word.replace(/s$/, '')].find((word) => Object.hasOwn(SYNONYMS, word));
      return key ? [refTerms(key), refTerms(SYNONYMS[key])] : [[term]];
    });
  if (!wanted.length) return [];
  const sought = wanted.flat(2);
  const found = [];
  for (const entry of pool) {
    let score = 0;
    for (const ways of wanted) {
      let best = 0;
      for (const way of ways) {
        let sum = 0;
        for (const term of way) {
          const part = refTermScore(term, entry.own) * 5 || refTermScore(term, entry.above) * 3 || refTermScore(term, entry.around);
          sum = part ? sum + part : -1;
          if (sum < 0) break;
        }
        best = Math.max(best, sum);
      }
      if (best <= 0) {
        score = -1;
        break;
      }
      score += best;
    }
    if (score < 0) continue;
    if (sought.some((term) => term.one === entry.own[0]?.one)) score += 2;
    found.push({ entry, score: score * 100 - Math.min(entry.size, 99) });
  }
  return found.sort((a, b) => b.score - a.score || a.entry.id - b.entry.id).map(({ entry }) => entry.id);
}

test('depreciation-rates interns terms and inverted-index search matches brute force across all rows', () => {
  const uniqueTerms = new Set();
  const uniqueAbove = new Set();
  for (const entry of entries) {
    uniqueAbove.add(entry.above);
    for (const term of entry.own) uniqueTerms.add(term);
    for (const term of entry.above) uniqueTerms.add(term);
    for (const term of entry.around) uniqueTerms.add(term);
  }
  assert.ok(uniqueTerms.size < 6000, `Expected interned terms < 6000, got ${uniqueTerms.size}`);
  assert.ok(uniqueAbove.size < entries.length / 4, `Expected shared above arrays, got ${uniqueAbove.size}`);

  const queries = [
    '', '  ,; ', 'car', 'motor vehicle', 'pumps', 'a', 'solar hot water system',
    'air conditioner', 'air conditioning', 'photocopier', 'laptop', 'office furniture',
    'dairy pumps', 'tractor baggage', 'storage battery', 'fridge', 'xyzzy',
    'tv', 'coolroom', 'self-propelled', 'monumental masons’ plant', 'tractor xyzzy',
    'conditioner', 'ute', 'constructor', 'laptop tractor',
  ];
  for (const query of queries) {
    assert.deepEqual(search(entries, query).map((e) => e.id), referenceSearch(entries, query), `Query mismatch: ${query}`);
  }

  const div = data.table_a[0].heading;
  const pool = entries.filter((e) => e.table === 'B' || e.division === div);
  for (const query of ['tractor', 'pumps', 'car', 'a', 'solar']) {
    assert.deepEqual(
      search(entries, query).filter((e) => e.table === 'B' || e.division === div).map((e) => e.id),
      referenceSearch(pool, query),
      `Filtered pool mismatch: ${query}`,
    );
  }

  assert.deepEqual(search([], 'car'), []);

  // Appending to an array invalidates the cached index length.
  const growing = entries.slice(0, 5);
  assert.equal(search(growing, entries[5].own[0].word).some((e) => e.id === entries[5].id),
    referenceSearch(growing, entries[5].own[0].word).includes(entries[5].id));
  growing.push(entries[5]);
  assert.deepEqual(
    search(growing, entries[5].own[0].word).map((e) => e.id),
    referenceSearch(growing, entries[5].own[0].word),
  );
});

test('split WebMCP modules preserve re-exports and drop static dependency on webmcp-core.mjs', () => {
  assert.equal(coreDepreciationTools, depreciationTools);
  assert.equal(coreLevyTools, levyTools);
  assert.equal(coreOzzitTools, ozzitTools);

  for (const rel of [
    '../assets/webmcp-depreciation.mjs',
    '../assets/webmcp-levy.mjs',
    '../assets/webmcp-ozzit.mjs',
    '../assets/webmcp-business.mjs',
    '../assets/webmcp-business-base.mjs',
  ]) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.equal(/webmcp-core\.mjs/.test(src), false, `${rel} must not import webmcp-core.mjs`);
  }
  for (const rel of [
    '../assets/ozzit-tools.mjs',
    '../assets/levy-page.mjs',
    '../assets/depreciation-calculator-page.mjs',
  ]) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.equal(/webmcp-core\.mjs/.test(src), false, `${rel} must not import webmcp-core.mjs`);
  }
});
