// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Capital gains tax roll-overs for 2020-21 to 2026-27: the `cgt-rollover` command of ryanduguid/australian-accounting
// (main at fb4f1cf) ported line for line, with its inputs, rounding and refusal codes in the order the command checks them.
// Covers ITAA 1997 Subdivision 126-A (marriage or relationship breakdown: ss 126-5, 126-15, 126-25; s 115-30(1) item 1),
// Subdivision 152-E (small business roll-over: ss 152-410, 152-415; s 104-190(1A); CGT events J5 s 104-197 and J6 s 104-198;
// s 115-25(3)(hb), (hc)) and Subdivision 122-A (wholly-owned company: ss 122-15 to 122-70; s 115-34(1)(c)(i), (2)).

import { addMonths, field, formatDay, money, parseDate, parseDecimal, readFields, refuse, scope, shownCents, yearStart } from './aa-command.mjs';

export const CGT_ROLLOVER_YEARS = ['2020-21', '2021-22', '2022-23', '2023-24', '2024-25', '2025-26', '2026-27'];
export const CGT_ROLLOVER_MODES = ['marriage_breakdown', 'small_business', 'wholly_owned_company'];
export const CGT_ROLLOVER_BASES = ['court_order', 'maintenance_agreement', 'arbitral_award', 'financial_agreement',
  'part_viiiab_financial_agreement', 'state_law_agreement'];

const PARAMS = /** @type {const} */ ([['rollover', 'raw'], ['facts', 'raw'], ['year', 'raw'], ['scope_confirmed', 'raw']]);
const MOST = 1000;
const MAX_SHARES = 1_000_000_000;
const PRE_CGT = /** @type {number} */ (parseDate('1985-09-20'));
const INDEXATION_LAST_DAY = /** @type {number} */ (parseDate('1999-09-21'));
export const AGREEMENT_BASES = ['financial_agreement', 'part_viiiab_financial_agreement', 'state_law_agreement'];

const WARN_DWELLING = 'Where the asset is a dwelling, ss 118-178 and 118-180 decide how the transferor\'s use counts towards the transferee\'s '
  + 'main residence exemption; this worksheet does not apply them.';
const WARN_INDEXED = 'The asset was acquired at or before 21 September 1999: a cost base the transferor indexed carries under the roll-over rules '
  + 'of Division 114, which this worksheet does not apply; the amounts are the cost bases as stated.';
const WARN_ENTITY = 'The transferor is a company or trustee: s 126-15(2) to (4) reduce the cost base and reduced cost base of shares, units, loans '
  + 'and indirect interests in it by the fall in their market value the trigger event causes, which this worksheet does not work out.';
const WARN_J2 = 'The small business roll-over does not reduce a replacement asset\'s cost base; a later change in its use can cause CGT event J2 '
  + '(ITAA 1997 s 104-185), which this worksheet does not work out.';
const WARN_PERIOD = 'The Commissioner can extend the replacement asset period, and a later increase in capital proceeds under s 116-45(2) or '
  + '116-60(3) modifies it (ITAA 1997 s 104-190(1) and (2)); this worksheet uses the period s 104-190(1A) sets.';
const WARN_NO_REP = 'No replacement_assets were stated: CGT event J5 or J6 is worked out at the end of the replacement asset period '
  + '(ITAA 1997 ss 104-197(3) and 104-198(2)) from the replacement assets acquired and fourth element expenditure incurred by then.';
const WARN_J5_J6 = 'A capital gain from CGT event J5 or J6 is not a discount capital gain (ITAA 1997 s 115-25(3)(hb) and (hc)).';
const WARN_SHARES = 'The shares are acquired at the trigger event; if one has been owned for less than 12 months at a later CGT event, '
  + 'ss 115-25 and 115-40 apply as if it had been acquired at least 12 months before (ITAA 1997 s 115-34(1)(c)(i) and (2)).';
const WARN_PRECLUDED = 'A precluded asset (a depreciating asset, trading stock, a film copyright interest under s 118-30 or a registered emissions '
  + 'unit, s 122-25(3)) counts at its market value in the shares\' cost base, but s 122-70 does not carry its cost to the company: '
  + 'Division 40 and Division 70 decide that, outside this worksheet.';
