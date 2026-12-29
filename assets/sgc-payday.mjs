// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { cents, fieldError, number, ratioCents } from './money.mjs';
// business-core.mjs re-exports this module, so GIC_QUARTERS is read inside functions only.
import { GIC_QUARTERS } from './business-core.mjs';

// The super guarantee charge for one employee, read 18 November 2026:
// - Payday Super, for a payday (QE day) from 1 July 2026: Superannuation Guarantee (Administration)
//   Act 1992, Compilation No. 78 of 1 July 2026 (C2026C00272), https://www.legislation.gov.au/C2004A04402/latest/text,
//   ss 6(1) (business day, usual period, extended usual period, late period), 10A(5) and (6), 16B, 17A,
//   18C, 18D, 19A and 19B; the Superannuation Guarantee (Administration) Regulations 2018, Compilation
//   No. 8 of 1 July 2026, regs 13C and 13D; the Treasury Laws Amendment (Payday Superannuation) Act 2025
//   (No. 57, 2025) Sch 1 items 182 and 186.
// - A quarter ending by 30 June 2026: the Act as in force on the quarter's last day (item 182(3)),
//   read in Compilation No. 77 of 27 March 2026, ss 6(1) (ordinary time earnings), 17, 19, 23, 31, 32
//   and 46; the Regulations' Compilation No. 7 of 18 October 2022, reg 13 (10% a year).
// Which earnings are qualifying earnings, salary or wages or ordinary time earnings, which
// contributions count and when a fund received them are the user's facts: the engine counts them.

/** @typedef {'standard' | 'first' | 'out-of-cycle' | 'exceptional' | 'first-out-of-cycle' | 'out-of-cycle-exceptional'} PaydayTiming */
/** @typedef {{payday: string, timing: PaydayTiming, nextPayday: string, determination: string, earnings: string,
 *   earlier: string, onTime: string, late: string, received: string, assessment: string, assessed: 'yes' | 'no',
 *   disclosure: 'none' | 'lodged', lodged: string, assumedRate: string}} PaydayCharge */
/** `due` is the earliest date in `possible`, which has 1 entry when the due date is settled; `unresolved`
 * holds the holidays that decide between them and `reason` says so, or is empty.
 * @typedef {{due: string, possible: string[], unresolved: string[], reason: string, rule: string}} PaydayDue */
/** The figures after the base shortfall: each is null where it differs between the possible due dates.
 * @typedef {{applied: number | null, final: number | null, businessDays: number | null, daysLate: number | null,
 *   earningsTo: string | null, days: number | null, assumedDays: number | null, notional: number | null,
 *   upliftPercent: number | null, uplift: number | null, charge: number | null}} PaydayFigures */
/** `base` is the SG amount less the on-time amount entered; `withheld` says why there is no charge, or is null.
 * @typedef {PaydayDue & PaydayFigures & {sgAmount: number, base: number, withheld: string | null}} PaydayResult */
/** @typedef {{year: '2022-23' | '2023-24' | '2024-25' | '2025-26', quarter: '1' | '2' | '3' | '4', wages: string,
 *   ote: string, contributions: string, lodged: string}} QuarterCharge */
/** @typedef {{start: string, contributionsDue: string, lodgmentDay: string, payable: string, chargePercent: number,
 *   shortfall: number, days: number, interest: number, administration: number, charge: number}} QuarterResult */

