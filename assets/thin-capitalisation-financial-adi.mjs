// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Thin capitalisation for financial entities and ADIs: the `thin-capitalisation` command of
// ryanduguid/australian-accounting (main at 1c62498) ported for ITAA 1997 Subdivisions 820-B to 820-E, with each
// recurring share divided last so that an exact half cent stays one,
// read again on 2 December 2026 in compilation 268 (C2026C00471) as amended by Treasury Laws Amendment (Financial
// Reporting System Reform) Act 2026 (C2026A00061, Sch 1 items 41-45). General class investors stay on thin-capitalisation.mjs.

import { field, flag, readFields, refuse, scope } from './aa-command.mjs';
import {
  ZERO, lit, add, sub, mul, div, cents, cmp, max0, shown, total, fact, notUsed, missing, OLDER, PARAMS, OPTIONAL,
  THIN_CAPITALISATION_YEARS, deductions, checkUnused, required, optionalAmount, exemption, shares, testAndClass,
  decText, DEDUCTION_ROWS, associatesRefusal,
} from './thin-capitalisation.mjs';

/** @typedef {import('./thin-capitalisation.mjs').D} D */
/** @typedef {import('./aa-command.mjs').Field} Field */

export const THIN_CAPITALISATION_FINANCIAL_ADI_YEARS = THIN_CAPITALISATION_YEARS;

const FE_COMMON = [
  'whole_year', 'inward_investment_vehicle', 'average_debt_capital', 'average_associate_entity_debt',
  'average_borrowed_securities_amount', 'average_cost_free_debt_capital', 'average_assets',
  'average_excluded_equity_interests', 'average_associate_entity_equity', 'average_non_debt_liabilities',
  'average_zero_capital_amount', 'average_associate_entity_excess_amount', 'average_on_lent_amount',
];
const AVERAGE_WORLDWIDE = ['average_worldwide_debt', 'average_worldwide_equity'];
const STATEMENT = [
  'statement_worldwide_debt', 'statement_worldwide_equity', 'statement_worldwide_assets',
  'statement_average_australian_assets',
];
const ADI_WORLD = [
  'worldwide_capital_risk_weighted_assets', 'worldwide_capital_tier_1_prudential_capital_deductions',
  'group_average_tier_1_capital', 'group_average_risk_weighted_assets',
];

/** Refuses every input of Subdivisions 820-B to 820-E outside `uses`.
 * @param {Map<string, Field>} fields @param {string[]} uses @param {string} why */
function only(fields, uses, why) {
  const extra = OLDER.find((k) => !uses.includes(k) && fields.has(k));
  if (extra !== undefined) notUsed(extra, why);
}

/** `null` when none of `keys` is given, every value when all are, and a refusal naming the first missing one otherwise.
 * @param {Map<string, Field>} fields @param {string[]} keys @param {string} why @returns {D[] | null} */
function allOrNone(fields, keys, why) {
  if (keys.every((k) => !fields.has(k))) return null;
  return keys.map((k) => required(fields, k, why));
}

/** @param {Map<string, Field>} fields @param {string} key @param {string} why */
function statedFlag(fields, key, why) {
  if (!fields.has(key)) missing(`${key} is needed: ${why}.`);
  return flag(field(fields, key).value, key);
}

/** Part-year entities are not modelled (ss 820-120, 820-225, 820-330 and 820-420). @param {Map<string, Field>} fields */
function wholeYear(fields) {
  if (statedFlag(fields, 'whole_year',
    'Subdivisions 820-B to 820-E apply to an entity in its class for all of the income year (ss 820-85(1A), 820-185(1A), 820-300(1) and 820-395(1))')) {
    return;
  }
  refuse('thin_capitalisation.part_year_not_built',
    'An entity in its class for only part of the income year is tested period by period under ss 820-120, 820-225, 820-330 or 820-420 (or, where s 820-46(2) makes it a general class investor, under Subdivision 820-AA), which this worksheet does not apply.');
}

/** @param {string} what @returns {never} */
const notWorkedOut = (what) => refuse('thin_capitalisation.amount_not_worked_out', what);

/** Proportionate disallowance over average debt (ss 820-115(3), 820-220(3), 820-325 and 820-415).
 * @param {Array<[string, D]>} steps @param {string} excessId @param {string} authority @param {D} dd @param {D} excess @param {D} avg */
function proportionate(steps, excessId, authority, dd, excess, avg) {
  let disallowed = ZERO;
  if (cmp(excess, ZERO) !== 0) {
    if (cmp(avg, ZERO) <= 0) {
      fact(`average debt is nil, so the ${excessId} cannot be spread over it (${authority}).`);
    }
    const raw = div(mul(dd, excess), avg);
    disallowed = cmp(raw, dd) > 0 ? dd : raw;
  }
  steps.push(['total_disallowed_amount', disallowed], ['allowed_debt_deductions', sub(dd, cents(disallowed))]);
}

