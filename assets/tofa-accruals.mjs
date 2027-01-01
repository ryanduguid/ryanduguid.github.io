// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Whether ITAA 1997 Division 230 reaches one financial arrangement under s 230-455 on the stated facts and, where
// the accruals method applies to a sufficiently certain overall gain or loss (s 230-100(2)), that gain or loss
// spread over the arrangement's life (s 230-130(1)) by compounding accruals (s 230-135(2)(a)), or by straight line
// over days where its results are stated to approximate them (s 230-135(2)(b)), then allocated to income years
// (s 230-170): the `tofa-accruals` command of ryanduguid/australian-accounting (version 2.3.6) ported line for
// line, with its inputs, 120-digit arithmetic, rounding and refusal codes in the order the command checks them. The
// command read ITAA 1997 compilation 268 (1 October 2026) on 26 November 2026.

import { dateArg, field, flag, formatDay, longDay, money, monthsEnd, parseDecimal, parseDate, readFields, refuse, scope } from './aa-command.mjs';
import { fieldError, requireFields } from './money.mjs';
import { cmp, context, dec, halfUp, int, pyDecimal, q } from './withholding-decimal.mjs';

/** @typedef {import('./withholding-decimal.mjs').Q} Q */

export const TOFA_YEARS = ['2020-21', '2021-22', '2022-23', '2023-24', '2024-25', '2025-26', '2026-27'];
const PARAMS = /** @type {const} */ ([['start', 'raw'], ['end', 'raw'], ['interval_months', 'raw'], ['financial_benefits', 'raw'],
  ['method', 'raw'], ['approximation_confirmed', 'raw'], ['accruals_chosen', 'raw'], ['entity_type', 'raw'], ['qualifying_security', 'raw'],
  ['threshold_failed_earlier', 'raw'], ['division_230_election', 'raw'], ['elections', 'raw'], ['year', 'raw'], ['scope_confirmed', 'raw']]);
const OPTIONAL = /** @type {const} */ ([['aggregated_turnover', 'dec'], ['assets', 'dec'], ['financial_assets', 'dec']]);
const MOST_INTERVALS = 360;
const MOST_BENEFITS = 361;
/** Digits to work in: a rate found by halving is right only to the last few, and `settled` drops them. */
const DIGITS = 120;
/** Halvings that take the rate past the last of those digits. */
const BISECTIONS = 400;
/** The 4 operations, each rounded to those digits. Fractions stay unreduced, as reducing them takes time and changes no
 * value. A divisor here is always above nil. @type {((a: Q, b: Q) => Q)[]} */
const [add, sub, mul, div] = [
  (a, b) => context({ p: a.p * b.q + b.p * a.q, q: a.q * b.q }, false, DIGITS),
  (a, b) => context({ p: a.p * b.q - b.p * a.q, q: a.q * b.q }, false, DIGITS),
  (a, b) => context({ p: a.p * b.p, q: a.q * b.q }, false, DIGITS),
  (a, b) => context({ p: a.p * b.q, q: a.q * b.p }, false, DIGITS),
];
export const TOFA_ELECTIONS = ['fair_value', 'foreign_exchange_retranslation', 'hedging', 'financial_reports', 'portfolio_fees'];
export const TOFA_ENTITIES = ['individual', 'super_or_scheme', 'adi_or_securitisation', 'other'];
const ZERO = int(0);
/** $1 million in cents, for the s 230-455(2) to (4) limits. */
const MILLION = 100000000n;
const EXCLUDED = 'Division 230 does not apply: s 230-455(1) excludes the arrangement on the stated facts (the entity\'s kind and '
  + 'size, and an arrangement ending within 12 months or not a qualifying security), with no s 230-455(7) election.';

/** @param {Q} v */
const sign = (v) => cmp(v, ZERO);

/** Section 230-455(2) to (4), on the figures stated for the year each subsection tests.
 * @param {Map<string, import('./aa-command.mjs').Field>} fields @param {string} entity */