const WARN_PROCEEDS = 'The disregarded gains and losses are worked out from each asset\'s stated capital proceeds: the market value of the shares '
  + 'and the liabilities undertaken that the preparer attributes to it.';

const DISPOSAL_AUTH = 'ITAA 1997 s 126-5(5) (and s 126-15(1)): the first element of the transferee\'s cost base and reduced cost base is the '
  + 'transferor\'s cost base and reduced cost base when the transferee acquired the asset';
const CREATION_AUTH = 'ITAA 1997 s 126-5(8) (and s 126-15(1)): the first element of the created asset\'s cost base and reduced cost base is the '
  + 'transferor\'s expenditure or incidental costs the table names for the event';
const COMPANY_AUTH = 'ITAA 1997 s 122-70(2): each asset other than a precluded asset has, in the company\'s hands, the transferor\'s cost base '
  + 'and reduced cost base when disposed of; for the discount tests the company is taken to have acquired it when the transferor did '
  + '(s 115-30(1) item 1)';
const SHARE_AUTH_ASSET = 'ITAA 1997 s 122-40(2): the first element of each share\'s cost base is the asset\'s cost base when disposed of, less the liabilities '
  + 'the company undertakes to discharge in respect of it, divided by the number of shares; the reduced cost base is worked out similarly';
const SHARE_AUTH_BUS = 'ITAA 1997 s 122-50(1): the first element of each share\'s cost base is the market values of the precluded assets and the cost bases of '
  + 'the other assets, less the liabilities the company undertakes to discharge in respect of them, divided by the number of shares; the '
  + 'reduced cost base is worked out similarly';

/** A non-negative decimal with its original scale (0..2) and whether zero carried '-'. @typedef {{c: bigint, dp: number, nz: boolean}} Dec */
const ZERO0 = /** @type {Dec} */ ({ c: 0n, dp: 0, nz: false });
/** @param {Dec} a @param {Dec} b @returns {Dec} */
const decAdd = (a, b) => {
  const c = a.c + b.c;
  return { c, dp: Math.max(a.dp, b.dp), nz: c === 0n && a.nz && b.nz };
};
/** @param {Dec} d */
const decCentsStr = (d) => (d.nz && d.c === 0n ? '-0.00' : shownCents(d.c));
/** @param {Dec} d */
const decRawStr = (d) => {
  const s = `${d.c / 100n}`;
  if (d.dp === 0) return s;
  const frac = String(d.c % 100n).padStart(2, '0').slice(0, d.dp);
  return `${s}.${frac}`;
};

/** @param {string} message @returns {never} */
const conflict = (message) => refuse('cgt_parcels.fact_conflict', message);
/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const leap = (/** @type {number} */ y) => y % 4 === 0;

/** ITAA 1997 anniversary of `day` shifted by `years`: 29 February becomes 1 March in a non-leap year.
 * @param {number} day @param {number} years */
function anniversary(day, years) {
  const [y, m, d] = formatDay(day).split('-').map(Number);
  return /** @type {number} */ (parseDate(m === 2 && d === 29 && !leap(y + years)
    ? `${y + years}-03-01`
    : `${y + years}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`));
}

/** Disregarded capital gain and loss for stated proceeds against `[cost, reduced]`.
 * @param {Dec} proceeds @param {Dec} cost @param {Dec} reduced */
function disregardedPair(proceeds, cost, reduced) {
  return {
    gain: proceeds.c > cost.c ? proceeds.c - cost.c : 0n,
    loss: reduced.c > proceeds.c ? reduced.c - proceeds.c : 0n,
  };
}

/** Stated facts of one roll-over or item, read in AA order. */
class Fields {
  /** @param {string} what @param {Record<string, unknown>} fields */
  constructor(what, fields) {
    this.what = what;
    this.fields = fields;
    /** @type {string[]} */
    this.taken = [];
  }

  /** @param {string} key @param {string} expected @returns {never} */
  invalid(key, expected) {
    return refuse('cgt_parcels.fact_invalid', `${this.what}: ${key} must be ${expected}.`);
  }

  /** @param {string} key */
  has(key) {
    this.taken.push(key);
    return Object.hasOwn(this.fields, key);
  }