/** The method statements the class and vehicle status select, and the fields they use.
 * @param {Map<string, Field>} fields @param {string} c */
function financialCase(fields, c) {
  const vehicle = statedFlag(fields, 'inward_investment_vehicle',
    'it settles which method statements apply (ss 820-90, 820-185(2) and 820-190)');
  const outwardClass = c === 'outward_investing_financial_entity';
  const outwardOnly = outwardClass && !vehicle;
  const investor = !outwardClass && !vehicle;
  const uses = [...FE_COMMON];
  if (outwardClass) uses.push('average_controlled_foreign_entity_debt', 'average_controlled_foreign_entity_equity');
  if (investor) uses.push('average_pe_associate_entity_debt');
  if (outwardOnly) uses.push(...AVERAGE_WORLDWIDE);
  else uses.push(...STATEMENT, 'audited_consolidated_statements');
  only(fields, uses, "it is not in the method statements for the entity's case (ss 820-85 to 820-111 or 820-185 to 820-219)");
  wholeYear(fields);
  return { vehicle, outwardClass, outwardOnly, investor };
}

/** Whether audited consolidated statements exist, which the statement worldwide figures need. Without them the worldwide
 * gearing debt amount is unavailable and no statement figures exist to state (ss 820-90(3)(b), 820-190(2)(b) and 820-933).
 * @param {Map<string, Field>} fields @param {boolean} outwardOnly @param {boolean} haveWorldwide */
function auditedStatements(fields, outwardOnly, haveWorldwide) {
  if (outwardOnly) return true;
  const stated = haveWorldwide || fields.has('audited_consolidated_statements');
  const audited = !stated || statedFlag(fields, 'audited_consolidated_statements',
    'without audited consolidated financial statements the worldwide gearing debt amount is not available (ss 820-90(3)(b) and 820-190(2)(b))');
  if (audited && !haveWorldwide && stated) {
    notUsed('audited_consolidated_statements',
      'with audited consolidated financial statements, state the statement worldwide figures (ss 820-90(3) and 820-190(2)); without them, state false');
  }
  return audited;
}

/** The worldwide gearing debt amount, or null when it is unavailable. Its ratios go to `rates` at full precision, so a share
 * just above 0.5 never reads as 0.5 (ss 820-90(3)(c) and 820-190(2)(c)).
 * @param {D[] | null} w @param {boolean} outwardOnly @param {boolean} audited @param {D} totalDebtBase
 * @param {D} zero @param {D} excessAmount @param {Array<[string, D]>} steps @param {Record<string, string>} rates @returns {D | null} */
function worldwideGearing(w, outwardOnly, audited, totalDebtBase, zero, excessAmount, steps, rates) {
  /** @type {D | null} */
  let g = null;
  if (w !== null && cmp(w[1], ZERO) > 0) {
    let available = true;
    if (!outwardOnly) {
      if (cmp(w[2], ZERO) <= 0 || !audited) {
        available = false;
      } else {
        const share = div(w[3], w[2]);
        rates.australian_assets_share = decText(share);
        available = cmp(share, lit('0.5')) <= 0;
      }
    }
    if (available) {
      const ratio = div(w[0], w[1]);
      // ratio / (1 + ratio) is debt / (debt + equity), divided last so that an exact half cent stays one.
      g = add(add(div(mul(totalDebtBase, w[0]), add(w[0], w[1])), zero), excessAmount);
      rates.worldwide_gearing_ratio = decText(ratio);
      steps.push(['worldwide_gearing_debt_amount', g]);
    }
  }
  return g;
}

/** The excess over the worldwide gearing debt amount and the average debt, both times worldwide debt plus equity, so that the
 * gearing share is not rounded first. @param {D[]} w @param {D} debt the adjusted average debt less the amounts the gearing
 * debt amount adds whole @param {D} base the total debt base @param {D} avg @returns {[D, D]} */
function gearedExcess(w, debt, base, avg) {
  const by = add(w[0], w[1]);
  return [max0(sub(mul(debt, by), mul(base, w[0]))), mul(avg, by)];
}

/** Subdivisions 820-B and 820-C: financial entity (non-ADI) maximum allowable debt test.
 * @param {Map<string, Field>} fields @param {string} c @param {D} dd @param {Array<[string, D]>} steps */