const DAY = 86400000;
/** @param {string} iso */
const dayOf = (iso) => Date.parse(`${iso}T00:00:00Z`) / DAY;
/** @param {number} day */
const isoOf = (day) => new Date(day * DAY).toISOString().slice(0, 10);
/** @param {number} day @returns {string} 'Tuesday 11 August 2026' */
const longDay = (day) => new Date(day * DAY).toLocaleDateString('en-AU',
  { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
/** @param {number} day @returns {string} '11 August 2026' */
const plainDay = (day) => new Date(day * DAY).toLocaleDateString('en-AU',
  { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
/** @param {number} year from 2022 to 2031, where every fourth year is a leap year */
const yearDays = (year) => (year % 4 === 0 ? 366 : 365);

/** A real date as a day number, or NaN. @param {unknown} value */
function realDay(value) {
  const day = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? dayOf(value) : NaN;
  return Number.isInteger(day) && isoOf(day) === value ? day : NaN;
}

/** A date field as a day number, refused unless it is a real date from `from` to `to`.
 * @param {unknown} value @param {string} what @param {string} from @param {string} to */
function dateField(value, what, from, to) {
  const day = realDay(value);
  if (!(day >= dayOf(from) && day <= dayOf(to))) {
    throw new Error(`Enter ${what} from ${plainDay(dayOf(from))} to ${plainDay(dayOf(to))}.`);
  }
  return day;
}

// The site's Payday Super calendar (tools/payday-super/business-days/): the weekdays from
// 1 July 2026 to 31 August 2027 that are a public holiday for the whole of a State, the ACT or
// the NT, so not business days under s 6(1). A Node test holds this list to that page's CSV.
export const CALENDAR_END = '2027-08-31';
export const NON_BUSINESS_WEEKDAYS = ['2026-08-03', '2026-09-25', '2026-10-05', '2026-12-25', '2026-12-28',
  '2027-01-01', '2027-01-26', '2027-03-01', '2027-03-08', '2027-03-26', '2027-03-29', '2027-04-26', '2027-05-03',
  '2027-05-31', '2027-06-07', '2027-06-14', '2027-08-02'];
const HOLIDAYS = new Set(NON_BUSINESS_WEEKDAYS.map(dayOf));
// Weekdays whose s 6(1) status nothing read settles: WA King's Birthday and Melbourne Cup Day 2026,
// which a local holiday replaced in part of the State, and the Christmas Eve and New Year's Eve
// evening holidays. The ATO's lodgment table counts all 4 as holidays. A Node test holds this list
// to the calendar's `unresolved_days`. Each scenario counts a different subset as holidays: number i
// counts UNRESOLVED_DAYS[bit] where i has that bit, so the first counts all 4 as business days.
export const UNRESOLVED_DAYS = ['2026-09-28', '2026-11-03', '2026-12-24', '2026-12-31'];
const UNRESOLVED = UNRESOLVED_DAYS.map(dayOf);
const SCENARIOS = UNRESOLVED.reduce((sets, day) => [...sets, ...sets.map((set) => [...set, day])], [/** @type {number[]} */ ([])]);
/** @param {number} day */
const businessDay = (day) => ![0, 6].includes(new Date(day * DAY).getUTCDay()) && !HOLIDAYS.has(day);

/** The nth business day after `day`; the day itself does not count.
 * @param {number} day @param {number} n @param {number[]} excluded */
function businessDaysAfter(day, n, excluded) {
  for (let found = 0; found < n;) {
    day += 1;
    if (day > dayOf(CALENDAR_END)) {
      throw new Error('That due date falls after 31 August 2027, where the business day calendar ends.');
    }
    if (businessDay(day) && !excluded.includes(day)) found += 1;
  }
  return day;
}

/** The last day the fund can receive an on-time contribution for a payday (QE day): the end of
 * the usual period, 7 business days after it (s 6(1), s 18C(1)(c)(i)), or a longer period in the
 * table in s 18C(2): item 1, the extended usual period of 20 business days, for the first
 * contribution to a fund after the employee starts or the employer stops paying another fund;
 * item 2, for out-of-cycle earnings, the usual period for the next scheduled payday if the
 * employer actually paid regular qualifying earnings that day; item 3, the later of 20 business
 * days after the payday and 20 business days starting the day after an
 * exceptional circumstances determination is made. Item 4 is not applied. Where more than one item
 * applies, the fund has to the end of the latest (s 18C(2); ATO LCR 2026/2 Example 9). Item 3
 * never ends before item 1, so items 1 and 2, and items 2 and 3, are the only pairs to offer.
 * Where unresolved holidays leave more than 1 possible date, the result leads with the earliest: a
 * receipt by then is within every one of the periods, since counting a day as a holiday only ever moves
 * the nth business day later (s 6(1) and s 18C(1)(c) and (2), Compilation No. 78, read 22 December 2026).
 * @param {{payday: string, timing: PaydayTiming, nextPayday: string, determination: string}} inputs
 * @returns {PaydayDue} */
export function paydaySuperDue({ payday, timing, nextPayday, determination }) {
  const qe = dateField(payday, 'a payday', '2026-07-01', '2027-06-30');
  const items = new Map([
    ['standard', []],
    ['first', ['first']],
    ['out-of-cycle', ['out-of-cycle']],
    ['exceptional', ['exceptional']],
    ['first-out-of-cycle', ['first', 'out-of-cycle']],
    ['out-of-cycle-exceptional', ['out-of-cycle', 'exceptional']],
  ]).get(timing);
  if (!items) throw new Error('Choose how long the fund has to receive the contribution.');

  const deadlines = SCENARIOS.map((excluded) => {
    /** @param {number} day @param {number} days */
    const after = (day, days) => businessDaysAfter(day, days, excluded);
    /** @type {[string, () => [number, string]][]} */
    const periods = [
      ['first', () => [after(qe, 20), '20 business days after payday, subsection 18C(2) item 1']],
      ['out-of-cycle', () => {
        const next = dateField(nextPayday, 'the next regular payday', '2026-07-01', CALENDAR_END);
        if (next <= qe) throw new Error('The next regular payday must be after the out-of-cycle payday.');
        return [after(next, 7), '7 business days after the next regular payday, subsection 18C(2) item 2'];
      }],
      ['exceptional', () => {
        const made = dateField(determination, 'the day the determination was made', '2026-07-01', CALENDAR_END);
        return [Math.max(after(qe, 20), after(made, 20)),
          'the later of 20 business days after payday and after the determination, subsection 18C(2) item 3'];
      }],
    ];
    /** @type {[number, string]} */
    const usual = [after(qe, 7), '7 business days after payday'];
    return periods.filter(([item]) => items.includes(item)).map(([, calculate]) => calculate())
      .reduce((latest, period) => (period[0] > latest[0] ? period : latest), usual);
  });
  // Compare final deadlines so an earlier, uncertain period does not suppress a later fixed one.
  const possible = [...new Set(deadlines.map(([day]) => day))].sort((a, b) => a - b).map(isoOf);
  // A holiday decides the date if counting it as one moves the deadline in any scenario.
  const unresolved = UNRESOLVED_DAYS.filter((_, bit) => deadlines.some(([day], i) => day !== deadlines[i | (1 << bit)][0]));
  const named = new Intl.ListFormat('en-AU', { type: 'disjunction' }).format(unresolved.map((day) => plainDay(dayOf(day))));
  const [, rule] = deadlines[0];
  return { due: possible[0], possible, unresolved,
    reason: unresolved.length ? `A later date applies only if ${named} is not a business day. The super guarantee Act, section 6(1), `
      + 'does not settle whether an evening holiday, or a state holiday that a local one replaces in part of the state, stops the day being a business day' : '',
    rule: deadlines.every(([, candidate]) => candidate === rule) ? rule : 'the latest applicable period, subsection 18C(2)' };
}

/** Notional earnings on a base shortfall, compounding daily: each day adds the day's GIC rate
 * times the base shortfall and the earlier days' earnings (s 19A(2)). `rates` holds each day's
 * annual rate in hundredths of 1% and the days in its calendar year (Taxation Administration
 * Act 1953 s 8AAD(1)). Rounded half up to the cent at the end.
 * @param {number} base cents @param {Array<[number, number]>} rates */
export function compoundedEarnings(base, rates) {
  let [grown, scale] = [BigInt(base), 1n];
  for (const [rate, days] of rates) {
    const whole = 10000n * BigInt(days);
    [grown, scale] = [grown * (whole + BigInt(rate)), scale * whole];
  }
  return Number(ratioCents(grown - BigInt(base) * scale, scale));
}

/** Each day's GIC rate from the ATO's quarterly table, and `assumed` after its last quarter.
 * @param {number} from @param {number} to the first and last day @param {number} assumed hundredths of 1% */
function gicRates(from, to, assumed) {
  const quarters = GIC_QUARTERS.map(([start, rate]) => [dayOf(start), Math.round(Number(rate) * 100)]);
  const last = new Date(quarters[quarters.length - 1][0] * DAY);
  const tableEnd = Date.UTC(last.getUTCFullYear(), last.getUTCMonth() + 3, 1) / DAY;
  /** @type {Array<[number, number]>} */
  const rates = [];
  for (let day = from; day <= to; day += 1) {
    // The table starts in 1999, before any payday.
    const rate = day >= tableEnd ? assumed : /** @type {number[]} */ (quarters.filter(([start]) => start <= day).pop())[1];
    rates.push([rate, yearDays(new Date(day * DAY).getUTCFullYear())]);
  }
  return { rates, assumedDays: Math.max(0, to - Math.max(from, tableEnd) + 1) };
}

// The maximum contributions base for 2026-27, $270,830 (s 10A(5); ATO Key superannuation rates and
// thresholds, Table 23), in cents, and the charge percentage of 12 (s 17A(2)).
const MAXIMUM_BASE_2026_27 = 27083000;
const CHARGE_PERCENT = 12;
// Regulation 13D: the uplift's reduction in percentage points by the days from the payday to a
// voluntary disclosure statement's lodgment, the payday being day 0: within the 30-day period
// starting on the payday, then to the end of the 60 and 120-day periods, then later.
const DISCLOSURE = [[29, 40], [59, 35], [119, 30], [Infinity, 15]];
const LATEST = '2031-06-30';
const START = '2026-07-01';

/** @type {PaydayFigures} */
const NO_FIGURES = { applied: null, final: null, businessDays: null, daysLate: null, earningsTo: null, days: null, assumedDays: null,
  notional: null, upliftPercent: null, uplift: null, charge: null };

/** The super guarantee charge for one employee and one payday from 1 July 2026 (s 16B(2)), less
 * the choice loading: the individual final shortfall (s 18D), notional earnings on the base
 * shortfall (s 19A) and the administrative uplift (s 19B, regs 13C and 13D). The charge is worked out
 * on each possible due date and given only if they agree. A date that is real but too early for the
 * payday's due date withholds the charge, not the due date.
 * @param {PaydayCharge} inputs @returns {PaydayResult} */
export function paydaySuperCharge(inputs) {
  const dueDate = paydaySuperDue(inputs);
  const qe = dayOf(inputs.payday);
  const dueDays = dueDate.possible.map(dayOf);
  const [earliest, latest] = [dueDays[0], dueDays[dueDays.length - 1]];
  const earnings = cents(inputs.earnings);
  if (earnings === 0) throw new Error('Enter the qualifying earnings paid on the payday, above nil.');
  // Section 10A(6): earnings past the year's maximum contributions base count as nil.
  const counted = Math.min(earnings, Math.max(0, MAXIMUM_BASE_2026_27 - cents(inputs.earlier)));
  const sgAmount = Number(ratioCents(BigInt(counted) * BigInt(CHARGE_PERCENT), 100n));
  const [onTime, late] = [cents(inputs.onTime), cents(inputs.late)];
  const base = Math.max(0, sgAmount - onTime);
  const found = { ...dueDate, sgAmount: sgAmount / 100, base: base / 100 };
  const nil = { applied: 0, final: 0, businessDays: null, daysLate: null, earningsTo: null, days: 0, assumedDays: 0, notional: 0,
    upliftPercent: 0, uplift: 0, charge: 0 };
  if (base === 0) return { ...found, ...nil, withheld: null };
  let assessment = realDay(inputs.assessment);
  if (!(assessment >= dayOf(START) && assessment <= latest)) {
    assessment = dateField(inputs.assessment, 'the assessment date', isoOf(latest + 1), LATEST);
  }
  const received = late > 0 ? dateField(inputs.received, 'the day the fund received the late contributions', START, LATEST) : null;
  const assumed = Math.round(number(inputs.assumedRate, { min: 0.01, max: 100 }) * 100);
  if (!['yes', 'no'].includes(inputs.assessed)) {
    throw new Error('Choose whether a disqualifying ATO assessment or estimate applies for this payday.');
  }

  // The dates to change before there is a charge to work out on every possible due date.
  let advice = '';
  const assessableFrom = Math.max(latest, received ?? latest) + 1;
  if (received !== null && received <= earliest) {
    advice = `add the late amount to the on-time amount, because a receipt on ${plainDay(received)} is on time, `
      + `or enter a late receipt date from ${plainDay(latest + 1)}`
      + (assessment <= latest + 1 ? ` and an assessment date from ${plainDay(latest + 2)}` : '');
  } else if (received !== null && assessment > latest && received >= assessment) {
    throw new Error('A contribution the fund receives on or after the assessment day does not count for it: leave it out.');
  } else if (assessment < assessableFrom) {
    // A disclosure needs a day of its own between the due date and the assessment.
    advice = `enter an assessment date from ${plainDay(inputs.disclosure === 'lodged' ? Math.max(assessableFrom, earliest + 2) : assessableFrom)}`;
  }

  const startPercent = 60 - (inputs.assessed === 'no' ? 20 : 0);
  let [disclosed, reduction] = [Infinity, 0];
  if (inputs.disclosure === 'lodged') {
    // The ATO: a statement is invalid unless lodged after the due date has passed and before the assessment.
    if (!advice && assessment === earliest + 1) {
      throw fieldError('A disclosure counts only if it is lodged after the due date and before the assessment day, and these dates leave no such day. Choose ‘None’.', 'disclosure');
    }
    // An assessment date that has to change sets no limit on the disclosure.
    const lastDay = advice && assessment <= latest + 1 ? dayOf(LATEST) : assessment - 1;
    disclosed = realDay(inputs.lodged);
    if (!(disclosed > earliest && disclosed <= lastDay)) {
      const days = lastDay === earliest + 1 ? `as ${plainDay(lastDay)}` : `from ${plainDay(earliest + 1)} to ${plainDay(lastDay)}`;
      throw fieldError(`Enter the day the approved voluntary disclosure statement was lodged ${days}. One lodged on any other day does not count: choose ‘None’.`, 'disclosed');
    }
    // DISCLOSURE ends at Infinity, so a band always matches.
    reduction = /** @type {number[]} */ (DISCLOSURE.find(([upTo]) => disclosed - qe <= upTo))[1];
  } else if (inputs.disclosure !== 'none') {
    throw new Error('Choose whether an approved voluntary disclosure statement was lodged before the assessment day.');
  }
  /** @param {string} why @returns {PaydayResult} */
  const withhold = (why) => ({ ...found, ...NO_FIGURES, withheld: (received !== null && received > earliest && received <= latest
    ? `An amount received on ${plainDay(received)} is late if the due date is ${plainDay(earliest)} and on time if it is ${plainDay(latest)}. ` : '') + why });
  if (advice) {
    return withhold(`To work out the charge, ${advice}`
      + (latest > earliest ? '. The charge shows only if it is the same on every possible due date' : ''));
  }

  /** The figures if `dueDay` is the due date. @param {number} dueDay @returns {PaydayFigures} */
  const figuresFor = (dueDay) => {
    // A receipt by this due date is on time on this reading (s 18C(1)(c)), so it reduces the base shortfall.
    const inTime = received !== null && received <= dueDay;
    const short = Math.max(0, base - (inTime ? late : 0));
    if (short === 0) return nil;
    const applied = inTime ? 0 : Math.min(late, short);
    const final = short - applied;
    // Section 19A(1): the late period starts the day after the due date and ends the day before
    // the assessment; earnings accrue on each day the final shortfall is above nil, which the ATO
    // counts to the day the fund receives the contribution that clears it.
    const last = final === 0 && received !== null ? received : assessment - 1;
    const { rates, assumedDays } = gicRates(dueDay + 1, last, assumed);
    const notional = compoundedEarnings(short, rates);
    const upliftPercent = startPercent - (disclosed > dueDay ? reduction : 0);
    const uplift = Number(ratioCents(BigInt(final + notional) * BigInt(upliftPercent), 100n));
    return { applied: applied / 100, final: final / 100,
      businessDays: received !== null && received <= dayOf(CALENDAR_END)
        && !UNRESOLVED.some((day) => qe < day && day <= received)
        ? Array.from({ length: received - qe }, (_, i) => qe + 1 + i).filter(businessDay).length : null,
      daysLate: received === null ? null : received - dueDay,
      earningsTo: last > dueDay ? isoOf(last) : null,
      days: Math.max(0, last - dueDay), assumedDays, notional: notional / 100, upliftPercent, uplift: uplift / 100,
      charge: (final + notional + uplift) / 100 };
  };
  const readings = dueDays.map((day) => new Map(Object.entries(figuresFor(day))));
  // Keep a figure only where every possible due date gives the same one.
  const agreed = /** @type {PaydayFigures} */ (Object.fromEntries([...readings[0]].map(([name, figure]) =>
    [name, readings.every((reading) => reading.get(name) === figure) ? figure : null])));
  if (agreed.charge === null) return withhold('The charge is not worked out, because it is not the same on every possible due date');
  return { ...found, ...agreed, withheld: null };
}

// Charge percentage in hundredths of 1% (old s 19(2)) and the quarterly maximum contribution base in
// cents (old s 15; ATO Key superannuation rates and thresholds, Table 24), by income year.
const QUARTER_YEARS = { '2022-23': [1050, 6022000], '2023-24': [1100, 6227000], '2024-25': [1150, 6507000],
  '2025-26': [1200, 6250000] };

/** The super guarantee charge for one employee and one quarter ending by 30 June 2026 (old s 17):
 * the individual shortfall (old s 19, with the charge percentage reduced by contributions under
 * old s 23), nominal interest at 10% a year from the quarter's first day to the day the charge is
 * payable (old s 31, reg 13, old s 46) and the $20 administration component (old s 32). The ATO
 * divides each part of the period by the days in its own calendar year, 366 in a leap year (instructions for
 * the quarterly statement, QC 17278, archived in 2020, read 30 December 2026). The late payment offset (old s 23A) is not applied.
 * @param {QuarterCharge} inputs @returns {QuarterResult} */
export function quarterlySgCharge(inputs) {
  const year = QUARTER_YEARS[inputs.year];
  if (!year) throw new Error('Choose the income year of the quarter.');
  if (!['1', '2', '3', '4'].includes(inputs.quarter)) throw new Error('Choose the quarter.');
  const [percent, maximum] = year;
  const first = Number(inputs.year.slice(0, 4)) + (inputs.quarter > '2' ? 1 : 0);
  const month = { 1: 6, 2: 9, 3: 0, 4: 3 }[inputs.quarter];
  const start = Date.UTC(first, month, 1) / DAY;
  const end = Date.UTC(first, month + 3, 1) / DAY - 1;
  const contributionsDue = end + 28;
  // Old s 46(2): the 28th day of the second month after the quarter.
  const lodgmentDay = Date.UTC(first, month + 4, 28) / DAY;
  const lodged = dateField(inputs.lodged, 'the day the statement was or will be lodged', isoOf(contributionsDue + 1), LATEST);
  const payable = Math.max(lodgmentDay, lodged);
  const wages = Math.min(cents(inputs.wages), maximum);
  const ote = Math.min(cents(inputs.ote), maximum);
  const contributions = cents(inputs.contributions);
  if (contributions > 0 && ote === 0) {
    throw new Error('Enter the ordinary time earnings for the quarter: contributions reduce the charge percentage in proportion to them.');
  }
  // Shortfall = salary or wages x (percentage - contributions x 100 / OTE) / 100, in hundredths of 1%.
  const [top, bottom] = ote === 0 ? [BigInt(percent), 10000n]
    : [BigInt(Math.max(0, percent * ote - 10000 * contributions)), 10000n * BigInt(ote)];
  const shortfall = Number(ratioCents(BigInt(wages) * top, bottom));
  const days = payable - start;
  // Each day is 1/365 or 1/366 of its year, summed exactly over 365 x 366 and rounded once.
  let share = 0n;
  for (let day = start; day < payable; day += 1) share += yearDays(new Date(day * DAY).getUTCFullYear()) === 366 ? 365n : 366n;
  const interest = Number(ratioCents(BigInt(shortfall) * share, 10n * 365n * 366n));
  const administration = shortfall > 0 ? 2000 : 0;
  return { start: isoOf(start), contributionsDue: isoOf(contributionsDue), lodgmentDay: isoOf(lodgmentDay),
    payable: isoOf(payable), chargePercent: Number((top * 10000n * 2n + bottom) / (2n * bottom)) / 100,
    shortfall: shortfall / 100, days, interest: interest / 100, administration: administration / 100,
    charge: (shortfall + interest + administration) / 100 };
}

const TIMING = { standard: 'the usual 7 business days', first: 'first contribution to this fund, 20 business days',
  'out-of-cycle': 'out-of-cycle earnings', exceptional: 'an exceptional circumstances determination',
  'first-out-of-cycle': 'first contribution to this fund and out-of-cycle earnings',
  'out-of-cycle-exceptional': 'out-of-cycle earnings and an exceptional circumstances determination' };
/** @param {number} n @param {string} word */
const count = (n, word) => `${n.toLocaleString('en-AU')} ${word}${n === 1 ? '' : 's'}`;

/** Refuses Norfolk Island salary or wages, which count only in part: Schedule 2 item 2(2) of the Tax and
 * Superannuation Laws Amendment (Norfolk Island Reforms) Act 2015 to 2025-26 and Schedule 1 item 189 of the Payday
 * Super Act for 2026-27, read 19 November 2026, giving Table 21's transitional rates of 7% to 10% and 11%.
 * @param {string} answer the form's norfolk-island value */
function refuseNorfolkIsland(answer) {
  if (answer === 'yes') {
    throw new Error('Norfolk Island salary or wages have a lower transitional super guarantee rate (7% to 10% for '
      + '2022-23 to 2025-26, 11% for 2026-27), which this calculator does not apply.');
  }
  if (answer !== 'no') throw new Error('Say whether any of the pay is Norfolk Island salary or wages.');
}

/** The page's inputs, rows and note for either regime. For a payday, a blank earlier, on-time or late amount is nil,
 * and a blank assessment date reads as one too early, so the due date and SG amount show and the note asks for the date.
 * @param {(name: string) => string} value the form's value for a field
 * @param {(amount: number) => string} aud money as the page writes it */
export function sgcPaydayResult(value, aud) {
  const amount = (/** @type {string} */ name) => value(name) || '0';
  const money = (/** @type {string} */ name) => aud(cents(amount(name)) / 100);
  refuseNorfolkIsland(value('norfolk-island'));
  if (value('regime') === 'quarter') {
    const inputs = /** @type {QuarterCharge} */ ({ year: value('year'), quarter: value('quarter'), wages: value('wages'),
      ote: value('ote'), contributions: value('contributions'), lodged: value('statement') });
    const r = quarterlySgCharge(inputs);
    const rows = [['Contributions were due', longDay(dayOf(r.contributionsDue))],
      ['Charge percentage after contributions', `${r.chargePercent.toFixed(2)}%`], ['Individual SG shortfall', aud(r.shortfall)]];
    if (r.shortfall > 0) {
      rows.push([`Nominal interest, 10% a year for ${count(r.days, 'day')} from ${plainDay(dayOf(r.start))}`, aud(r.interest)],
        ['Administration component', aud(r.administration)], ['SG charge for the quarter', aud(r.charge)]);
    }
    return { inputs: `quarter ${inputs.quarter} of ${inputs.year}, salary or wages ${money('wages')}, ordinary time earnings `
      + `${money('ote')}, contributions counted for the quarter ${money('contributions')}, statement lodged `
      + `${plainDay(dayOf(inputs.lodged))}`, rows, principal: rows.length - 1,
    note: r.shortfall > 0 ? `The charge is payable on ${longDay(dayOf(r.payable))}, the later of the lodgment day `
      + `${plainDay(dayOf(r.lodgmentDay))} and the day the statement is lodged. No late payment offset is applied`
      : r.chargePercent === 0 ? 'Contributions counted for the quarter bring the charge percentage to nil, so there is no SG charge'
        : `Salary or wages of ${money('wages')} give no individual SG shortfall, so there is no SG charge` };
  }
  // A blank amount counts as nil for a due date alone. A charge, or a late receipt date, needs it stated.
  for (const [name, when] of [['on-time', 'on time'], ['late', 'late']]) {
    if (!value(name) && (value('assessment') || (name === 'late' && value('received')))) {
      throw fieldError(`Enter the contributions received ${when}, or 0 if there were none.`, name);
    }
  }
  if (cents(amount('late')) > 0 && !value('received')) throw fieldError('Enter the day the fund received the late contributions.', 'received');
  const inputs = /** @type {PaydayCharge} */ ({ payday: value('payday'), timing: value('timing'), nextPayday: value('next-payday'),
    determination: value('determination'), earnings: value('earnings'), earlier: amount('earlier'), onTime: amount('on-time'),
    late: amount('late'), received: value('received'), assessment: value('assessment') || START, assessed: value('assessed'),
    disclosure: value('disclosure'), lodged: value('disclosed'), assumedRate: value('assumed-rate') });
  const r = paydaySuperCharge(inputs);
  const timing = TIMING[inputs.timing];
  const extra = `${inputs.timing.includes('out-of-cycle') ? `, regular qualifying earnings paid ${plainDay(dayOf(inputs.nextPayday))}` : ''}`
    + `${inputs.timing.includes('exceptional') ? `, determination made ${plainDay(dayOf(inputs.determination))}` : ''}`;
  const stated = `payday ${plainDay(dayOf(inputs.payday))}, ${timing}${extra}, qualifying earnings ${money('earnings')}`
    + `${cents(inputs.earlier) ? ` after ${money('earlier')} earlier in 2026-27` : ''}, on time ${money('on-time')}`;
  const lodged = inputs.disclosure === 'lodged' ? `approved voluntary disclosure lodged ${plainDay(dayOf(inputs.lodged))}` : 'no approved voluntary disclosure';
  const all = `${stated}, late ${money('late')}, ${value('assessment') ? `assessment ${plainDay(dayOf(inputs.assessment))}` : 'no assessment date'}, `
    + `${inputs.assessed === 'no' ? 'no' : 'a'} disqualifying ATO assessment or estimate, ${lodged}`;
  const later = r.possible.slice(1);
  const rows = later.length ? [[`Fund must receive it by, to be on time on every possible due date (${r.rule})`, longDay(dayOf(r.due))],
    [`Later possible due date${later.length === 1 ? '' : 's'}`, new Intl.ListFormat('en-AU').format(later.map((day) => longDay(dayOf(day))))]]
    : [[`Fund must receive it by (${r.rule})`, longDay(dayOf(r.due))]];
  rows.push(['SG amount, 12%', aud(r.sgAmount)]);
  /** @param {string[]} parts */
  const note = (...parts) => [r.reason, ...parts].filter(Boolean).join('. ') || undefined;
  if (r.base === 0) {
    rows.push(['Base shortfall', aud(0)]);
    return { inputs: stated, rows, principal: 0, note: note(r.sgAmount
      ? `Contributions received by ${later.length ? plainDay(dayOf(r.due)) : 'the due date'} cover the SG amount, so there is no SG charge for this payday`
      : 'Earlier qualifying earnings in 2026-27 have reached the maximum contributions base of $270,830, so the SG amount is nil') };
  }
  const base = [later.length || r.withheld !== null ? 'Base shortfall, from the on-time amount entered' : 'Base shortfall', aud(r.base)];
  if (r.withheld !== null) return { inputs: all, rows: [...rows, base], principal: 0, note: note(r.withheld) };
  if (cents(inputs.late) > 0) {
    rows.push(['Late contributions received', longDay(dayOf(inputs.received)) + (r.daysLate === null ? '' : `, ${count(r.daysLate, 'day')} late`)]);
    if (r.businessDays !== null) rows.push(['Business days from payday to receipt', String(r.businessDays)]);
  }
  rows.push(base);
  if (r.applied !== null) rows.push(['Late contributions applied', aud(r.applied)]);
  // Where the charge agrees, so do its 3 parts: each only rises as the due date gets earlier.
  const [final, notional, uplift, charge] = /** @type {number[]} */ ([r.final, r.notional, r.uplift, r.charge]);
  rows.push(['Final shortfall', aud(final)],
    [r.days ? `Notional earnings, ${count(r.days, 'day')} to ${plainDay(dayOf(/** @type {string} */ (r.earningsTo)))}` : 'Notional earnings',
      aud(notional)],
    [`Administrative uplift${r.upliftPercent === null ? '' : `, ${r.upliftPercent}%`}`, aud(uplift)],
    ['SG charge for the payday, before any choice loading', aud(charge)]);
  return { inputs: all, rows, principal: rows.length - 1,
    note: note(later.length ? 'The charge is the same on every date listed' : '',
      r.assumedDays ? `${count(r.assumedDays, 'day')} after March 2027 use the assumed GIC rate of ${value('assumed-rate')}%` : '') };
}