  /** @param {string} key */
  required(key) {
    if (!Object.hasOwn(this.fields, key)) refuse('cgt_parcels.fact_missing', `${this.what}: ${key} is required.`);
    this.taken.push(key);
    return this.fields[key];
  }

  /** @param {string} key @returns {string} */
  text(key) {
    const value = this.required(key);
    return typeof value === 'string' && value.trim() ? value : this.invalid(key, 'a non-empty string');
  }

  /** @param {string} key @param {readonly string[]} allowed */
  choice(key, allowed) {
    const value = this.text(key);
    return allowed.includes(value) ? value : this.invalid(key, `one of ${allowed.join(', ')}`);
  }

  /** @param {string} key */
  yes(key) {
    const value = this.required(key);
    return typeof value === 'boolean' ? value : this.invalid(key, 'a JSON boolean');
  }

  /** @param {string} key */
  date(key) {
    return parseDate(this.required(key)) ?? this.invalid(key, 'a YYYY-MM-DD date from 1900 to 2100');
  }

  /** @param {string} key @param {boolean} optional @returns {Dec | null} */
  dec(key, optional) {
    if (optional && !this.has(key)) return null;
    const value = this.required(key);
    const parsed = typeof value === 'string' ? parseDecimal(value) : null;
    try {
      const c = money(parsed);
      const d = /** @type {{exponent: number, negative: boolean}} */ (parsed);
      return { c, dp: Math.max(0, -d.exponent), nz: d.negative };
    } catch {
      return this.invalid(key, 'a finite non-negative decimal string, at most 2dp and 1e12');
    }
  }

  noneLeft() {
    const extra = Object.keys(this.fields).find((k) => !this.taken.includes(k));
    if (extra !== undefined) refuse('input.field_unknown', `${this.what}: ${extra} is not a fact it takes beside its other facts.`);
  }
}

/** Date must fall within the selected Australian income year. @param {number} day @param {string} year @param {string} name */
function inYear(day, year, name) {
  const from = yearStart(Number(year.slice(0, 4)));
  const to = yearStart(Number(year.slice(0, 4)) + 1) - 1;
  if (day < from || day > to) conflict(`${name} must be in the ${year} income year, from ${formatDay(from)} to ${formatDay(to)}.`);
}

/** Subdivision 126-A disposal branch (events A1 and B1).
 * @param {Fields} f @param {string} year @param {string} transferor @param {string} event @param {number} eventDate
 * @returns {CgtRolloverResult} */
function mbDisposal(f, year, transferor, event, eventDate) {
  const transferorAcquired = f.date('transferor_acquired');
  if (transferorAcquired > eventDate) conflict('transferor_acquired must be on or before event_date.');
  if (transferorAcquired < PRE_CGT) {
    refuse('cgt_rollover.pre_cgt', 'The transferor acquired the asset before 20 September 1985, so the transferee is taken to have acquired it '
      + 'before that day (ITAA 1997 s 126-5(6)) and no cost base carries; this worksheet has nothing to work out.');
  }
  const costBase = /** @type {Dec} */ (f.dec('cost_base', false));
  const reducedCostBase = /** @type {Dec} */ (f.dec('reduced_cost_base', false));
  const assetClass = f.choice('asset_class', ['ordinary', 'collectable', 'personal_use']);
  const proceeds = f.dec('capital_proceeds', true);
  f.noneLeft();
  const disregarded = proceeds ? disregardedPair(proceeds, costBase, reducedCostBase) : null;
  const warnings = [WARN_DWELLING];
  if (transferorAcquired <= INDEXATION_LAST_DAY) warnings.push(WARN_INDEXED);
  if (transferor !== 'individual') warnings.push(WARN_ENTITY);
  return {
    period: year,
    amounts: { cost_base: decCentsStr(costBase), reduced_cost_base: decCentsStr(reducedCostBase),
      ...(disregarded ? { disregarded_capital_gain: shownCents(disregarded.gain), disregarded_capital_loss: shownCents(disregarded.loss) } : {}) },
    warnings, rollover: 'marriage_breakdown', transferor, event, acquired: formatDay(eventDate),
    authority: DISPOSAL_AUTH, acquired_for_discount: formatDay(transferorAcquired), asset_class: assetClass,
  };
}