function financialWork(fields, c, dd, steps) {
  const { outwardClass, outwardOnly, investor } = financialCase(fields, c);
  /** @type {Record<string, string>} */
  const rates = { total_debt_fraction: '15/16', on_lent_fraction: '3/5' };

  const need = (/** @type {string} */ k) => required(fields, k, 'the method statement uses it; state 0.00 if none');
  const debtCapital = need('average_debt_capital');
  const assocDebt = need('average_associate_entity_debt');
  const peAssocDebt = investor ? need('average_pe_associate_entity_debt') : null;
  const borrowed = need('average_borrowed_securities_amount');
  const costFree = need('average_cost_free_debt_capital');
  const assets = need('average_assets');
  const excluded = need('average_excluded_equity_interests');
  const assocEquity = need('average_associate_entity_equity');
  const ndl = need('average_non_debt_liabilities');
  const zero = need('average_zero_capital_amount');
  const excessAmount = need('average_associate_entity_excess_amount');
  const onLent = need('average_on_lent_amount');
  const cfeDebt = outwardClass ? need('average_controlled_foreign_entity_debt') : ZERO;
  const cfeEquity = outwardClass ? need('average_controlled_foreign_entity_equity') : ZERO;

  const w = allOrNone(fields, outwardOnly ? AVERAGE_WORLDWIDE : STATEMENT, 'the worldwide gearing debt amount uses all of them');
  const audited = auditedStatements(fields, outwardOnly, w !== null);

  const aad = add(add(sub(sub(debtCapital, peAssocDebt ?? assocDebt), cfeDebt), borrowed), costFree);
  const totalDebtBase = max0(sub(sub(sub(sub(sub(sub(sub(assets, excluded), assocDebt), assocEquity), cfeDebt), cfeEquity), ndl), zero));
  const tda = add(add(div(mul(totalDebtBase, lit('15')), lit('16')), zero), excessAmount);
  const onLentBase = max0(sub(sub(sub(sub(sub(sub(assets, excluded), assocEquity), cfeDebt), cfeEquity), ndl), onLent));
  const onLentAfter = sub(add(div(mul(onLentBase, lit('3')), lit('5')), onLent), assocDebt);
  const ola = add(investor ? max0(onLentAfter) : onLentAfter, excessAmount);
  const sh = cmp(ola, tda) < 0 ? ola : tda;
  steps.push(
    ['adjusted_average_debt', aad],
    ['total_debt_base', totalDebtBase],
    ['total_debt_amount', tda],
    ['on_lent_base', onLentBase],
    ['adjusted_on_lent_amount', ola],
    ['safe_harbour_debt_amount', sh],
  );

  const g = worldwideGearing(w, outwardOnly, audited, totalDebtBase, zero, excessAmount, steps, rates);

  const mad = g !== null && cmp(g, sh) > 0 ? g : sh;
  steps.push(['maximum_allowable_debt', mad]);
  const ex = cmp(aad, ZERO) > 0 ? max0(sub(aad, mad)) : ZERO;
  if (cmp(ex, ZERO) !== 0 && w === null && audited) {
    notWorkedOut('Adjusted average debt exceeds the safe harbour debt amount, and the maximum allowable debt is the greatest of it and the worldwide gearing debt amount (ss 820-90 and 820-190), which was not stated: the disallowed amount is not worked out. State the worldwide figures (ss 820-110, 820-111, 820-217 or 820-219).');
  }
  const avg = add(debtCapital, costFree);
  steps.push(['excess_debt', ex], ['average_debt', avg]);
  const [excess, average] = w !== null && g !== null && mad === g
    ? gearedExcess(w, sub(sub(aad, zero), excessAmount), totalDebtBase, avg) : [ex, avg];
  proportionate(steps, 'excess_debt', `s 820-${outwardClass ? '115' : '220'}(3): each debt deduction x excess debt / average debt`, dd, excess, average);
  return rates;
}

/** The worldwide capital amount's inputs for an outward ADI.
 * @param {Map<string, Field>} fields @param {boolean} outward */
function adiWorldwide(fields, outward) {
  let controlled = false;
  /** @type {D[] | null} */
  let w = null;
  if (outward) {
    controlled = statedFlag(fields, 'foreign_controlled_australian_entity',
      'the worldwide capital amount is not available to a foreign controlled Australian entity (s 820-320(1))');
    w = allOrNone(fields, ADI_WORLD, 'the worldwide capital amount uses all of them');
    if (controlled && w !== null) {
      notUsed('worldwide_capital_risk_weighted_assets',
        'the worldwide capital amount does not apply to a foreign controlled Australian entity (s 820-320(1))');
    }
    if (w !== null && cmp(w[3], ZERO) <= 0) {
      fact('group_average_risk_weighted_assets must be above nil (s 820-320(3)).');
    }
  }
  return { controlled, w };
}

