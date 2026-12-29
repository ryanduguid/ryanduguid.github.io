// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { number } from './money.mjs';

// Business days between 2 dates, or N business days on or back, with weekends and public holidays
// skipped. The holidays are this site's table in _data/payday_super_business_days.json: each public
// holiday that applies throughout a state or territory, which each government's own page, read
// 18 November 2026, confirms for 2026 and 2027. A state's count also skips the 2 holidays that table
// leaves out because a local day can replace them: Melbourne Cup Day (Business Victoria, 2026 and
// 2027 pages) and Western Australia's King's Birthday (WA Government public holidays page, last
// updated 5 November 2026). Victoria's 1 October 2027 holiday follows Gazette S 229 and the AFL fixture.
// For 'any', the 2026 dates of those 2 holidays and the 2026 Christmas Eve and New Year's Eve part-day
// holidays count as business days and the result flags them: the Payday Super table leaves all 4
// unresolved, whilst the ATO's lodgment and payment tables (3 August 2026 to 14 June 2027, read
// 6 December 2026) list all 4 as holidays that move tax due dates. The same 4 holidays in 2027 count and are
// flagged the same way, but those tables stop before all 4.

/** @typedef {{date: string, name: string, jurisdictions: string[]}} Holiday
 * @typedef {'count' | 'add' | 'subtract'} BusinessDaysMode
 * @typedef {{mode: BusinessDaysMode, place: string, start: string, end: string, count: string}} BusinessDaysQuestion */

/** The table's codes and the names the page uses. */
export const BUSINESS_DAY_PLACES = { ACT: 'Australian Capital Territory', NSW: 'New South Wales', NT: 'Northern Territory',
  QLD: 'Queensland', SA: 'South Australia', TAS: 'Tasmania', VIC: 'Victoria', WA: 'Western Australia' };
/** The first and last day this page counts. */
export const BUSINESS_DAYS_COVERAGE = { from: '2026-01-01', until: '2027-12-31' };
/** @type {Holiday[]} */
export const STATE_ONLY_HOLIDAYS = [
  { date: '2026-09-28', name: 'King’s Birthday', jurisdictions: ['WA'] },
  { date: '2026-11-03', name: 'Melbourne Cup Day', jurisdictions: ['VIC'] },
  { date: '2027-09-27', name: 'King’s Birthday', jurisdictions: ['WA'] },
  { date: '2027-11-02', name: 'Melbourne Cup Day', jurisdictions: ['VIC'] },
];
/** The 4 2026 weekdays whose status is unresolved in Payday Super and listed by the ATO due-date tables. @type {Holiday[]} */
export const UNRESOLVED_ATO_2026_HOLIDAYS = [
  STATE_ONLY_HOLIDAYS[0],
  STATE_ONLY_HOLIDAYS[1],
  { date: '2026-12-24', name: 'Christmas Eve evening', jurisdictions: ['NT', 'QLD', 'SA'] },
  { date: '2026-12-31', name: 'New Year’s Eve evening', jurisdictions: ['NT', 'SA'] },
];
/** The same 4 holidays in 2027, all on weekdays. @type {Holiday[]} */
const FLAGGED_2027_HOLIDAYS = [
  STATE_ONLY_HOLIDAYS[2],
  STATE_ONLY_HOLIDAYS[3],
  { ...UNRESOLVED_ATO_2026_HOLIDAYS[2], date: '2027-12-24' },
  { ...UNRESOLVED_ATO_2026_HOLIDAYS[3], date: '2027-12-31' },
];

/** The holidays as the form carries them: the table's rows as JSON, of which the provisional ones,
 * not yet confirmed, are left out. @param {string} text @returns {Holiday[]} */
export function parseHolidays(text) {
  /** @type {(Holiday & {provisional: boolean})[]} */
  let rows;
  try { rows = JSON.parse(text); } catch { throw new Error('The public holiday table is not usable.'); }
  const usable = Array.isArray(rows) && rows.every((row) => /^\d{4}-\d{2}-\d{2}$/.test(row?.date) && typeof row.name === 'string'
    && Array.isArray(row.jurisdictions) && typeof row.provisional === 'boolean');
  if (!usable) throw new Error('The public holiday table is not usable.');
  return rows.filter((row) => !row.provisional).map(({ date, name, jurisdictions }) => ({ date, name, jurisdictions }));
}

const DAY = 86400000;
/** @param {string} iso */
const toDay = (iso) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / DAY;
/** @param {number} day */
const toIso = (day) => new Date(day * DAY).toISOString().slice(0, 10);
/** @type {Intl.DateTimeFormat | undefined} */
let dateFormat;
/** @param {string} iso */
function longDate(iso) {
  dateFormat ??= new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  return dateFormat.format(toDay(iso) * DAY);
}

/** A calendar date as YYYY-MM-DD. @param {string} value @param {string} label */
function dateOf(value, label) {
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(value ?? '') && toIso(toDay(value)) === value;
  if (!valid) throw new Error(`Enter the ${label} as a date.`);
  return toDay(value);
}

/** Business days counted after the start up to and including the end, or the date a number of
 * business days after or before the start, where a business day is not a Saturday, a Sunday or a
 * public holiday in the place: one state or territory, or 'any' for a holiday throughout any of them.
 * @param {BusinessDaysQuestion} question @param {Holiday[]} holidays */
