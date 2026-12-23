// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Super for the June 2026 quarter paid in July 2026 (Income Tax (Transitional Provisions) Act 1997 s 291-25) on the
// concessional catch-up and Division 293 pages: the Act's example, each edge, the engine's figures, the forms and the tools.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { concessionalCatchUp } from '../assets/concessional-catch-up.mjs';
import { division293Tax } from '../assets/division-293.mjs';
import { engines, individualResult } from '../assets/individual-tax-results.mjs';
import { individualTaxTools } from '../assets/webmcp-tools.mjs';
import { aud, formReader, readCalculatorInclude } from './form-fields.mjs';

const fixture = createRequire(import.meta.url)('./june-quarter-super-engine-differential.json');
const EARLIER = [['2021-22', '27500'], ['2022-23', '27500'], ['2023-24', '27500'], ['2024-25', '30000'], ['2025-26', '30000']]
  .map(([year, contributions]) => ({ year, contributions }));
const catchUp = (given) => concessionalCatchUp({ year: '2026-27', balance: '600000', concessional: '40000', definedBenefit: false,
  earlier: EARLIER, ...given });
const d293 = (given) => division293Tax({ year: '2026-27', interests: 'accumulation', taxable: '300000', fringe: '0', losses: '0', trust: '0',
  fhss: '0', lumpSum: '0', concessional: '40000', unused: '0', balanceUnder: false, ...given });

test('the Act’s example: $7,500 of $10,000 is left out of $40,000, so nothing is over the $32,500 cap', () => {
  assert.equal(catchUp({}).excess, 7500);
  const r = catchUp({ juneQuarter: '10000' });
  assert.deepEqual([r.disregarded, r.counted, r.excess, r.remaining, r.countedWithProposal], [7500, 32500, 0, 0, null]);
  // $1 less than the excess leaves $1 of it, and nothing is left out below the cap.
  assert.deepEqual([catchUp({ juneQuarter: '7499' }).excess, catchUp({ juneQuarter: '7500' }).excess, catchUp({ juneQuarter: '7501' }).disregarded], [1, 0, 7500]);
  assert.deepEqual([catchUp({ concessional: '32500', juneQuarter: '5000' }).disregarded, catchUp({ juneQuarter: '0' }).disregarded], [0, undefined]);
});

test('qualifying super not yet left out makes room for a further contribution, to the cent', () => {
  const earlier = EARLIER.with(4, { year: '2025-26', contributions: '25000' }); // $5,000 unused
  for (const [concessional, balance, room] of [['40000', '600000', 2500], ['30000', '600000', 12500], ['40000', '450000', 7500], ['45000', '600000', 0]]) {
    const r = catchUp({ concessional, balance, earlier, juneQuarter: '10000' });
    assert.equal(r.furtherBeforeExcess, room, concessional);
    const more = (proposed) => catchUp({ concessional, balance, earlier, juneQuarter: '10000', proposed: proposed.toFixed(2) });
    assert.deepEqual([more(room).excessWithProposal, more(room + 0.01).excessWithProposal], concessional === '45000' ? [2500, 2500.01] : [0, 0.01]);
  }
  assert.deepEqual([catchUp({ concessional: '30000' }).furtherBeforeExcess, catchUp({ concessional: '30000', juneQuarter: '10000', proposed: '12500' }).disregardedWithProposal], [undefined, 10000]);
});

test('Division 293 taxes the amount left out of the cap: 15% of $40,000 and not of $32,500', () => {
  assert.deepEqual([d293({}).low, d293({}).tax], [32500, 4875]);
  const r = d293({ juneQuarter: '10000' });
  assert.deepEqual([r.disregarded, r.excess, r.low, r.tax], [7500, 0, 40000, 6000]);
  // Unused cap covers only what the relief leaves over the cap.
  const both = d293({ juneQuarter: '5000', unused: '9000', balanceUnder: true });
  assert.deepEqual([both.disregarded, both.carried, both.excess, both.low], [5000, 2500, 0, 40000]);
});