/** The capital amounts the minimum capital amount is the least of, and those that were not stated.
 * @param {D} sh @param {D[] | null} w @param {boolean} controlled @param {boolean} outward
 * @param {D | null} arm @param {Array<[string, D]>} steps @param {Record<string, string>} rates */
function adiCandidates(sh, w, controlled, outward, arm, steps, rates) {
  const candidates = [sh];
  /** @type {string[]} */
  const missingList = [];
  if (outward) {
    if (w !== null) {
      const ratio = div(w[2], w[3]);
      const wc = add(div(mul(w[0], w[2]), w[3]), w[1]);
      rates.worldwide_group_capital_ratio = decText(ratio);
      steps.push(['worldwide_capital_amount', wc]);
      candidates.push(wc);
    } else if (!controlled) {
      missingList.push('the worldwide capital amount (s 820-320)');
    }
  }
  if (arm !== null) {
    candidates.push(arm);
  } else {
    missingList.push(outward ? "the arm's length capital amount (s 820-315)" : "the arm's length capital amount (s 820-410)");
  }

  return { candidates, missingList };
}

/** Subdivisions 820-D and 820-E: ADI minimum capital amount test.
 * @param {Map<string, Field>} fields @param {string} c @param {D} dd @param {Array<[string, D]>} steps */
function adiWork(fields, c, dd, steps) {
  const outward = c === 'outward_investing_adi';
  const uses = [
    'whole_year', 'average_debt_capital', 'average_adi_equity_capital', 'average_risk_weighted_assets', 'arm_length_capital_amount',
    ...(outward
      ? ['average_controlled_foreign_entity_equity', 'average_tier_1_prudential_capital_deductions', 'foreign_controlled_australian_entity', ...ADI_WORLD]
      : ['average_interest_free_pe_loans']),
  ];
  only(fields, uses, "it is not in the provisions for the ADI's class (ss 820-300 to 820-325 or 820-395 to 820-415)");
  wholeYear(fields);

  const need = (/** @type {string} */ k) => required(fields, k, 'the provision uses it; state 0.00 if none');
  const debtCapital = need('average_debt_capital');
  const equity = need('average_adi_equity_capital');
  const rwa = need('average_risk_weighted_assets');
  const arm = optionalAmount(fields, 'arm_length_capital_amount');
  const second = need(outward ? 'average_controlled_foreign_entity_equity' : 'average_interest_free_pe_loans');
  const t1 = outward ? need('average_tier_1_prudential_capital_deductions') : null;

  const { controlled, w } = adiWorldwide(fields, outward);

  const eq = outward ? sub(equity, second) : add(equity, second);
  const sh = t1 !== null ? add(mul(lit('0.06'), rwa), t1) : mul(lit('0.06'), rwa);
  steps.push([outward ? 'adjusted_average_equity_capital' : 'average_equity_capital', eq], ['safe_harbour_capital_amount', sh]);

  /** @type {Record<string, string>} */
  const rates = { safe_harbour_capital_rate: '0.06' };
  const { candidates, missingList } = adiCandidates(sh, w, controlled, outward, arm, steps, rates);
  const least = candidates.reduce((best, v) => (cmp(v, best) < 0 ? v : best), sh);
  steps.push(['minimum_capital_amount', least]);
  const shortfall = max0(sub(least, eq));
  if (cmp(shortfall, ZERO) !== 0 && missingList.length > 0) {
    notWorkedOut(`The ADI's equity capital is below the amounts worked out, but the minimum capital amount is the least of them all and ${missingList.join(' and ')} was not stated: a judgement this worksheet does not make, so the disallowed amount is not worked out.`);
  }
  steps.push(['capital_shortfall', shortfall], ['average_debt', debtCapital]);
  const disAuth = outward
    ? 's 820-325: each debt deduction x capital shortfall / average debt'
    : 's 820-415: each debt deduction (other than an allowable OB deduction) x capital shortfall / average debt';
  if (w !== null && least === candidates[1]) {
    // Both sides of the fraction times the group's risk-weighted assets, so that its capital ratio is not rounded first.
    const under = add(mul(w[0], w[2]), mul(sub(w[1], eq), w[3]));
    proportionate(steps, 'capital_shortfall', disAuth, dd, max0(under), mul(debtCapital, w[3]));
  } else {
    proportionate(steps, 'capital_shortfall', disAuth, dd, shortfall, debtCapital);
  }
  return rates;
}