function thresholds(fields, entity) {
  const given = OPTIONAL.map(([key]) => fields.has(key));
  if (entity === 'individual') {
    if (given.some(Boolean)) {
      refuse('tofa_accruals.threshold_input', 'An individual\'s turnover and assets are not tested (s 230-455(1)(a)(i)): omit '
        + 'aggregated_turnover, assets and financial_assets.');
    }
    return { s2: false, s3: false, s4: false };
  }
  const [turnover, assets, financial] = OPTIONAL.map(([key]) => {
    if (!fields.has(key)) refuse('tofa_accruals.threshold_input', `${key} is required for an entity other than an individual (s 230-455(2) to (4)).`);
    return money(field(fields, key).dec);
  });
  return { s2: assets < 100n * MILLION, s3: turnover < 20n * MILLION,
    s4: turnover < 100n * MILLION && financial < 100n * MILLION && assets < 300n * MILLION };
}

/** The interval dates: the start, the interval length and how many. @param {Map<string, import('./aa-command.mjs').Field>} fields
 * @param {string} year */
function term(fields, year) {
  const start = dateArg(field(fields, 'start').value, 'start');
  const end = dateArg(field(fields, 'end').value, 'end');
  const months = field(fields, 'interval_months').value;
  if (typeof months !== 'number' || !Number.isInteger(months) || months < 1 || months > 12) {
    refuse('tofa_accruals.interval_invalid', 'interval_months must be a whole number from 1 to 12: intervals may not exceed 12 months '
      + '(s 230-135(4)(a)).');
  }
  const first = Number(year.slice(0, 4));
  let count = 1;
  while (count < MOST_INTERVALS && monthsEnd(start, count * months) < end) count += 1;
  if (start < /** @type {number} */ (parseDate(`${first}-07-01`)) || start > /** @type {number} */ (parseDate(`${first + 1}-06-30`))
    || monthsEnd(start, count * months) !== end) {
    refuse('tofa_accruals.term_invalid', `start must fall in ${year} and end must be the last day of a whole number of interval_months `
      + `intervals from start, at most ${MOST_INTERVALS} intervals; shorter first or last intervals (s 230-135(4)) are not built.`);
  }
  const last = (/** @type {number} */ k) => monthsEnd(start, k * months);
  return { start, count, last, first: (/** @type {number} */ k) => (k === 1 ? start : last(k - 1) + 1) };
}

/** @typedef {ReturnType<typeof term>} Term */

/** One stated benefit's day and amount. @param {unknown} v @param {number} n @returns {[number, Q]} */
function benefit(v, n) {
  const o = v !== null && typeof v === 'object' && !Array.isArray(v) ? new Map(Object.entries(v)) : null;
  const day = parseDate(o?.get('date'));
  const text = o?.get('amount');
  const amount = typeof text === 'string' ? parseDecimal(text) : null;
  const known = o !== null && [...o.keys()].every((k) => k === 'date' || k === 'amount');
  if (day === null || !amount?.finite || !known || amount.exponent < -2 || amount.coefficient === 0n
    || amount.coefficient * 10n ** BigInt(2 + amount.exponent) > 10n ** 14n) {
    refuse('tofa_accruals.benefits_invalid', `financial benefit ${n}: needs a YYYY-MM-DD date and a non-zero amount (received positive, `
      + 'provided negative), at most 2 dp and 1e12 either side of nil, and nothing else.');
  }
  const value = dec(`${amount.negative ? '-' : ''}${amount.coefficient}`);
  return [day, div(value, int(10n ** BigInt(-amount.exponent)))];
}

/** The stated benefits netted onto the start (index 0) and each interval's last day (index k). @param {unknown} given @param {Term} t */
function benefits(given, t) {
  if (!Array.isArray(given) || given.length < 2 || given.length > MOST_BENEFITS) {
    refuse('tofa_accruals.benefits_invalid', `financial_benefits must be a list of 2 to ${MOST_BENEFITS} objects.`);
  }
  const net = Array.from({ length: t.count + 1 }, () => ZERO);
  given.forEach((v, i) => {
    const [day, amount] = benefit(v, i + 1);
    let index = day === t.start ? 0 : -1;
    for (let k = 1; index < 0 && k <= t.count; k += 1) if (t.last(k) === day) index = k;
    if (index < 0) {
      refuse('tofa_accruals.benefit_within_interval', `financial benefit ${i + 1}: falls inside an interval; the amount the rate applies to `
        + 'must then have regard to its timing (s 230-135(6)), which this worksheet does not apply. Date each benefit on start or an interval\'s '
        + 'last day.');
    }
    net[index] = add(/** @type {Q} */ (net[index]), amount);
  });
  return net;
}