test('the relief is refused for another year and for more than the contributions', () => {
  for (const work of [(x) => d293(x), (x) => catchUp({ earlier: [{ year: '2020-21', contributions: '25000' }, ...EARLIER.slice(0, 4)], ...x })]) {
    assert.throws(() => work({ year: '2025-26', juneQuarter: '1' }), /for 2026-27 only \(section 291-25/);
  }
  for (const work of [d293, catchUp]) assert.throws(() => work({ juneQuarter: '40000.01' }), /cannot be more than them/);
  assert.throws(() => catchUp({ juneQuarter: 'x' }), /^Error: Super for the June 2026 quarter paid in July 2026: /);
});

test('the catch-up agrees with the australian-accounting engine on every relief case', () => {
  assert.match(fixture.engine, /australian-tax-calculators\/v2\.3\.1/);
  assert.deepEqual([fixture.cases.length, fixture.cases.filter((c) => c.refused).length], [162, 5]);
  for (const { source, call, amounts, applied, refused } of fixture.cases) {
    if (refused) {
      assert.throws(() => concessionalCatchUp(call), Error, `${source}: the engine refused, ${refused}`);
      continue;
    }
    const r = concessionalCatchUp(call);
    const worked = new Map(Object.entries(r));
    assert.deepEqual(Object.fromEntries(Object.keys(amounts).map((key) => [key, worked.get(key).toFixed(2)])), amounts, source);
    assert.deepEqual(Object.fromEntries(Object.entries(r.applied).map(([year, value]) => [year, value.toFixed(2)])), applied, source);
  }
});

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'); // eslint-disable-line security/detect-non-literal-fs-filename -- fixed paths in this file
const show = (calculator, fields) => individualResult(calculator, formReader(readCalculatorInclude(calculator, read), fields), aud);
const row = (r, label) => r.rows.find(([name]) => name === label)?.[1];

test('the catch-up form shows what is left out, and asks for it when 2026-27 is over the cap', () => {
  const fields = { year: '2026-27', balance: '600000', concessional: '40000', 'contributions-2024-25': '30000', 'contributions-2025-26': '30000' };
  const without = show('concessional-catch-up', fields);
  assert.equal(row(without, 'Contributions that count towards the cap'), undefined);
  assert.match(without.note, /paid super for the June 2026 quarter between 1 and 28 July 2026, enter it/);
  const r = show('concessional-catch-up', { ...fields, 'june-quarter': '10000', proposed: '1000' });
  assert.deepEqual([r.rows.at(r.principal)[0], row(r, 'June 2026 quarter super left out of the cap'), row(r, 'Contributions that count towards the cap'),
    row(r, 'Excess concessional contributions'), row(r, 'Contributions with the proposed one'), row(r, 'Of those, contributions that count towards the cap')],
  ['Concessional cap available', '$7,500.00', '$32,500.00', '$0.00', '$41,000.00', '$32,500.00']);
  assert.match(r.inputs, /contributions \$40,000\.00, June 2026 quarter super paid in July \$10,000\.00, proposed/);
  assert.match(r.note, /Section 291-25 .* before any unused cap applies/);
  assert.doesNotMatch(r.note, /enter it/);
  assert.match(show('concessional-catch-up', { ...fields, 'june-quarter': '10000' }).note, /so \$2,500\.00 more could go in with no excess/);
  // An answer of 0 is an answer.
  assert.doesNotMatch(show('concessional-catch-up', { ...fields, 'june-quarter': '0' }).note, /enter it|more could go in/);
  assert.doesNotMatch(show('division-293', { year: '2026-27', taxable: '300000', concessional: '40000', 'june-quarter': '0' }).note, /enter it/);
  // Under the cap there is nothing to leave out or to ask for, and another year ignores the hidden field.
  assert.doesNotMatch(show('concessional-catch-up', { ...fields, concessional: '32500' }).note, /June 2026/);
  assert.match(show('concessional-catch-up', { ...fields, concessional: '32500', proposed: '1000' }).note, /June 2026 quarter between 1 and 28 July 2026, enter it/);
  // Relief that only the proposed contribution brings is explained too.
  assert.match(show('concessional-catch-up', { ...fields, concessional: '30000', 'june-quarter': '10000', proposed: '5000' }).note, /Section 291-25/);
  assert.doesNotMatch(show('concessional-catch-up', { 'june-quarter': '10000' }).inputs, /June 2026/);
});

test('the Division 293 form says the amount left out still counts, and asks for it when 2026-27 is over the cap', () => {
  const fields = { year: '2026-27', taxable: '300000', concessional: '40000' };
  assert.match(show('division-293', fields).note, /paid super for the June 2026 quarter between 1 and 28 July 2026, enter it/);
  const r = show('division-293', { ...fields, 'june-quarter': '10000' });
  assert.deepEqual([row(r, 'June 2026 quarter super left out of the cap'), r.rows.at(r.principal)], ['$7,500.00', ['Division 293 tax at 15%', '$6,000.00']]);
  assert.match(r.inputs, /contributions \$40,000\.00, June 2026 quarter super paid in July \$10,000\.00, unused/);
  assert.match(r.note, /The \$7,500\.00 left out of the cap .* still counts it because the fund is taxed on it \(section 293-30\)/);
  assert.doesNotMatch(show('division-293', { ...fields, year: '2025-26', 'june-quarter': '10000' }).note, /June 2026/);
});

test('both tools take the June quarter amount and give what is left out', async () => {
  const individual = individualTaxTools(engines);
  const june = { juneQuarterSuperPaidInJuly2026: '10000' };
  const cap = { incomeYear: '2026-27', totalSuperBalance: '600000', concessionalContributions: '40000', earlierYears: EARLIER };
  const [a, b] = [await individual['concessional-catch-up'].execute(cap), await individual['concessional-catch-up'].execute({ ...cap, ...june })];
  assert.deepEqual([a.juneQuarterSuperLeftOut, a.excessConcessionalContributions, b.juneQuarterSuperLeftOut, b.excessConcessionalContributions],
    ['0.00', '7500.00', '7500.00', '0.00']);
  // $42,500 less $10,000 is the $32,500 cap, so $2,500 more fits, and $1,000 more is left out as well.
  const more = await individual['concessional-catch-up'].execute({ ...cap, ...june, proposedContribution: '1000' });
  assert.deepEqual([more.juneQuarterSuperLeftOutWithProposal, more.furtherContributionBeforeExcess], ['8500.00', '2500.00']);
  const tax = { incomeYear: '2026-27', accumulationOnly: true, taxableIncome: 300000, concessionalContributions: '40000' };
  const [c, d] = [await individual['division-293'].execute(tax), await individual['division-293'].execute({ ...tax, ...june })];
  assert.deepEqual([c.juneQuarterSuperLeftOut, c.division293Tax, d.juneQuarterSuperLeftOut, d.division293Tax], ['0.00', '4875.00', '7500.00', '6000.00']);
});