/** Subdivision 126-A: marriage or relationship breakdown roll-over.
 * @param {Fields} f @param {string} year @returns {CgtRolloverResult} */
function marriageBreakdown(f, year) {
  const transferor = f.choice('transferor', ['individual', 'company', 'trustee']);
  const event = f.choice('event', ['A1', 'B1', 'D1', 'D2', 'D3', 'F1']);
  const eventDate = f.date('event_date');
  inYear(eventDate, year, 'event_date');
  const basis = f.choice('basis', CGT_ROLLOVER_BASES);
  if (AGREEMENT_BASES.includes(basis) && !f.yes('separated_and_breakdown_connected')) {
    refuse('cgt_rollover.not_available', 'There is no roll-over for something done under a financial agreement or a binding written agreement '
      + 'unless the spouses were separated with no reasonable likelihood of resuming cohabitation and the event happened because of reasons '
      + 'directly connected with the breakdown (ITAA 1997 ss 126-5(3A), 126-15(5) and 126-25).');
  }
  const disposal = event === 'A1' || event === 'B1';
  if (disposal && f.yes('trading_stock')) {
    refuse('cgt_rollover.not_available', "There is no roll-over for the transferor's trading stock (ITAA 1997 s 126-5(3)(a)).");
  }
  if (event === 'B1' && !f.yes('title_passes')) {
    refuse('cgt_rollover.not_available', 'There is no roll-over for CGT event B1 where title does not pass to the transferee at or before '
      + 'the end of the agreement (ITAA 1997 s 126-5(3)(b)).');
  }
  if (disposal) return mbDisposal(f, year, transferor, event, eventDate);
  const expenditure = /** @type {Dec} */ (f.dec('expenditure', false));
  f.noneLeft();
  const warnings = transferor === 'individual' ? [] : [WARN_ENTITY];
  const day = formatDay(eventDate);
  return {
    period: year,
    amounts: { cost_base: decCentsStr(expenditure), reduced_cost_base: decCentsStr(expenditure) },
    warnings, rollover: 'marriage_breakdown', transferor, event, acquired: day,
    authority: CREATION_AUTH, acquired_for_discount: day, asset_class: 'ordinary',
  };
}

/** List of 1 to 1,000 JSON objects. @param {unknown} value @param {string} name @returns {Record<string, unknown>[]} */
function objectList(value, name) {
  if (!Array.isArray(value) || !value.length || value.length > MOST || !value.every(isObject)) {
    refuse('cgt_parcels.fact_invalid', `facts: ${name} must be a list of 1 to ${MOST} objects.`);
  }
  return value;
}

/** @param {Fields} f @param {number} from @param {number} to @param {string} fromStr @param {string} toStr */
function parseReplacementAssets(f, from, to, fromStr, toStr) {
  if (!f.has('replacement_assets')) return null;
  const raw = objectList(f.required('replacement_assets'), 'replacement_assets');
  const repAssets = [];
  let totalIncurred = 0n;
  let qualCount = 0;
  for (const [i, row] of raw.entries()) {
    const what = `replacement asset ${i + 1}`;
    const rf = new Fields(what, row);
    const label = rf.text('label');
    const date = rf.date('date');
    const first = /** @type {Dec} */ (rf.dec('first_element_cost_base', false));
    const inc = rf.dec('incidental_costs', true) ?? ZERO0;
    const fourth = rf.dec('fourth_element_expenditure', true) ?? ZERO0;
    const qualifies = rf.yes('qualifies');
    rf.noneLeft();
    if (date < from || date > to) {
      conflict(`${what}: date must be in the replacement asset period, ${fromStr} to ${toStr} (ITAA 1997 s 104-190(1A)).`);
    }
    const incurred = decAdd(decAdd(first, inc), fourth);
    if (qualifies) {
      qualCount += 1;
      totalIncurred += incurred.c;
    }
    repAssets.push({ label, date: formatDay(date), amount_incurred: decRawStr(incurred), qualifies });
  }
  return { repAssets, totalIncurred, qualCount };
}

