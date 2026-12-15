// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Advisory only. Historical calculators legitimately stop before the target year.
// Run node scripts/income-year-review.mjs [YYYY-MM-DD] before changing any year limits.
import { readdirSync, readFileSync } from 'node:fs';
import { GLOBAL_INCOME_YEARS, isValidIsoDate } from '../assets/calculator-state.mjs';
import { BUSINESS_DAYS_COVERAGE } from '../assets/business-days.mjs';
import { GIC_PUBLISHED_THROUGH } from '../assets/business-core.mjs';

const today = process.argv[2] ?? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Australia/Sydney' }).format(new Date());
if (!isValidIsoDate(today) || process.argv.length > 3) throw new Error('Expected one optional date in YYYY-MM-DD format.');
const horizon = new Date(Date.parse(today) + 60 * 86400000).toISOString().slice(0, 10);
const first = Number(horizon.slice(0, 4)) - (horizon.slice(5) < '07-01' ? 1 : 0);
const year = `${first}-${String(first + 1).slice(-2)}`;
const assets = new URL('../assets/', import.meta.url);
const forms = new URL('../_includes/calculators/', import.meta.url);
const read = (folder, name) => readFileSync(new URL(name, folder), 'utf8');

const report = {
  asOf: today, horizon, year,
  sharedYearAvailable: GLOBAL_INCOME_YEARS.includes(year),
  businessDaysThrough: BUSINESS_DAYS_COVERAGE.until,
  interestThrough: GIC_PUBLISHED_THROUGH,
  reviewYearLists: [],
  reviewYearLiterals: [],
  reviewYearChoices: [],
  reviewDateLimits: [],
};
for (const file of readdirSync(assets).sort()) {
  if (!file.endsWith('.mjs') || file === 'calculator-state.mjs' || file.startsWith('webmcp-')) continue;
  const source = read(assets, file);
  const names = [...source.matchAll(/^export const (\w+_YEARS)\s*=/gm)].map(match => match[1]);
  if (names.length) {
    const engine = await import(new URL(file, assets));
    for (const name of names) {
      const values = engine[name];
      if (Array.isArray(values) && !values.includes(year)) report.reviewYearLists.push({ file, name });
    }
  } else if (/\b20\d\d-\d\d\b(?!-)/.test(source) && !source.includes(year)) {
    // A mention is a maintenance lead only. It cannot certify an engine's coverage.
    report.reviewYearLiterals.push(file);
  }
}
for (const file of readdirSync(forms).sort()) {
  if (!file.endsWith('.html')) continue;
  const source = read(forms, file);
  const choices = new Set();
  for (const [tag] of source.matchAll(/<select\b[^>]*>[\s\S]*?<\/select>|<input\b[^>]*>/g)) {
    if (/\bname="year"/.test(tag)) {
      for (const [, value] of tag.matchAll(/\bvalue="(\d{4}-\d{2})"/g)) choices.add(value);
    }
    const until = tag.match(/\bmax="(\d{4}-\d\d-\d\d)"/)?.[1];
    if (until && until < horizon) report.reviewDateLimits.push({ file, field: tag.match(/\bname="([^"]+)"/)?.[1], until });
  }
  if (choices.size && !choices.has(year)) report.reviewYearChoices.push(file);
}
console.log(JSON.stringify(report, null, 2));