/**
 * Thin capitalisation for financial entities (non-ADI) and ADIs under Subdivisions 820-B to 820-E.
 * @param {Record<string, unknown>} call
 */
export function thinCapitalisationFinancialAdi(call) {
  const fields = readFields(call, 'thin-capitalisation', PARAMS, OPTIONAL);
  const year = scope(fields, THIN_CAPITALISATION_FINANCIAL_ADI_YEARS);
  const { t, c, general } = testAndClass(fields);
  if (general) {
    refuse('thin_capitalisation.general_class_not_on_page',
      'A general class investor or an entity no Subdivision covers takes Subdivision 820-AA on the thin capitalisation page, which this page does not work.');
  }
  if (flag(field(fields, 'plantation_forestry_entity').value, 'plantation_forestry_entity')) {
    refuse('thin_capitalisation.plantation_forestry',
      'An Australian plantation forestry entity stays under Division 820 as it stood before the 2024 amendments (Treasury Laws Amendment (Making Multinationals Pay Their Fair Share—Integrity and Transparency) Act 2024 Schedule 2 item 146), which this worksheet does not apply.');
  }
  const items = deductions(field(fields, 'debt_deductions').value, t);
  checkUnused(fields, t, false);
  const dd = total(items.map((x) => x.amount));
  if (flag(field(fields, 'outward_investor_only').value, 'outward_investor_only')
    && (c.startsWith('inward') || (fields.has('inward_investment_vehicle') && flag(field(fields, 'inward_investment_vehicle').value, 'inward_investment_vehicle')))) {
    fact('outward_investor_only cannot be true for an inward investing entity, an inward investment vehicle (financial) included (ss 820-37(1)(b) and 820-185(2)).');
  }
  const { reason, ratio } = exemption(fields, true, dd);

  /** @type {Array<[string, D]>} */
  const steps = [['debt_deductions', dd]];
  /** @type {Record<string, string>} */
  let rates = {};
  if (reason !== null) {
    rates = { de_minimis_threshold: '2000000', assets_threshold: '0.9' };
    steps.push(['total_disallowed_amount', ZERO], ['allowed_debt_deductions', dd]);
  } else if (t === 'third_party_debt') {
    only(fields, ['whole_year'],
      'the third party debt test compares debt deductions with the third party earnings limit alone (ss 820-115(1) and 820-220(1))');
    wholeYear(fields);
    const limit = total(items.filter((x) => x.thirdParty === true).map((x) => x.amount));
    const disallowed = max0(sub(dd, limit));
    steps.push(['third_party_earnings_limit', limit], ['total_disallowed_amount', disallowed], ['allowed_debt_deductions', sub(dd, disallowed)]);
  } else if (c.endsWith('_adi')) {
    rates = adiWork(fields, c, dd, steps);
  } else {
    rates = financialWork(fields, c, dd, steps);
  }
  const disallowed = /** @type {[string, D]} */ (steps.find(([id]) => id === 'total_disallowed_amount'))[1];
  return {
    year,
    amounts: Object.fromEntries(steps.map(([id, v]) => [id, shown(v)])),
    rates,
    test: t,
    exemption: reason,
    ...(ratio ? { australian_assets_ratio: decText(ratio) } : {}),
    debt_deductions: shares(items, disallowed, dd),
  };
}

/** The amounts a boundary case on the page states. @param {Record<string, unknown>} call */
export function thinCapitalisationFinancialAdiAmounts(call) {
  const { amounts, rates, exemption } = thinCapitalisationFinancialAdi(call);
  const ratios = Object.fromEntries(RATIO_WORDS.filter(([key]) => key in rates).map(([key]) => [key, rates[key]])); // eslint-disable-line security/detect-object-injection -- key is a fixed name from RATIO_WORDS
  return { ...amounts, ...ratios, exempt: exemption !== null };
}

const FE_FORM = /** @type {const} */ ([
  ['average_debt_capital', 'fe-debt-capital'],
  ['average_associate_entity_debt', 'fe-assoc-debt'],
  ['average_borrowed_securities_amount', 'fe-borrowed'],
  ['average_cost_free_debt_capital', 'fe-cost-free'],
  ['average_assets', 'fe-assets'],
  ['average_excluded_equity_interests', 'fe-excluded-equity'],
  ['average_associate_entity_equity', 'fe-assoc-equity'],
  ['average_non_debt_liabilities', 'fe-ndl'],
  ['average_zero_capital_amount', 'fe-zero'],
  ['average_associate_entity_excess_amount', 'fe-excess'],
  ['average_on_lent_amount', 'fe-on-lent'],
]);
const OV_STMT_FORM = /** @type {const} */ ([
  ['statement_worldwide_debt', 'ov-stmt-debt'],
  ['statement_worldwide_equity', 'ov-stmt-equity'],
  ['statement_worldwide_assets', 'ov-stmt-assets'],
  ['statement_average_australian_assets', 'ov-stmt-aus'],
]);
const INWARD_STMT_FORM = OV_STMT_FORM.map(([key, name]) => [key, name.replace('ov-', '')]);
const ADI_WORLD_FORM = /** @type {const} */ ([
  ['worldwide_capital_risk_weighted_assets', 'wc-rwa'],
  ['worldwide_capital_tier_1_prudential_capital_deductions', 'wc-t1-deductions'],
  ['group_average_tier_1_capital', 'group-t1-capital'],
  ['group_average_risk_weighted_assets', 'group-rwa'],
]);