/** @param {Dec} disregarded @param {number} qualCount @param {bigint} totalIncurred */
function sbEndEvent(disregarded, qualCount, totalIncurred) {
  /** @type {string | null} */
  let cgtEvent = null;
  let endGain = 0n;
  if (qualCount === 0) {
    cgtEvent = 'J5';
    endGain = disregarded.c;
  } else if (totalIncurred < disregarded.c) {
    cgtEvent = 'J6';
    endGain = disregarded.c - totalIncurred;
  }
  return { cgtEvent, endGain };
}

/** Subdivision 152-E: small business roll-over and CGT events J5 and J6.
 * @param {Fields} f @param {string} year @returns {CgtRolloverResult} */
function smallBusiness(f, year) {
  if (!f.yes('basic_conditions_met')) {
    refuse('cgt_rollover.not_available', 'The small business roll-over needs the basic conditions in Subdivision 152-A for the gain '
      + '(ITAA 1997 s 152-410).');
  }
  const capitalGain = /** @type {Dec} */ (f.dec('capital_gain', false));
  const disregarded = /** @type {Dec} */ (f.dec('disregarded', false));
  if (disregarded.c === 0n || disregarded.c > capitalGain.c) {
    conflict('disregarded must be above nil and at most capital_gain: the roll-over disregards all or part of the gain (ITAA 1997 s 152-415).');
  }
  const lastEvent = f.date('last_cgt_event');
  inYear(lastEvent, year, 'last_cgt_event');
  const earnout = f.has('earnout_latest_due') ? f.date('earnout_latest_due') : null;
  if (earnout !== null && earnout < lastEvent) conflict('earnout_latest_due must be on or after last_cgt_event.');
  const from = anniversary(lastEvent, -1);
  const twoYears = anniversary(lastEvent, 2);
  const to = earnout === null ? twoYears : Math.max(twoYears, addMonths(earnout, 6));
  const [fromStr, toStr] = [formatDay(from), formatDay(to)];
  const rep = parseReplacementAssets(f, from, to, fromStr, toStr);
  f.noneLeft();
  const warnings = [WARN_J2, WARN_PERIOD];
  /** @type {Record<string, string>} */
  const baseAmounts = { capital_gain: decCentsStr(capitalGain), disregarded_capital_gain: decCentsStr(disregarded),
    remaining_capital_gain: shownCents(capitalGain.c - disregarded.c) };
  if (rep === null) {
    warnings.push(WARN_NO_REP);
    return { period: year, amounts: baseAmounts, warnings, rollover: 'small_business',
      replacement_asset_period: { from: fromStr, to: toStr }, cgt_event: null };
  }
  const { cgtEvent, endGain } = sbEndEvent(disregarded, rep.qualCount, rep.totalIncurred);
  if (cgtEvent !== null) warnings.push(WARN_J5_J6);
  /** @type {Record<string, string>} */
  const endAmounts = { ...baseAmounts, amount_incurred: shownCents(rep.totalIncurred), capital_gain_at_period_end: shownCents(endGain) };
  return {
    period: year, amounts: endAmounts, warnings, rollover: 'small_business',
    replacement_asset_period: { from: fromStr, to: toStr }, cgt_event: cgtEvent, cgt_event_date: toStr, replacement_assets: rep.repAssets,
  };
}

/** @param {Fields} f @param {number} eventDate */
function parseCompanyAssets(f, eventDate) {
  const rawAssets = objectList(f.has('assets') ? f.fields.assets : null, 'assets');
  const parsed = [];
  for (const [i, row] of rawAssets.entries()) {
    const what = `asset ${i + 1}`;
    const af = new Fields(what, row);
    const label = af.text('label');
    const acquired = af.date('acquired');
    const assetClass = af.choice('asset_class', ['ordinary', 'collectable', 'personal_use']);
    const costBase = /** @type {Dec} */ (af.dec('cost_base', false));
    const reducedCostBase = /** @type {Dec} */ (af.dec('reduced_cost_base', false));
    const marketValue = /** @type {Dec} */ (af.dec('market_value', false));
    const precluded = af.yes('precluded');
    const proceeds = af.dec('capital_proceeds', true);
    af.noneLeft();
    if (acquired > eventDate) conflict(`${what}: acquired must be on or before event_date.`);
    if (assetClass !== 'ordinary') {
      refuse('cgt_rollover.not_available', `${what}: Subdivision 122-A does not apply to a collectable or a personal use asset `
        + '(ITAA 1997 s 122-25(2) items 1(a) and 2(a)); this worksheet does not separate one out.');
    }
    if (acquired < PRE_CGT) {
      refuse('cgt_rollover.pre_cgt', `${what} was acquired before 20 September 1985: the shares are then taken to be acquired before that day in `
        + 'whole or part (ITAA 1997 ss 122-40(3), 122-55 and 122-60), which this worksheet does not work out.');
    }
    parsed.push({ label, acquired, costBase, reducedCostBase, marketValue, precluded, proceeds });
  }
  return parsed;
}