/** The sign of the net benefits times `x`, 1 + rate, to the power of the intervals left: nil at the rate of return. Each
 * step is rounded as the command rounds it, and intervals after the last benefit cannot change the sign.
 * @param {Q[]} net @param {Q} x */
function balanceSign(net, x) {
  let left = ZERO;
  let last = 0;
  for (const c of net) {
    left = mul(left, x);
    if (c.p === 0n) continue;
    left = add(left, c);
    last = sign(left);
  }
  return last;
}

/** The rate of return per interval: one change of sign among the net benefits gives exactly one, found by bisection on 1 + rate.
 * @param {Q[]} net */
function rateOfReturn(net) {
  const signs = net.map(sign).filter((s) => s !== 0);
  if (signs.filter((s, i) => i > 0 && s !== signs[i - 1]).length !== 1) {
    refuse('tofa_accruals.rate_not_unique', 'The financial benefits must change sign exactly once (amounts provided, then received, or the '
      + 'reverse), so one rate of return spreads the gain or loss; other patterns are not built.');
  }
  const [lead, tail] = [signs[0], signs.at(-1)];
  let [lo, hi] = [dec('0.25'), dec('4')];
  if (balanceSign(net, lo) !== tail || balanceSign(net, hi) !== lead) {
    refuse('tofa_accruals.rate_out_of_range', 'The rate of return per interval is -75% or less, or 300% or more, beyond the '
      + 'bounds of this worksheet.');
  }
  for (let i = 0; i < BISECTIONS; i += 1) {
    const mid = div(add(lo, hi), int(2));
    if (cmp(mid, lo) === 0 || cmp(mid, hi) === 0) break;
    if (balanceSign(net, mid) === lead) hi = mid;
    else lo = mid;
  }
  return sub(div(add(lo, hi), int(2)), int(1));
}

/** Each interval's opening balance. A rate above nil is worked back from the last benefit and any other forward from the
 * first, so an error in the rate's last digit shrinks with each interval instead of growing. @param {Q[]} net @param {Q} rate */
function openings(net, rate) {
  const growth = add(rate, int(1));
  const later = net.slice(2);
  const first = sub(ZERO, /** @type {Q} */ (net[0]));
  if (sign(rate) > 0) {
    let after = ZERO;
    return [first, ...later.reverse().map((c) => { after = div(add(after, c), growth); return after; }).reverse()];
  }
  let balance = first;
  return [first, ...net.slice(1, -1).map((c) => { balance = sub(mul(balance, growth), c); return balance; })];
}

/** A value to 60 places, which puts back an exact half cent that a recurring rate or share left just under
 * it. @param {Q} v */
function settled(v) {
  const s = 10n ** 60n;
  const n = (v.p < 0n ? -v.p : v.p) * s;
  let r = n / v.q;
  const rest = 2n * (n - r * v.q);
  if (rest >= v.q) r += 1n;
  return q(v.p < 0n ? -r : r, s);
}