const CLASS_NAMES = new Map([
  ['outward_investing_financial_entity', 'an outward investing financial entity (non-ADI)'],
  ['inward_investing_financial_entity', 'an inward investing financial entity (non-ADI)'],
  ['outward_investing_adi', 'an outward investing ADI'],
  ['inward_investing_adi', 'an inward investing ADI'],
]);
const TEST_NAMES = new Map([
  ['maximum_allowable_debt', 'maximum allowable debt test'],
  ['third_party_debt', 'third party debt test'],
  ['minimum_capital_amount', 'minimum capital amount test'],
]);
const INPUT_WORDS = /** @type {const} */ ([
  ['average_debt_capital', 'average debt capital'],
  ['average_associate_entity_debt', 'average associate entity debt'],
  ['average_pe_associate_entity_debt', 'average PE associate entity debt'],
  ['average_controlled_foreign_entity_debt', 'controlled foreign entity debt'],
  ['average_borrowed_securities_amount', 'borrowed securities amount'],
  ['average_cost_free_debt_capital', 'cost-free debt capital'],
  ['average_assets', 'average assets'],
  ['average_excluded_equity_interests', 'excluded equity interests'],
  ['average_associate_entity_equity', 'associate entity equity'],
  ['average_controlled_foreign_entity_equity', 'controlled foreign entity equity'],
  ['average_non_debt_liabilities', 'non-debt liabilities'],
  ['average_zero_capital_amount', 'zero-capital amount'],
  ['average_associate_entity_excess_amount', 'associate entity excess amount'],
  ['average_on_lent_amount', 'on-lent amount'],
  ['average_worldwide_debt', 'average worldwide debt'],
  ['average_worldwide_equity', 'average worldwide equity'],
  ['statement_worldwide_debt', 'statement worldwide debt'],
  ['statement_worldwide_equity', 'statement worldwide equity'],
  ['statement_worldwide_assets', 'statement worldwide assets'],
  ['statement_average_australian_assets', 'statement average Australian assets'],
  ['average_adi_equity_capital', 'average ADI equity capital'],
  ['average_interest_free_pe_loans', 'interest-free PE loans'],
  ['average_risk_weighted_assets', 'average risk-weighted assets'],
  ['average_tier_1_prudential_capital_deductions', 'tier 1 prudential capital deductions'],
  ['worldwide_capital_risk_weighted_assets', 'worldwide capital risk-weighted assets'],
  ['worldwide_capital_tier_1_prudential_capital_deductions', 'worldwide tier 1 prudential capital deductions'],
  ['group_average_tier_1_capital', 'group average tier 1 capital'],
  ['group_average_risk_weighted_assets', 'group average risk-weighted assets'],
  ['arm_length_capital_amount', "arm's length capital amount"],
]);
const RESULT_WORDS = /** @type {const} */ ([
  ['adjusted_average_debt', 'Adjusted average debt'],
  ['total_debt_base', 'Total debt base'],
  ['total_debt_amount', 'Total debt amount'],
  ['on_lent_base', 'On-lent base'],
  ['adjusted_on_lent_amount', 'Adjusted on-lent amount'],
  ['safe_harbour_debt_amount', 'Safe harbour debt amount'],
  ['worldwide_gearing_debt_amount', 'Worldwide gearing debt amount'],
  ['maximum_allowable_debt', 'Maximum allowable debt'],
  ['excess_debt', 'Excess debt'],
  ['adjusted_average_equity_capital', 'Adjusted average equity capital'],
  ['average_equity_capital', 'Average equity capital'],
  ['safe_harbour_capital_amount', 'Safe harbour capital amount'],
  ['worldwide_capital_amount', 'Worldwide capital amount'],
  ['minimum_capital_amount', 'Minimum capital amount'],
  ['capital_shortfall', 'Capital shortfall'],
  ['average_debt', 'Average debt'],
  ['third_party_earnings_limit', 'Third party earnings limit'],
]);
const RATIO_WORDS = /** @type {const} */ ([
  ['australian_assets_share', 'Australian assets share of statement worldwide assets'],
  ['worldwide_gearing_ratio', 'Worldwide gearing ratio'],
  ['worldwide_group_capital_ratio', 'Worldwide group capital ratio'],
]);