/** @param {ReturnType<typeof parseCompanyAssets>} parsed */
function sumCompanyAssets(parsed) {
  let costLimit = ZERO0;
  let reducedSum = 0n;
  let anyPrecluded = false;
  let anyProceeds = false;
  let anyIndexed = false;
  let hasDisregarded = false;
  let sumGain = 0n;
  let sumLoss = 0n;
  const outAssets = [];
  for (const a of parsed) {
    if (a.proceeds !== null) anyProceeds = true;
    if (a.precluded) {
      anyPrecluded = true;
      costLimit = decAdd(costLimit, a.marketValue);
      reducedSum += a.marketValue.c;
      outAssets.push({ label: a.label, precluded: true });
    } else {
      if (a.acquired <= INDEXATION_LAST_DAY) anyIndexed = true;
      costLimit = decAdd(costLimit, a.costBase);
      reducedSum += a.reducedCostBase.c;
      let dis = null;
      if (a.proceeds !== null) {
        hasDisregarded = true;
        dis = disregardedPair(a.proceeds, a.costBase, a.reducedCostBase);
        sumGain += dis.gain;
        sumLoss += dis.loss;
      }
      outAssets.push({
        label: a.label, precluded: false, cost_base: decCentsStr(a.costBase), reduced_cost_base: decCentsStr(a.reducedCostBase),
        acquired_for_discount: formatDay(a.acquired),
        ...(dis ? { disregarded_capital_gain: shownCents(dis.gain), disregarded_capital_loss: shownCents(dis.loss) } : {}),
      });
    }
  }
  return { costLimit, reducedSum, anyPrecluded, anyProceeds, anyIndexed, hasDisregarded, sumGain, sumLoss, outAssets };
}

/** @param {number} shares @param {Dec} liabilities @param {ReturnType<typeof sumCompanyAssets>} summary @param {string} caseKind */
function companyShareAmounts(shares, liabilities, summary, caseKind) {
  const { costLimit, reducedSum, hasDisregarded, sumGain, sumLoss } = summary;
  if (liabilities.c > costLimit.c) {
    const [item, basis] = caseKind === 'asset'
      ? ['1', "the asset's cost base"]
      : ['2', "the sum of the precluded assets' market values and the other assets' cost bases"];
    refuse('cgt_rollover.not_available', `The liabilities the company undertakes, ${decRawStr(liabilities)}, exceed what ITAA 1997 `
      + `s 122-35(${item}) item 1: ${basis}, ${decRawStr(costLimit)}, allows, so there is no roll-over.`);
  }
  const sharesCost = costLimit.c - liabilities.c;
  const sharesReduced = reducedSum > liabilities.c ? reducedSum - liabilities.c : 0n;
  const count = BigInt(shares);
  const perCost = (2n * sharesCost + count) / (2n * count);
  const perReduced = (2n * sharesReduced + count) / (2n * count);
  return {
    shares_cost_base: shownCents(sharesCost), shares_reduced_cost_base: shownCents(sharesReduced),
    cost_base_per_share: shownCents(perCost), reduced_cost_base_per_share: shownCents(perReduced),
    ...(hasDisregarded ? { disregarded_capital_gain: shownCents(sumGain), disregarded_capital_loss: shownCents(sumLoss) } : {}),
  };
}

/** Subdivision 122-A: disposal of an asset or business assets to a wholly-owned company.
 * @param {Fields} f @param {string} year @returns {CgtRolloverResult} */
