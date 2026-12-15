// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Taxable value, grossed-up value, FBT and standalone reportable fringe benefits amount for one
// housing fringe benefit under Division 6 (ss 25-28), s 5B, s 58ZC, s 135P and s 149A of the
// Fringe Benefits Tax Assessment Act 1986 (Compilation No. 97, C2026C00332, 1 July 2026).
// The 4 taxable valuation rules (outside-australia, accommodation-business, base-year, indexed)
// match the fbt-housing worksheet of ryanduguid/australian-accounting's australian-tax-calculators,
// rounding statutory annual value and gross taxable value half up to the cent.

import { number, ratioCents } from './money.mjs';
import { fbtGrossUp } from './fbt-benefits.mjs';

/** Valid state and territory codes for FBTAA s 28 housing indexation (s 28(5) deems Jervis Bay
 * Territory part of NSW, and Christmas Island and the Cocos (Keeling) Islands part of NT). */
export const FBT_HOUSING_STATES = ['NSW', 'VIC', 'QLD', 'SA', 'WA', 'TAS', 'NT', 'ACT'];

/** Valuation rules accepted by fbtHousing (Division 6 s 26 plus s 58ZC remote area exemption). */
export const FBT_HOUSING_METHODS = [
  'base-year',
  'indexed',
  'accommodation-business',
  'outside-australia',
  'remote-area-exempt',
];

/** ATO FBT rates and thresholds, Table 11: housing indexation factors by FBT year ending 31 March.
 * @type {Record<number, Record<string, string>>} */
export const FBT_HOUSING_INDEXATION = {
  2026: { NSW: '1.076', VIC: '1.066', QLD: '1.076', SA: '1.060', WA: '1.100', TAS: '0.988', NT: '1.031', ACT: '1.010' },
  2027: { NSW: '1.040', VIC: '1.044', QLD: '1.051', SA: '1.051', WA: '1.073', TAS: '0.999', NT: '1.029', ACT: '1.007' },
};

/** Published 2026-27 FBT year parameters for the housing fringe benefits calculator. */
export const FBT_HOUSING_YEAR = {
  fbtRate: '47',
  ended: '2027',
  days: '365',
  type1GrossUp: '2.0802',
  type2GrossUp: '1.8868',
  rfbaThreshold: '2000',
  indexation: FBT_HOUSING_INDEXATION[2027],
};

// s 135P(1): reportable fringe benefits threshold is an individual fringe benefits amount over $2,000.
const RFBA_THRESHOLD_CENTS = 200000n;

/**
 * @typedef {'base-year' | 'indexed' | 'accommodation-business' | 'outside-australia' | 'remote-area-exempt'} HousingMethod
 * @typedef {'NSW' | 'VIC' | 'QLD' | 'SA' | 'WA' | 'TAS' | 'NT' | 'ACT'} HousingState
 * @typedef {'exempt-not-reportable' | 'nil-taxable-value' | 'at-or-below-threshold' | 'reportable'} HousingRfbaStatus
 * @typedef {{method: HousingMethod, marketValue?: string, inHouse?: boolean, tenancyDays?: string,
 *   priorStatutoryAnnualValue?: string, state?: HousingState, baseYearEnded?: string,
 *   contribution: string, type: '1' | '2'}} FbtHousing
 * @typedef {{fbtRate: string, ended: string, days: string, indexation?: Record<string, string>}} FbtHousingYear
 * @typedef {{provision: string, exempt: boolean, statutoryAnnualValue?: number, indexationFactor?: string,
 *   inHouseFactor?: string, gross: number, contributionApplied: number, excess: number, taxableValue: number,
 *   grossedUp: number, fbt: number, rfbaStatus: HousingRfbaStatus, rfba: number}} FbtHousingValue
 */

/** A decimal string of AUD to cents, from 0 to 1e9 dollars. @param {unknown} value */
const money = (value) => BigInt(Math.round(number(value, { min: 0, max: 1e9, money: true }) * 100));
/** @param {bigint} a @param {bigint} b */
const least = (a, b) => (a < b ? a : b);

/** Validates whole tenancy days in the FBT year for base-year (1..days) or indexed (0..days).
 * @param {unknown} value @param {number} maxDays @param {number} minDays @param {string} label */
function tenancyDays(value, maxDays, minDays, label) {
  try {
    return BigInt(number(value, { min: minDays, max: maxDays, integer: true }));
  } catch {
    throw new Error(`Tenancy days must be a whole number from ${minDays} to ${maxDays} under the ${label} rule.`);
  }
}

/** s 26(1)(c) and s 26(2)(a): base-year statutory annual value and tenancy-period gross value.
 * @param {FbtHousing} h @param {number} daysNum @param {bigint} days */
function housingBaseYear(h, daysNum, days) {
  const mv = money(h.marketValue);
  const tenancy = tenancyDays(h.tenancyDays, daysNum, 1, 'base year');
  const annual = ratioCents(mv * days, tenancy);
  return {
    provision: 's 26(1)(c), s 26(2)(a)',
    grossCents: ratioCents(annual * tenancy, days),
    extra: { statutoryAnnualValue: Number(annual) / 100 },
  };
}

/** s 26(1)(c), s 26(2)(b) and s 28: indexed statutory annual value and tenancy-period gross value.
 * Enforces the 9-year limit in s 26(3)(c) and s 28(5) territory mapping.
 * @param {FbtHousing} h @param {number} ended @param {number} daysNum @param {bigint} days
 * @param {Record<string, string> | undefined} indexation */