/** A ratio as the command writes it, without its E notation, cut (never rounded) after 12 decimal places so a share just above 0.5 never reads as 0.5.
 * @param {string} text */
const ratioShown = (text) => {
  if (/E\+|^0E/.test(text)) return String(Number(text));
  const [digits, power] = text.split('E-');
  const plain = power ? `0.${'0'.repeat(Number(power) - 1)}${digits.replace('.', '')}` : text;
  const [whole, fraction = ''] = plain.split('.');
  return fraction.length > 12 ? `${whole}.${fraction.slice(0, 12)}…` : plain;
};

/** The ADI fields of the page's call.
 * @param {(name: string) => string} value @param {Record<string, unknown>} call @param {boolean} isOutwardClass */
function adiFormCall(value, call, isOutwardClass) {
  Object.assign(call, {
    average_debt_capital: value('adi-debt-capital'),
    average_adi_equity_capital: value('adi-equity-capital'),
    average_risk_weighted_assets: value('adi-rwa'),
  });
  if (value('adi-arm-length') !== '') call.arm_length_capital_amount = value('adi-arm-length');
  if (isOutwardClass) {
    const controlled = value('foreign-controlled') === 'yes';
    call.average_controlled_foreign_entity_equity = value('adi-cfe-equity');
    call.average_tier_1_prudential_capital_deductions = value('adi-t1-deductions');
    call.foreign_controlled_australian_entity = controlled;
    if (!controlled) for (const [key, name] of ADI_WORLD_FORM) if (value(name) !== '') call[key] = value(name); // eslint-disable-line security/detect-object-injection -- key comes from this module's own field lists
  } else {
    call.average_interest_free_pe_loans = value('adi-pe-loans');
  }
  return call;
}

/** The command's call from the page's form: the selected class and test inputs, leaving inactive or blank optional fields out.
 * @param {(name: string) => string} value */
export function thinCapitalisationFinancialAdiFormInput(value) {
  const c = value('class');
  const adi = c.endsWith('_adi');
  const t = adi ? 'minimum_capital_amount' : value('test');
  const isOutwardClass = c.startsWith('outward_');
  const outwardOnly = isOutwardClass && value('outward') === 'yes';
  /** @type {Record<string, unknown>} */
  const call = {
    test: t,
    entity_class: c,
    plantation_forestry_entity: false,
    special_purpose_entity: value('special') === 'yes',
    outward_investor_only: outwardOnly,
    associate_inclusive_debt_deductions: value('associates'),
    debt_deductions: DEDUCTION_ROWS.filter((n) => value(`amount-${n}`) !== '').map((n) => ({
      label: value(`label-${n}`) || `Debt deduction ${n}`,
      amount: value(`amount-${n}`),
      ...(t === 'third_party_debt' ? { third_party: value(`third-${n}`) === 'yes' } : {}),
    })),
    year: value('year'),
    scope_confirmed: true,
    whole_year: value('whole-year') === 'yes',
  };
  if (outwardOnly) Object.assign(call, { average_australian_assets: value('australian-assets'), average_total_assets: value('total-assets') });
  if (t === 'third_party_debt') return call;
  if (adi) return adiFormCall(value, call, isOutwardClass);
  const vehicle = value('vehicle') === 'yes';
  call.inward_investment_vehicle = vehicle;
  for (const [key, name] of FE_FORM) call[key] = value(name); // eslint-disable-line security/detect-object-injection -- key comes from this module's own field lists
  if (isOutwardClass) {
    call.average_controlled_foreign_entity_debt = value('fe-cfe-debt');
    call.average_controlled_foreign_entity_equity = value('fe-cfe-equity');
    if (!vehicle) {
      for (const [key, name] of [['average_worldwide_debt', 'ww-debt'], ['average_worldwide_equity', 'ww-equity']]) {
        if (value(name) !== '') call[key] = value(name); // eslint-disable-line security/detect-object-injection -- key comes from this module's own field lists
      }
    } else {
      const hasStmt = OV_STMT_FORM.some(([, name]) => value(name) !== '');
      for (const [key, name] of OV_STMT_FORM) if (value(name) !== '') call[key] = value(name); // eslint-disable-line security/detect-object-injection -- key comes from this module's own field lists
      if (hasStmt || value('ov-audited') === 'no') call.audited_consolidated_statements = value('ov-audited') === 'yes';
    }
  } else {
    if (!vehicle) call.average_pe_associate_entity_debt = value('fe-pe-assoc-debt');
    const hasStmt = INWARD_STMT_FORM.some(([, name]) => value(name) !== '');
    for (const [key, name] of INWARD_STMT_FORM) if (value(name) !== '') call[key] = value(name); // eslint-disable-line security/detect-object-injection -- key comes from this module's own field lists
    if (hasStmt || value('audited') === 'no') call.audited_consolidated_statements = value('audited') === 'yes';
  }
  return call;
}