/** A value rounded half up to cents, as cents. @param {Q} v */
const toCents = (v) => { const c = halfUp(v, 2); return (c.p * 100n) / c.q; };
/** Cents as the command writes them, '-0.00' for a negative nil. @param {bigint} c @param {boolean} [negative] */
const centsText = (c, negative = false) => {
  const abs = c < 0n ? -c : c;
  return `${c < 0n || (negative && c === 0n) ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
};

/** Cents by running total, so the rounded parts sum to the rounded whole. A running total that rounds to a negative nil
 * after a positive one shows '-0.00', as Python's Decimal does. @param {Q[]} parts */
function rounded(parts) {
  let [sum, before, beforeNegative] = [ZERO, 0n, false];
  return parts.map((p) => {
    sum = add(sum, p);
    const now = toCents(settled(sum));
    const nowNegative = now === 0n && sign(sum) < 0;
    const text = centsText(now - before, now === before && nowNegative && !beforeNegative);
    [before, beforeNegative] = [now, nowNegative];
    return text;
  });
}

/** The income year (from 1 July) holding a day. @param {number} day */
const incomeYear = (day) => { const [y, m] = formatDay(day).split('-').map(Number); return m >= 7 ? y : y - 1; };
/** @param {number} first */
const label = (first) => `${first}-${String((first + 1) % 100).padStart(2, '0')}`;

/** Days of `from` to `to` in each income year, from the first. @param {number} from @param {number} to @returns {[number, number][]} */
function daysByYear(from, to) {
  /** @type {[number, number][]} */
  const out = [];
  for (let day = from; day <= to;) {
    const y = incomeYear(day);
    const last = Math.min(to, Date.UTC(y + 1, 5, 30) / 86400000);
    out.push([y, last - day + 1]);
    day = last + 1;
  }
  return out;
}

/** Amounts by income year, in the order first met. @param {[number, Q][]} shares */
function byYear(shares) {
  /** @type {Map<number, Q>} */
  const years = new Map();
  for (const [y, v] of shares) years.set(y, years.has(y) ? add(/** @type {Q} */ (years.get(y)), v) : v);
  return [...years];
}

/** The gain or loss spread and allocated. @param {Term} t @param {Q[]} net @param {boolean} straight */
function spread(t, net, straight) {
  const gain = net.reduce((a, b) => add(a, b), ZERO);
  if (sign(gain) === 0) {
    refuse('tofa_accruals.no_gain_or_loss', 'The financial benefits net to nil, so there is no overall gain or loss for the accruals method '
      + 'to spread (s 230-100(2)(a)).');
  }
  const rate = rateOfReturn(net);
  // Each interval's exact accrual: the opening balance times the rate, the last taking what remains (s 230-135(5) and (7)).
  let soFar = ZERO;
  const parts = openings(net, rate).map((opening, i) => {
    const accrual = i === net.length - 2 ? sub(gain, soFar) : mul(opening, rate);
    soFar = add(soFar, accrual);
    return accrual;
  });

  const shown = rounded(parts).map((text) => ({ text, cents: BigInt(text.replace('.', '')) }));
  // Each interval's accrual allocated to income years by days: the stated reasonable basis for an interval straddling 2 (s 230-170(2)).
  const compounding = byYear(parts.flatMap((part, i) => {
    const [from, to] = [t.first(i + 1), t.last(i + 1)];
    return daysByYear(from, to).map(([y, days]) => /** @type {[number, Q]} */ ([y, div(mul(part, int(days)), int(to - from + 1))]));
  }));
  const end = t.last(t.count);
  const line = straight ? byYear(daysByYear(t.start, end).map(([y, days]) => [y, div(mul(gain, int(days)), int(end - t.start + 1))])) : null;
  const c = rounded(compounding.map(([, v]) => v));
  const s = line ? rounded(line.map(([, v]) => v)) : null;
  /** @type {{income_year: string, compounding: string, straight_line?: string}[]} */
  const years = compounding.map(([y], i) => ({ income_year: label(y), compounding: /** @type {string} */ (c[i]),
    ...(s ? { straight_line: /** @type {string} */ (s[i]) } : {}) }));
  let opening = toCents(sub(ZERO, /** @type {Q} */ (net[0])));
  // Every amount here has 2 places, so each row is exact in cents.
  const intervals = shown.map((accrual, i) => {
    const benefitCents = toCents(/** @type {Q} */ (net[i + 1]));
    const closing = opening + accrual.cents - benefitCents;
    const row = { interval: i + 1, start: formatDay(t.first(i + 1)), end: formatDay(t.last(i + 1)), opening_balance: centsText(opening),
      accrual: accrual.text, financial_benefits: centsText(benefitCents), closing_balance: centsText(closing) };
    opening = closing;
    return row;
  });
  const r = halfUp(rate, 12);
  const n = (r.p * 10n ** 12n) / r.q;
  const rateText = `${n === 0n && sign(rate) < 0 ? '-' : ''}${pyDecimal(n, -12)}`;
  const firstYear = /** @type {(typeof years)[number]} */ (years[0]);
  return { gain: centsText(toCents(gain)), first: /** @type {string} */ (straight ? firstYear.straight_line : firstYear.compounding),
    rate: rateText, intervals, years };
}

/** The spreading method. @param {Map<string, import('./aa-command.mjs').Field>} fields */
function method(fields) {
  const given = field(fields, 'method').value;
  if (given === 'compounding') return false;
  if (given === 'straight_line') {
    if (flag(field(fields, 'approximation_confirmed').value, 'approximation_confirmed')) return true;
    refuse('tofa_accruals.approximation_not_confirmed', 'A straight line is allowed only where its results approximate compounding accruals, '
      + 'having regard to the length of the period (s 230-135(2)(b)): establish that and set approximation_confirmed.');
  }
  if (given === 'effective_interest') {
    refuse('tofa_accruals.method_not_built', 'The effective interest method qualifies only under s 230-140(3)\'s conditions, including an '
      + 'audited financial report, which this worksheet does not apply.');
  }
  return refuse('tofa_accruals.method_invalid', 'method must be compounding or straight_line.');
}

/**
 * @typedef {{period: string, amounts: Record<string, string>, rates: Record<string, string>, division_230_applies: boolean,
 *   reason?: string, method?: string,
 *   intervals?: {interval: number, start: string, end: string, opening_balance: string, accrual: string, financial_benefits: string,
 *     closing_balance: string}[],
 *   income_years?: {income_year: string, compounding: string, straight_line?: string}[]}} TofaResult
 */

/** Division 230's reach and its accruals method for one arrangement, from the command's call.
 * @param {Record<string, unknown>} call @returns {TofaResult} */
export function tofaAccruals(call) {
  const fields = readFields(call, 'tofa-accruals', PARAMS, OPTIONAL);
  const value = (/** @type {string} */ key) => field(fields, key).value;
  const year = scope(fields, TOFA_YEARS);
  const elections = value('elections');
  if (!Array.isArray(elections)) refuse('tofa_accruals.elections_invalid', 'elections must be a list.');
  if (!elections.every((e) => TOFA_ELECTIONS.includes(e))) {
    refuse('tofa_accruals.elections_invalid', `elections may hold only ${TOFA_ELECTIONS.join(', ')}.`);
  }
  if (elections.length) {
    refuse('tofa_accruals.election_not_built', `A ${elections[0]} election displaces or changes the accruals method (s 230-40(4) and (5); `
      + 'Subdivisions 230-C to 230-F; s 230-150), which this worksheet does not apply.');
  }
  const t = term(fields, year);
  const net = benefits(value('financial_benefits'), t);
  const entity = value('entity_type');
  if (typeof entity !== 'string' || !TOFA_ENTITIES.includes(entity)) {
    refuse('tofa_accruals.entity_type_invalid', 'entity_type must be individual, super_or_scheme (s 230-455(1)(a)(ii)), adi_or_securitisation '
      + '((a)(iii)) or other ((a)(iv)).');
  }
  const th = thresholds(fields, entity);
  const individual = entity === 'individual';
  const short = t.last(t.count) <= monthsEnd(t.start, 12);
  // Section 230-455(1): an election (subsection (6)) or an earlier failed test (subsection (9)) keeps the Division on.
  const elected = flag(value('division_230_election'), 'division_230_election');
  const failedEarlier = !elected && !individual && flag(value('threshold_failed_earlier'), 'threshold_failed_earlier');
  if (!elected && !failedEarlier) {
    const size = new Map([['individual', true], ['super_or_scheme', th.s2], ['adi_or_securitisation', th.s3], ['other', th.s4]]).get(entity);
    const qualifying = flag(value('qualifying_security'), 'qualifying_security');
    if (size && (short || !qualifying)) {
      return { period: year, amounts: {}, rates: {}, division_230_applies: false, reason: EXCLUDED };
    }
  }
  // Section 230-100(2)(c) and (4): chosen, or an individual or small entity's qualifying security with no election.
  const subsection4 = () => (individual || th.s2 || th.s3 || th.s4) && flag(value('qualifying_security'), 'qualifying_security')
    && !flag(value('division_230_election'), 'division_230_election');
  if (!flag(value('accruals_chosen'), 'accruals_chosen') && !subsection4()) {
    refuse('tofa_accruals.accruals_not_chosen', 'The accruals method applies to an overall gain or loss only if chosen or if s 230-100(4) '
      + 'applies (s 230-100(2)(c)); particular gains (s 230-100(3) and (3A)) and the realisation method (s 230-180) are not built.');
  }
  const straight = method(fields);
  const s = spread(t, net, straight);
  return { period: year, amounts: { overall_gain_or_loss: s.gain, first_income_year_amount: s.first },
    rates: { rate_of_return_per_interval: s.rate }, division_230_applies: true, method: straight ? 'straight_line' : 'compounding',
    intervals: s.intervals, income_years: s.years };
}

/** A text area's lines, each split on '|' into a benefit's date and amount; blank lines are skipped, and a missing cell
 * stays undefined and an extra cell is kept, so the command refuses either. @param {string} text */
const benefitRows = (text) => text.split('\n').filter((row) => row.trim() !== '')
  .map((row) => {
    const [date, amount, ...extra] = row.split('|').map((cell) => cell.trim());
    return extra.length ? { date, amount, extra: extra.join(' | ') } : { date, amount };
  });

/** The form's input as the command's call. @param {(name: string) => string} value */
export function tofaFormInput(value) {
  const yes = (/** @type {string} */ name) => value(name) === 'yes';
  const entity = value('entity');
  const elective = value('elective');
  return { start: value('start'), end: value('end'), interval_months: Number(value('interval')), financial_benefits: benefitRows(value('benefits')),
    method: value('method'), approximation_confirmed: yes('approximation'), accruals_chosen: yes('chosen'), entity_type: entity,
    ...(entity === 'individual' ? {} : { aggregated_turnover: value('turnover'), assets: value('assets'), financial_assets: value('financial') }),
    qualifying_security: yes('qualifying'), threshold_failed_earlier: yes('failed'), division_230_election: yes('election'),
    elections: elective === 'none' ? [] : [elective], year: value('year'), scope_confirmed: true };
}

const WHO = new Map([['individual', 'an individual'], ['super_or_scheme', 'a superannuation entity or managed investment scheme'],
  ['adi_or_securitisation', 'an ADI or securitisation vehicle'], ['other', 'another entity']]);

/** How the page writes the command's input. @param {ReturnType<typeof tofaFormInput>} x @param {(value: number) => string} aud */
export function tofaInputsText(x, aud) {
  const figures = x.entity_type === 'individual' ? '' : ` with aggregated turnover of ${aud(Number(x.aggregated_turnover))}, assets of `
    + `${aud(Number(x.assets))} and financial assets of ${aud(Number(x.financial_assets))}`;
  return `${x.year}; ${WHO.get(x.entity_type) ?? x.entity_type}${figures}; ${x.financial_benefits.length} financial benefits from ${longDay(x.start)} `
    + `to ${longDay(x.end)} in ${x.interval_months}-month intervals${x.qualifying_security ? ', a qualifying security' : ''}; ${x.method.replace('_', ' ')}`;
}

/** The figures a worked example states: the command's amounts and rate, and the benefits provided and received in total.
 * @param {Record<string, unknown>} call */
export function tofaAmounts(call) {
  const r = tofaAccruals(call);
  if (!r.division_230_applies) return { division_230_applies: false };
  const flows = /** @type {{amount: string}[]} */ (call.financial_benefits).map((b) => BigInt(b.amount.replace('.', '')));
  const total = (/** @type {bigint[]} */ xs) => centsText(xs.reduce((a, b) => a + b, 0n));
  return { provided: total(flows.filter((c) => c < 0n).map((c) => -c)), received: total(flows.filter((c) => c > 0n)),
    ...r.amounts, rate_of_return_per_interval: /** @type {string} */ (r.rates.rate_of_return_per_interval) };
}

/** A refusal of the financial benefits in the page's words, marking their field; any other as it stands. @param {Error & { code?: string }} error */
function benefitsRefusal(error) {
  const { code, message } = error;
  const [, n] = /^financial benefit (\d+):/.exec(message) ?? [];
  if (code === 'tofa_accruals.benefits_invalid') {
    return fieldError(n ? `Write financial benefit ${n} as date | amount, with a date such as 2025-06-30 and an amount other than 0, to the cent and no more than $1,000,000,000,000: above 0 if you receive it and below 0 if you provide it.`
      : `Enter 2 to ${MOST_BENEFITS} financial benefits, each on its own line.`, 'benefits');
  }
  if (code === 'tofa_accruals.benefit_within_interval') {
    return fieldError(`Date financial benefit ${n} on the day you start to have the arrangement or the last day of an interval: this calculator does not work one that falls inside an interval (section 230-135(6)).`, 'benefits');
  }
  return /_(?:not_unique|out_of_range|gain_or_loss)$/.test(String(code)) ? fieldError(message, 'benefits') : error;
}

/** The page's result. @param {(name: string) => string} value @param {(value: number) => string} aud */
export function tofaResult(value, aud) {
  const input = tofaFormInput(value);
  if (input.financial_benefits.length < 2) {
    throw Object.assign(new Error('Enter at least 2 financial benefits, each on its own line as date | amount.'), { field: 'benefits' });
  }
  let r;
  try {
    r = tofaAccruals(input);
  } catch (error) {
    const { code } = /** @type {Error & { code?: string }} */ (error);
    if (code === 'tofa_accruals.election_not_built') {
      throw Object.assign(new Error(`The elective method you chose, ${value('elective').replaceAll('_', ' ')}, displaces or changes the accruals method (sections 230-40(4) and (5) and 230-150 and Subdivisions 230-C to 230-F), and this calculator does not apply it.`), { field: 'elective' });
    }
    if (code === 'tofa_accruals.term_invalid') {
      const first = Number(input.year.slice(0, 4));
      const outside = input.start < `${first}-07-01` || input.start > `${first + 1}-06-30`;
      throw outside ? Object.assign(new Error(`The day you start to have the arrangement must be in ${input.year}.`), { field: 'start' })
        : Object.assign(new Error(`The last day of its life must end a whole number of ${input.interval_months}-month intervals from the start, at most 360 of them: shorter first or last intervals (section 230-135(4)) are not worked.`), { field: 'end' });
    }
    if (code === 'input.decimal_unreadable') {
      requireFields(value, [['turnover', 'the aggregated turnover for the tested year'], ['assets', 'the value of your assets for that year'],
        ['financial', 'the value of your financial assets for that year']]);
    }
    if (code !== 'tofa_accruals.approximation_not_confirmed') throw benefitsRefusal(/** @type {Error & { code?: string }} */ (error));
    throw Object.assign(new Error('A straight line is allowed only where its results approximate compounding accruals. Choose Yes once you have established that, or spread by compounding accruals.'), { field: 'approximation' });
  }
  const inputs = tofaInputsText(input, aud);
  if (!r.division_230_applies) return { inputs, rows: [['Division 230', 'Does not apply (section 230-455(1))']], principal: 0, note: r.reason, tables: {} };
  // A negative nil ('-0.00') shows as nil.
  const money = (/** @type {string} */ text) => aud(Number(text) || 0);
  const years = /** @type {NonNullable<TofaResult['income_years']>} */ (r.income_years);
  const key = r.method === 'straight_line' ? 'straight_line' : 'compounding';
  /** @type {[string, string][]} */
  const rows = [['Overall gain or loss', money(/** @type {string} */ (r.amounts.overall_gain_or_loss))],
    ['Rate of return per interval', `${Number((Number(r.rates.rate_of_return_per_interval) * 100).toFixed(10)).toLocaleString('en-AU', { maximumFractionDigits: 10, useGrouping: false })}%`],
    ...years.map((y) => /** @type {[string, string]} */ ([`Gain or loss for ${y.income_year}`, money(/** @type {string} */ (y[key]))]))];
  // The page's chart reads each interval's first day from its cell, so those dates stay as YYYY-MM-DD.
  return { inputs, rows, principal: 2,
    tables: { intervals: /** @type {NonNullable<TofaResult['intervals']>} */ (r.intervals).map((i) => [String(i.interval), `${i.start} to ${i.end}`, money(i.opening_balance), money(i.accrual),
      money(i.financial_benefits), money(i.closing_balance)]),
    years: years.map((y) => [y.income_year, money(y.compounding), y.straight_line === undefined ? '' : money(y.straight_line)]) } };
}