export function businessDays(question, holidays) {
  const { mode, place } = question;
  if (!['count', 'add', 'subtract'].includes(mode)) throw new Error('Choose what to work out.');
  if (place !== 'any' && !Object.hasOwn(BUSINESS_DAY_PLACES, place)) throw new Error('Choose a state or territory.');
  if (!Array.isArray(holidays) || holidays.some(row => typeof row?.name !== 'string' || !row.name.trim()
      || !Array.isArray(row.jurisdictions))) throw new Error('The public holiday table is not usable.');
  const rows = place === 'any' ? holidays : [...holidays, ...STATE_ONLY_HOLIDAYS].filter((row) => row.jurisdictions.includes(place));
  const byDay = new Map();
  for (const { date, name } of rows) {
    const day = typeof date === 'string' ? toDay(date) : NaN;
    // Date.UTC normalises impossible dates. Only an exact date can match a day in the count.
    if (Number.isFinite(day) && toIso(day) === date && !byDay.has(day)) byDay.set(day, { date, name });
  }
  const [from, until] = [toDay(BUSINESS_DAYS_COVERAGE.from), toDay(BUSINESS_DAYS_COVERAGE.until)];
  const covered = (/** @type {number} */ day) => {
    if (day < from || day > until) {
      throw new Error(`This page has public holidays from ${longDate(toIso(from))} to ${longDate(toIso(until))}${place === 'any' ? ' for any state or territory' : ` for ${BUSINESS_DAY_PLACES[/** @type {keyof typeof BUSINESS_DAY_PLACES} */ (place)]}`}; choose dates in that range.`);
    }
    return day;
  };
  /** @type {{date: string, name: string}[]} */
  const skipped = [];
  const business = (/** @type {number} */ day) => {
    const weekday = (day + 4) % 7; // Day 0 was a Thursday.
    if (weekday === 0 || weekday === 6) return false;
    const holiday = byDay.get(day);
    if (!holiday) return true;
    skipped.push(holiday);
    return false;
  };
  const start = covered(dateOf(question.start, 'start date'));
  if (mode === 'count') {
    const end = covered(dateOf(question.end, 'end date'));
    if (end < start) throw new Error('The end date must not be before the start date.');
    let days = 0;
    for (let day = start + 1; day <= end; day += 1) days += business(day) ? 1 : 0;
    return { days, date: null, skipped };
  }
  const wanted = number(question.count, { min: 1, max: 500, integer: true });
  const step = mode === 'add' ? 1 : -1;
  let day = start;
  for (let found = 0; found < wanted;) {
    day = covered(day + step);
    found += business(day) ? 1 : 0;
  }
  return { days: wanted, date: toIso(day), skipped: step < 0 ? skipped.reverse() : skipped };
}

/** The page's result: its inputs sentence, labelled rows and note.
 * @param {BusinessDaysQuestion} question @param {Holiday[]} holidays */
export function businessDaysResult(question, holidays) {
  const r = businessDays(question, holidays);
  const where = question.place === 'any' ? 'any state or territory'
    : BUSINESS_DAY_PLACES[/** @type {keyof typeof BUSINESS_DAY_PLACES} */ (question.place)];
  const plural = (/** @type {number} */ n) => `${n} business day${n === 1 ? '' : 's'}`;
  const skippedText = r.skipped.length ? r.skipped.map(({ date, name }) => `${longDate(date)} (${name.replaceAll('; ', ' / ')})`).join(', ') : 'none';
  const rows = question.mode === 'count'
    ? [['Business days after the start, to and including the end', String(r.days)]]
    : [[`${plural(r.days)} ${question.mode === 'add' ? 'after' : 'before'} the start`, longDate(/** @type {string} */ (r.date))]];
  rows.push(['Weekday public holidays skipped', skippedText]);
  // 'any' counts the 4 2026 dates the Payday Super table leaves unresolved, and the same holidays in 2027.
  const counted = (/** @type {string} */ date) => (question.mode === 'subtract' ? /** @type {string} */ (r.date) <= date && date < question.start
    : question.start < date && date <= (r.date ?? question.end));
  const unresolved = question.place === 'any'
    ? [...UNRESOLVED_ATO_2026_HOLIDAYS, ...FLAGGED_2027_HOLIDAYS].filter(({ date }) => counted(date)) : [];
  if (unresolved.length) {
    rows.push(['Counted as business days, status unresolved', unresolved.map(({ date, name, jurisdictions }) =>
      `${longDate(date)} (${name}, ${jurisdictions.join(', ')})`).join(', ')]);
  }
  return { inputs: `${where}, start ${longDate(question.start)}, ${question.mode === 'count' ? `end ${longDate(question.end)}`
    : `${plural(Number(question.count))} ${question.mode === 'add' ? 'on' : 'back'}`}`, rows, principal: 0,
  note: question.place === 'any' ? 'A public holiday throughout any one state or territory is skipped, matching the confirmed Payday Super list. '
    + 'That table leaves 28 September 2026 (WA King’s Birthday), 3 November 2026 (Melbourne Cup Day) and the part-day evenings of 24 December 2026 (Christmas Eve) and 31 December 2026 (New Year’s Eve) unresolved; '
    + 'this count treats all 4 as business days, whereas the ATO’s lodgment and payment tables (3 August 2026 to 14 June 2027) list them as holidays that move tax due dates (the ATO’s 25 September 2026 entry is internally inconsistent: it lists 28 September as the next business day, whilst the next row lists 28 September as WA King’s Birthday and gives 29 September as the next business day). '
    + 'The count also treats the same 4 holidays in 2027 as business days: 27 September and 2 November, because a local day can replace each in part of its state, and 24 and 31 December, because each starts in the evening; the ATO’s tables stop before all 4 dates'
    : 'Part-day and regional holidays count as business days; where a local day replaces Melbourne Cup Day or the WA King’s Birthday, the state date is still skipped. '
      + 'For ATO tax lodgment and payment due dates, check the ATO’s national list on the BAS due dates page, which counts whole-of-state holidays across Australia plus the 4 ATO-listed 2026 dates' };
}