/** How the page writes a call. @param {Record<string, any>} x @param {(value: number) => string} aud */
export function thinCapitalisationFinancialAdiInputsText(x, aud) {
  const money = (/** @type {string} */ key) => aud(Number(x[key])); // eslint-disable-line security/detect-object-injection -- key comes from this module's own field lists
  const items = x.debt_deductions.map((/** @type {Record<string, any>} */ d) => `${d.label} ${aud(Number(d.amount))}`
    + `${d.third_party === undefined ? '' : d.third_party ? ' (third party debt)' : ' (not third party debt)'}`);
  const parts = [
    x.year,
    TEST_NAMES.get(x.test),
    CLASS_NAMES.get(x.entity_class),
    x.whole_year ? 'whole income year' : 'part of the income year',
    x.special_purpose_entity ? 'a special purpose entity' : 'not a special purpose entity',
    x.outward_investor_only ? `outward investor only, average Australian assets ${money('average_australian_assets')} of ${money('average_total_assets')}`
      : 'not using the 90% assets threshold',
    `debt deductions ${items.join(', ')}`,
    `debt deductions with associates ${money('associate_inclusive_debt_deductions')}`,
  ];
  if (x.inward_investment_vehicle !== undefined) parts.push(x.inward_investment_vehicle ? 'an inward investment vehicle' : 'not an inward investment vehicle');
  if (x.foreign_controlled_australian_entity !== undefined) parts.push(x.foreign_controlled_australian_entity ? 'foreign controlled Australian entity' : 'not foreign controlled');
  for (const [key, words] of INPUT_WORDS) if (x[key] !== undefined) parts.push(`${words} ${money(key)}`); // eslint-disable-line security/detect-object-injection -- key comes from this module's own field lists
  if (x.audited_consolidated_statements !== undefined) parts.push(x.audited_consolidated_statements ? 'audited consolidated statements' : 'not audited consolidated statements');
  return parts.join('; ');
}

/** The page's result. @param {(name: string) => string} value @param {(value: number) => string} aud */
export function thinCapitalisationFinancialAdiResult(value, aud) {
  const input = thinCapitalisationFinancialAdiFormInput(value);
  let r;
  try { r = thinCapitalisationFinancialAdi(input); } catch (error) {
    const [, key, why] = /^(\w+) is needed: (.* uses) all of them\.$/.exec(/** @type {Error} */ (error).message) ?? [];
    const statement = value('class').startsWith('outward_') ? OV_STMT_FORM : INWARD_STMT_FORM;
    const [, name] = [...statement, ...ADI_WORLD_FORM].find(([k]) => k === key) ?? [];
    if (!name) return associatesRefusal(error);
    throw Object.assign(/** @type {Error} */ (error), { message: `Enter the ${INPUT_WORDS.find(([k]) => k === key)?.[1]}: ${why} all 4 figures.`, field: name });
  }
  const money = (/** @type {string} */ text) => aud(Number(text));
  const a = new Map(Object.entries(r.amounts));
  /** @type {Array<[string, string]>} */
  const rows = [
    ['Debt deductions disallowed', money(r.amounts.total_disallowed_amount)],
    ['Debt deductions allowed', money(r.amounts.allowed_debt_deductions)],
    ['Debt deductions', money(r.amounts.debt_deductions)],
  ];
  for (const [key, words] of RESULT_WORDS) if (a.has(key)) rows.push([words, money(/** @type {string} */ (a.get(key)))]);
  for (const [key, words] of RATIO_WORDS) if (key in r.rates) rows.push([words, ratioShown(r.rates[key])]); // eslint-disable-line security/detect-object-injection -- key is a fixed name from RATIO_WORDS
  rows.push(['Exemption', r.exemption ?? 'None']);
  return {
    inputs: thinCapitalisationFinancialAdiInputsText(input, aud),
    principal: 0,
    rows,
    tables: { deductions: r.debt_deductions.map((d) => [d.label, money(d.amount), money(d.disallowed), money(d.allowed)]) },
  };
}