function whollyOwnedCompany(f, year) {
  const transferor = f.choice('transferor', ['individual', 'trustee']);
  const caseKind = f.choice('case', ['asset', 'business']);
  if (!f.yes('conditions_met')) {
    refuse('cgt_rollover.not_available', 'The roll-over needs the conditions of ITAA 1997 ss 122-20 and 122-25: only non-redeemable shares '
      + '(and, for a disposal, liabilities undertaken) as consideration, of substantially the same market value, all the shares owned just '
      + 'after, a company that is not an exempt entity, and the residency requirements.');
  }
  const eventDate = f.date('event_date');
  inYear(eventDate, year, 'event_date');
  const shares = f.required('shares');
  if (typeof shares !== 'number' || !Number.isInteger(shares) || shares < 1 || shares > MAX_SHARES) {
    f.invalid('shares', 'a JSON integer from 1 to 1,000,000,000');
  }
  const liabilities = f.dec('liabilities', true) ?? ZERO0;
  const parsed = parseCompanyAssets(f, eventDate);
  f.noneLeft();
  if (caseKind === 'asset' && parsed.length !== 1) f.invalid('assets', 'a list of one asset when case is asset');
  if (caseKind === 'asset' && parsed[0].precluded) {
    refuse('cgt_rollover.not_available', 'Subdivision 122-A does not apply to the disposal of a precluded asset on its own '
      + '(ITAA 1997 s 122-25(2) item 1(c)).');
  }
  const summary = sumCompanyAssets(parsed);
  const warnings = [WARN_SHARES];
  if (summary.anyPrecluded) warnings.push(WARN_PRECLUDED);
  if (summary.anyProceeds) warnings.push(WARN_PROCEEDS);
  if (summary.anyIndexed) warnings.push(WARN_INDEXED);
  return {
    period: year, amounts: companyShareAmounts(shares, liabilities, summary, caseKind), warnings,
    rollover: 'wholly_owned_company', transferor, case: caseKind,
    shares_authority: caseKind === 'asset' ? SHARE_AUTH_ASSET : SHARE_AUTH_BUS,
    shares_acquired: formatDay(eventDate), company_authority: COMPANY_AUTH, assets: summary.outAssets,
  };
}

/**
 * @typedef {{period: string, rollover: string, amounts: Record<string, string>, warnings: string[], transferor?: string, event?: string,
 *   acquired?: string, authority?: string, acquired_for_discount?: string, asset_class?: string,
 *   replacement_asset_period?: {from: string, to: string}, cgt_event?: string | null, cgt_event_date?: string,
 *   replacement_assets?: {label: string, date: string, amount_incurred: string, qualifies: boolean}[],
 *   case?: string, shares_authority?: string, shares_acquired?: string, company_authority?: string,
 *   assets?: {label: string, precluded: boolean, cost_base?: string, reduced_cost_base?: string, acquired_for_discount?: string,
 *     disregarded_capital_gain?: string, disregarded_capital_loss?: string}[]}} CgtRolloverResult
 */

/** Roll-over consequences for one Subdivision 126-A, 152-E or 122-A CGT roll-over, from the command's call.
 * @param {{rollover: string, facts: Record<string, unknown>, year: string, scope_confirmed: boolean}} call
 * @returns {CgtRolloverResult} */
export function cgtRollover(call) {
  const fields = readFields(call, 'cgt-rollover', PARAMS);
  const year = scope(fields, CGT_ROLLOVER_YEARS);
  const rawFacts = field(fields, 'facts').value;
  if (!isObject(rawFacts)) refuse('cgt_rollover.facts_invalid', "facts must be a JSON object of the roll-over's facts.");
  const rollover = field(fields, 'rollover').value;
  const f = new Fields('facts', rawFacts);
  if (rollover === 'marriage_breakdown') return marriageBreakdown(f, year);
  if (rollover === 'small_business') return smallBusiness(f, year);
  if (rollover === 'wholly_owned_company') return whollyOwnedCompany(f, year);
  return refuse('cgt_rollover.rollover_invalid', 'rollover must be marriage_breakdown, small_business or wholly_owned_company; a scrip for '
    + 'scrip roll-over is a scrip_for_scrip event of cgt-cost-base-adjustments.');
}

/** Summary amounts of a `cgt-rollover` call for worked examples and boundary rows.
 * @param {Parameters<typeof cgtRollover>[0]} call */
export const cgtRolloverAmounts = (call) => cgtRollover(call).amounts;