function housingIndexed(h, ended, daysNum, days, indexation) {
  const prior = money(h.priorStatutoryAnnualValue);
  const table = indexation ?? Object.entries(FBT_HOUSING_INDEXATION).find(([y]) => Number(y) === ended)?.[1];
  if (!table) throw new Error(`No housing indexation table is loaded for the FBT year ending 31 March ${ended}.`);
  const factorEntry = typeof h.state === 'string' ? Object.entries(table).find(([s]) => s === h.state) : undefined;
  if (!factorEntry) {
    throw new Error('Choose NSW, VIC, QLD, SA, WA, TAS, NT or ACT for the unit of accommodation: the Jervis Bay '
      + 'Territory is part of NSW, and Christmas Island and the Cocos (Keeling) Islands are part of NT (subsection 28(5)).');
  }
  try {
    number(h.baseYearEnded, { min: ended - 9, max: ended - 1, integer: true });
  } catch {
    throw new Error(`The last base year must be an FBT year ending 31 March ${ended - 9} to ${ended - 1}: after 9 `
      + 'years without a base year, this year is a base year (paragraph 26(3)(c)), so use the base year rule.');
  }
  const tenancy = tenancyDays(h.tenancyDays, daysNum, 0, 'indexed');
  const factorStr = factorEntry[1];
  const factor = BigInt(Math.round(number(factorStr, { min: 0.001, max: 10, places: 3 }) * 1000));
  const annual = ratioCents(prior * factor, 1000n);
  return {
    provision: 's 26(1)(c), s 26(2)(b), s 28',
    grossCents: ratioCents(annual * tenancy, days),
    extra: { statutoryAnnualValue: Number(annual) / 100, indexationFactor: factorStr },
  };
}

/** Computes the gross taxable value before recipient's rent for the 4 taxable Division 6 rules.
 * @param {FbtHousing} h @param {number} ended @param {number} daysNum @param {bigint} days
 * @param {Record<string, string> | undefined} indexation */
function housingGross(h, ended, daysNum, days, indexation) {
  if (h.method === 'outside-australia') {
    return { provision: 's 26(1)(a)', grossCents: money(h.marketValue), extra: {} };
  }
  if (h.method === 'accommodation-business') {
    if (typeof h.inHouse !== 'boolean') {
      throw new Error('Say whether the benefit would be an in-house residual fringe benefit.');
    }
    const mv = money(h.marketValue);
    return {
      provision: h.inHouse ? 's 26(1)(b)(iv)' : 's 26(1)(b)(v)',
      grossCents: h.inHouse ? ratioCents(mv * 3n, 4n) : mv,
      extra: { inHouseFactor: h.inHouse ? '0.75' : '1' },
    };
  }
  if (h.method === 'base-year') return housingBaseYear(h, daysNum, days);
  return housingIndexed(h, ended, daysNum, days, indexation);
}

/** Standalone reportable fringe benefits status and amount under FBTAA s 135P (strictly over
 * $2,000, grossed up at 1 / (1 - FBT rate) in whole dollars with cents dropped).
 * @param {bigint} taxableCents @param {bigint} fbtRateBps
 * @returns {{rfbaStatus: HousingRfbaStatus, rfba: number}} */
function housingRfba(taxableCents, fbtRateBps) {
  if (taxableCents === 0n) return { rfbaStatus: 'nil-taxable-value', rfba: 0 };
  if (taxableCents <= RFBA_THRESHOLD_CENTS) return { rfbaStatus: 'at-or-below-threshold', rfba: 0 };
  return { rfbaStatus: 'reportable', rfba: Number((taxableCents * 100n) / (10000n - fbtRateBps)) };
}

/** Taxable value, grossed-up value, FBT and standalone reportable fringe benefits amount for one
 * housing fringe benefit under FBTAA 1986 Division 6 (ss 25-28) and s 58ZC.
 * @param {FbtHousing} h @param {FbtHousingYear} year @returns {FbtHousingValue} */
export function fbtHousing(h, year) {
  if (!FBT_HOUSING_METHODS.includes(h.method)) throw new Error('Choose a valuation rule.');
  const ended = number(year.ended, { min: 2000, max: 2100, integer: true });
  const daysNum = number(year.days, { min: 365, max: 366, integer: true });
  const b = BigInt(Math.round(number(year.fbtRate, { min: 0.01, max: 99.99 }) * 100));
  if (h.method === 'remote-area-exempt') {
    fbtGrossUp(0n, h.type, year.fbtRate);
    return {
      provision: 's 58ZC',
      exempt: true,
      gross: 0,
      contributionApplied: 0,
      excess: 0,
      taxableValue: 0,
      grossedUp: 0,
      fbt: 0,
      rfbaStatus: 'exempt-not-reportable',
      rfba: 0,
    };
  }
  const { provision, grossCents, extra } = housingGross(h, ended, daysNum, BigInt(daysNum), year.indexation);
  const contributionCents = money(h.contribution);
  const appliedCents = least(contributionCents, grossCents);
  const taxableCents = grossCents - appliedCents;
  const { grossedUp, fbt } = fbtGrossUp(taxableCents, h.type, year.fbtRate);
  return {
    provision,
    exempt: false,
    ...extra,
    gross: Number(grossCents) / 100,
    contributionApplied: Number(appliedCents) / 100,
    excess: Number(contributionCents - appliedCents) / 100,
    taxableValue: Number(taxableCents) / 100,
    grossedUp,
    fbt,
    ...housingRfba(taxableCents, b),
  };
}
