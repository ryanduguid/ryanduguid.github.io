// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Income tax for one individual for a full income year: the basic tax on taxable income, the
// working Australians tax offset, the low income tax offset, the low and middle income tax offset, the Medicare levy with its
// low-income and family reductions and the Medicare levy surcharge. Each rate and threshold is the Act's,
// cited beside its table. Amounts are worked in tenths of a cent, where whole-dollar income times
// a rate to one decimal place per cent is exact, and each amount rounds half up to the cent.
import { count, number } from './money.mjs';

/** The income years these tables cover, newest first. */
export const INCOME_TAX_YEARS = ['2027-28', '2026-27', '2025-26', '2024-25', '2023-24', '2022-23', '2021-22', '2020-21'];

// Income Tax Rates Act 1986, Compilation No. 66 (1 July 2026), read 17 November 2026: each band
// as [the whole dollars it starts above, its rate per cent]. Schedule 7 Part I clause 1, the tables
// for the 2024-25 or 2025-26 and the 2026-27 years of income, above the tax-free threshold of
// $18,200 (s 3(1)); for 2027-28 and later years, 14%, as Schedule 1 item 2 to the Treasury Laws
// Amendment (More Cost of Living Relief) Act 2025 (C2025A00028) sets it. 2020-21 to 2023-24: the ATO's 'Tax rates – Australian resident' (last updated
// 13 August 2026), read 18 November 2026: 19% to $45,000, 32.5% to $120,000, 37% to $180,000.
/** @type {Record<string, number[][]>} */
export const RESIDENT_SCALES = {
  '2027-28': [[18200, 14], [45000, 30], [135000, 37], [190000, 45]],
  '2026-27': [[18200, 15], [45000, 30], [135000, 37], [190000, 45]],
  '2025-26': [[18200, 16], [45000, 30], [135000, 37], [190000, 45]],
  '2024-25': [[18200, 16], [45000, 30], [135000, 37], [190000, 45]],
  '2023-24': [[18200, 19], [45000, 32.5], [120000, 37], [180000, 45]],
  '2022-23': [[18200, 19], [45000, 32.5], [120000, 37], [180000, 45]],
  '2021-22': [[18200, 19], [45000, 32.5], [120000, 37], [180000, 45]],
  '2020-21': [[18200, 19], [45000, 32.5], [120000, 37], [180000, 45]],
};
// Part II clause 1, the table for 2024-25 or a later year: the second and third resident personal
// tax rates (30% and 37%, items 2 and 3 of Part I) to $135,000 and $190,000, then 45%. Before
// 2024-25, the ATO's 'Tax rates – foreign resident' (last updated 1 June 2026), read 18 November 2026.
export const FOREIGN_SCALE = [[0, 30], [135000, 37], [190000, 45]];
const FOREIGN_SCALE_TO_2023_24 = [[0, 32.5], [120000, 37], [180000, 45]];
// Part III clause 1, the table for 2024-25 or a later year, on working holiday taxable income.
// Before 2024-25, the ATO's 'Tax rates – working holiday maker' (last updated 1 June 2026), read
// 18 November 2026.
const WORKING_HOLIDAY_SCALE = [[0, 15], [45000, 30], [135000, 37], [190000, 45]];
const WORKING_HOLIDAY_SCALE_TO_2023_24 = [[0, 15], [45000, 32.5], [120000, 37], [180000, 45]];
const FROM_2024_25 = ['2027-28', '2026-27', '2025-26', '2024-25'];

// Medicare Levy Act 1986 s 3(1): [threshold amount, phase-in limit] for a person not entitled to
// the seniors and pensioners offset, read 18 November 2026 in the compilation that set each year's
// figures: Compilation No. 53 (1 July 2026, Act No. 58, 2026) for 2025-26, which 2026-27 and
// 2027-28 take until the Act changes (Act No. 58, 2026, Schedule 5 item 14); No. 52 (28 March 2025) for 2024-25; No. 50 (6 March 2024) for 2023-24;
// No. 49 (24 June 2023) for 2022-23; No. 48 (1 April 2022) for 2021-22; No. 47 (30 June 2021) for
// 2020-21. Section 8D(3)(c) uses each year's threshold amount too.
/** @type {Record<string, number[]>} */
export const MEDICARE_THRESHOLDS = {
  '2027-28': [28011, 35013], '2026-27': [28011, 35013], '2025-26': [28011, 35013], '2024-25': [27222, 34027], '2023-24': [26000, 32500],
  '2022-23': [24276, 30345], '2021-22': [23365, 29206], '2020-21': [23226, 29032],
};

// Medicare Levy Act 1986 s 8(5): [family income threshold, its increase for each dependent child or student] for a
// person not entitled to the seniors and pensioners offset, read 22 December 2026 in the compilations above: No. 53
// 'means $47,238 increased by $4,338'; No. 52 'means $45,907 increased by $4,216'; No. 50 'means $43,846 increased by
// $4,027'; No. 49 'means $40,939 increased by $3,760'; No. 48 'means $39,402 increased by $3,619'; No. 47 'means
// $39,167 increased by $3,597'.
/** @type {Record<string, number[]>} */
export const FAMILY_THRESHOLDS = {
  '2027-28': [47238, 4338], '2026-27': [47238, 4338], '2025-26': [47238, 4338], '2024-25': [45907, 4216], '2023-24': [43846, 4027],
  '2022-23': [40939, 3760], '2021-22': [39402, 3619], '2020-21': [39167, 3597],
};

// The same Act's [threshold amount, family income threshold] for a person entitled to the seniors and pensioners offset:
// ss 3(1) and 8(7), as australian-accounting's MEDICARE_SAPTO_THRESHOLDS and MEDICARE_FAMILY_THRESHOLDS hold them. A
// dependent child raises the family threshold by the same amount as above.
/** @type {Record<string, number[]>} */
export const SENIORS_LEVY_THRESHOLDS = {
  '2027-28': [44268, 61623], '2026-27': [44268, 61623], '2025-26': [44268, 61623], '2024-25': [43020, 59886],
};

// Private Health Insurance Act 2007 ss 22-35 and 22-45 (Compilation No. 42, 19 September 2026),
// read 18 November 2026: the singles tier 1, 2 and 3 thresholds, indexed from 2023-24. Figures
// from the ATO's 'Medicare levy surcharge income, thresholds and rates' (last updated 22 June
// 2026) for 2022-23 to 2026-27, and its 2021 return instructions for 2020-21, read 18 November 2026.
// The 2027-28 thresholds are indexed (s 22-45) and not yet published, so that year has none.
/** @type {Record<string, number[]>} */
export const SURCHARGE_THRESHOLDS = {
  '2026-27': [105000, 123000, 164000], '2025-26': [101000, 118000, 158000], '2024-25': [97000, 113000, 151000],
  '2023-24': [93000, 108000, 144000], '2022-23': [90000, 105000, 140000], '2021-22': [90000, 105000, 140000],
  '2020-21': [90000, 105000, 140000],
};

const RESIDENCY = ['resident', 'foreign', 'working-holiday', 'part-year'];

/** @param {string} year */
export function incomeYear(year) {
  if (!INCOME_TAX_YEARS.includes(year)) throw new Error('Choose an income year from 2020-21 to 2027-28.');
  return year;
}

/** Whole dollars from 0 to $1 billion, as an amount field takes them.
 * @param {string} value */
export const wholeDollars = (value) => number(value, { max: 1e9, integer: true, money: true });

/** Tenths of a cent to cents, half up. @param {number} tenths */
const halfUp = (tenths) => Math.floor((tenths + 5) / 10);

/** Tax in tenths of a cent on `income` whole dollars by `scale`: dollars times a rate per cent to
 * one decimal place are tenths of a cent.
 * @param {number} income @param {number[][]} scale */
const scaleTax = (income, scale) => scale.reduce((tax, [over, rate], index) => {
  const top = index + 1 < scale.length ? Math.min(income, scale[index + 1][0]) : income;
  return tax + Math.max(0, top - over) * Math.round(rate * 10);
}, 0);

/** ITAA 1997 s 61-115(1), Compilation No. 268 (1 October 2026), for 2020-21 and later years
 * (s 61-110(1)): $700 to $37,500, less 5% of the excess to $45,000, then $325 less 1.5% of the
 * excess over $45,000, nil from $66,667. At $66,667 the table gives minus half a cent, which is nil.
 * @param {number} income whole dollars @returns {number} tenths of a cent */
function lowIncomeOffset(income) {
  // $700 is 700,000 tenths of a cent; 5% of a dollar is 50 tenths and 1.5% is 15.
  if (income <= 37500) return 700000;
  if (income <= 45000) return 700000 - (income - 37500) * 50;
  if (income <= 66667) return Math.max(0, 325000 - (income - 45000) * 15);
  return 0;
}

/** ITAA 1997 ss 61-105 and 61-107, Compilation No. 233 (22 June 2022), read 18 November 2026, for
 * 2020-21 and 2021-22 only: $255 to $37,000, plus 7.5% of the excess to $48,000, $1,080 to $90,000,
 * then $1,080 less 3% of the excess, with no offset above $126,000. Section 61-107(1A) adds $420
 * for 2021-22 unless the income is $126,000, so at $126,000 the offset is nil. The ATO's table on
 * 'Low and middle income earner tax offsets' gives $1,500 less 3 cents a dollar to $126,000, which
 * is $420 there; the Act wins.
 * @param {number} income whole dollars @param {string} year @returns {number} tenths of a cent */
function lowAndMiddleIncomeOffset(income, year) {
  if (!['2020-21', '2021-22'].includes(year) || income > 126000) return 0;
  // 7.5% of a dollar is 75 tenths of a cent and 3% is 30.
  let tenths = 1080000;
  if (income <= 37000) tenths = 255000;
  else if (income <= 48000) tenths = 255000 + (income - 37000) * 75;
  else if (income > 90000) tenths = 1080000 - (income - 90000) * 30;
  return tenths + (year === '2021-22' && income !== 126000 ? 420000 : 0);
}

/** ITAA 1997 ss 61-150 to 61-160 (Act No. 49, 2026, Schedule 3, for 2027-28 and later years): a resident's
 * working Australians tax offset is the lesser of $250 and the basic income tax at the resident rates on their
 * net labour income, which may be negative (s 61-155(2)) and is then taxed at nil, as it is up to the tax-free
 * threshold (s 61-155(1)(b)). Net labour income is given only where the offset applies, as
 * australian-accounting's personal-tax-estimate takes it.
 * @param {string | undefined} netLabour whole dollars @param {number[][]} scale @param {boolean} applies
 * @returns {number} cents */
function workingAustraliansOffset(netLabour, scale, applies) {
  if (!applies) {
    if (netLabour !== undefined) {
      throw new Error('Net labour income is entered only for a full-year Australian resident from 2027-28, for the working '
        + 'Australians tax offset (ITAA 1997 s 61-155).');
    }
    return 0;
  }
  if (netLabour === undefined) {
    throw new Error('Enter your net labour income: from 2027-28 the working Australians tax offset is worked out on it '
      + '(ITAA 1997 s 61-160).');
  }
  const net = number(netLabour, { min: -1e9, max: 1e9, integer: true, money: true });
  return Math.min(25000, halfUp(scaleTax(Math.max(0, net), scale)));
}

/** Medicare Levy Act 1986 ss 6(1) and 7: nil to the threshold amount, then the lesser of 2% of
 * taxable income and 10% of the excess over the threshold amount.
 * @param {number} income whole dollars @param {string} year @param {boolean} [senior] entitled to at least $1 of the
 *   seniors and pensioners offset @returns {number} cents */
function medicareLevy(income, year, senior = false) {
  const [threshold] = (senior ? SENIORS_LEVY_THRESHOLDS : MEDICARE_THRESHOLDS)[year]; // eslint-disable-line security/detect-object-injection -- the caller has checked the year
  return income <= threshold ? 0 : Math.min(income * 2, (income - threshold) * 10);
}

/** The family a person's levy is tested on: the spouse's taxable income in whole dollars, or null for a person with no
 * spouse who had sole care of a child, the children who raise the threshold and whether the spouse is entitled to the
 * seniors and pensioners offset.
 * @typedef {{spouse: number | null, children: number, spouseSenior?: boolean}} LevyFamily */

/** Medicare Levy Act 1986 s 8, Compilation No. 53 (1 July 2026), read 22 December 2026. Family income is the person's
 * taxable income and, for a married person, the spouse's (s 8(5)). At or below the family income threshold 'no levy is
 * payable' (s 8(1)); above it the levy is reduced by 2% of the threshold less 0.08 of the excess (s 8(2)). Where the
 * spouse 'would be liable to pay levy' too, each takes the reduction in proportion to taxable income (s 8(3)), and what
 * the spouse's own levy cannot use reduces this one (s 8(4)). As australian-accounting's medicare-levy does, a shared
 * levy is kept as a product with family income and divided once, so a half cent stays exact. Each person's reduction is
 * worked on their own family threshold, which is higher for one entitled to the seniors and pensioners offset (s 8(7)).
 * @param {number} income whole dollars @param {string} year @param {LevyFamily | undefined} family @param {boolean} senior
 * @returns {{levy: number, scale: number, tested?: {income: number, threshold: number}}} the levy in cents times
 *   `scale`, with the family test when s 8 leaves no levy payable or reduces it */
function familyLevy(income, year, family, senior) {
  const levy = medicareLevy(income, year, senior);
  if (!family) return { levy, scale: 1 };
  const [ordinary, perChild] = FAMILY_THRESHOLDS[year]; // eslint-disable-line security/detect-object-injection -- the caller has checked the year
  const thresholdFor = (/** @type {boolean | undefined} */ entitled) => {
    const base = entitled ? SENIORS_LEVY_THRESHOLDS[year][1] : ordinary; // eslint-disable-line security/detect-object-injection -- the caller has checked the year
    return base + family.children * perChild;
  };
  const spouse = family.spouse ?? 0;
  const tested = { income: income + spouse, threshold: thresholdFor(senior) };
  if (tested.income <= tested.threshold) return { levy: 0, scale: 1, tested };
  // 2% of a dollar is 2 cents and 0.08 of a dollar is 8.
  const reductionOn = (/** @type {number} */ threshold) => Math.max(0, 2 * threshold - 8 * (tested.income - threshold));
  const reduction = reductionOn(tested.threshold);
  if (levy === 0) return { levy, scale: 1 };
  const spouseLevy = medicareLevy(spouse, year, family.spouseSenior);
  if (spouseLevy === 0) return { levy: Math.max(0, levy - reduction), scale: 1, ...(reduction > 0 ? { tested } : {}) };
  const own = Math.max(0, levy * tested.income - reduction * income);
  // At or below the spouse's own threshold s 8(1) leaves them no levy, so there is no s 8(2) reduction to pass on.
  const spouseThreshold = thresholdFor(family.spouseSenior);
  const spouseReduction = tested.income <= spouseThreshold ? 0 : reductionOn(spouseThreshold);
  const spouseExcess = Math.max(0, spouseReduction * spouse - spouseLevy * tested.income);
  if (reduction === 0 && spouseExcess === 0) return { levy, scale: 1 };
  return { levy: Math.max(0, own - spouseExcess), scale: tested.income, tested };
}

/** One full year's tax on `taxableIncome`. A resident pays the Part I rates, gets the working Australians tax
 * offset from 2027-28 (s 61-150, on `netLabour`, applied first: s 63-10(1) item 3), the seniors and pensioners
 * tax offset worked out for them (`seniors`, item 5: before the low income tax offset, item 20), the low income
 * tax offset (s 61-110(1)) and, for 2020-21 and 2021-22, the low and middle income tax offset
 * (s 61-105(1)), and pays the Medicare levy, less any family reduction (`familyLevy`); a foreign resident pays the Part II rates; a working
 * holiday maker, taken as a foreign resident with all of their taxable income working holiday
 * taxable income, pays the Part III rates. Foreign residents pay no Medicare levy (ATO: Tax rates –
 * foreign resident, last updated 1 June 2026). The offsets cannot take the tax below nil (ATO: Low
 * income tax offset, last updated 8 June 2026); the low income tax offset is applied first.
 * A part-year resident ('part-year', 2024-25 to 2026-27) pays the Part I rates above a tax-free
 * threshold pro-rated by the months with a part-year residency period (`partYearThreshold`), gets
 * the low income tax offset in full (s 61-110(1)(a): resident at any time in the year) and pays the
 * Medicare levy less the share for the days they were not a resident (`partYearLevy`).
 * @param {string} taxableIncome whole dollars
 * @param {string} year an income year in INCOME_TAX_YEARS
 * @param {string} residency 'resident', 'foreign', 'working-holiday' or 'part-year'
 * @param {PartYear} [partYear] the part-year resident's facts, for 'part-year' only
 * @param {string} [netLabour] net labour income in whole dollars, for a resident from 2027-28 only
 * @param {LevyFamily} [family] the family the levy is tested on; none for a person it does not cover
 * @param {number} [seniors] the seniors and pensioners tax offset in whole dollars, for a full-year resident eligible for it */
export function incomeTax(taxableIncome, year, residency, partYear, netLabour, family, seniors) {
  incomeYear(year);
  if (!RESIDENCY.includes(residency)) {
    throw new Error('Choose Australian resident, foreign resident or working holiday maker.');
  }
  const income = wholeDollars(taxableIncome);
  const part = residency === 'part-year' ? partYearFacts(year, partYear) : null;
  const resident = residency === 'resident' || part !== null;
  const current = FROM_2024_25.includes(year);
  const scale = resident ? RESIDENT_SCALES[year] : residency === 'foreign'
    ? (current ? FOREIGN_SCALE : FOREIGN_SCALE_TO_2023_24)
    : (current ? WORKING_HOLIDAY_SCALE : WORKING_HOLIDAY_SCALE_TO_2023_24);
  const tax = part ? partYearTax(income, scale, part.threshold) : halfUp(scaleTax(income, scale));
  const watoApplies = residency === 'resident' && year >= '2027-28';
  const wato = Math.min(tax, workingAustraliansOffset(netLabour, scale, watoApplies));
  const sapto = Math.min(tax - wato, (seniors ?? 0) * 100);
  const offset = resident ? Math.min(tax - wato - sapto, halfUp(lowIncomeOffset(income))) : 0;
  const lmito = resident ? Math.min(tax - wato - sapto - offset, halfUp(lowAndMiddleIncomeOffset(income, year))) : 0;
  // A full-year resident has no non-resident days, which leaves the levy whole.
  // The higher thresholds need at least $1 of the offset (ATO: Seniors and pensioners tax offset), used or not.
  const senior = (seniors ?? 0) >= 1;
  const due = resident ? familyLevy(income, year, family, senior) : { levy: 0, scale: 1 };
  const nonResident = part?.nonResidentDays ?? 0;
  const medicare = partYearLevy(due.levy, nonResident, daysInYear(year), due.scale);
  const netTax = tax - wato - sapto - offset - lmito;
  return { tax: tax / 100, ...(watoApplies ? { wato: wato / 100 } : {}), ...(seniors === undefined ? {} : { seniors: sapto / 100 }), offset: offset / 100, lmito: lmito / 100,
    netTax: netTax / 100, medicare: medicare / 100, total: (netTax + medicare) / 100,
    ...(part ? { threshold: part.threshold / 12 } : {}),
    // The family test and the levy but for it, only where s 8 leaves no levy payable or reduces it.
    ...(due.tested ? { familyReduction: { ...due.tested,
      before: partYearLevy(medicareLevy(income, year, senior), nonResident, daysInYear(year)) / 100 } } : {}) };
}

/** The income years the part-year option covers: those of australian-accounting's resident-tax before
 * 2027-28, for which its personal-tax-estimate refuses a part-year resident, as no ATO guidance says
 * whether the pro-rated threshold applies to the tax on net labour income (ITAA 1997 s 61-160). */
export const PART_YEAR_YEARS = ['2026-27', '2025-26', '2024-25'];

/**
 * @typedef {{months: number, eligiblePensioner: boolean, nonResidentDays: number}} PartYear
 */

/** The part-year facts checked, with the tax-free threshold in twelfths of a dollar. Income Tax
 * Rates Act 1986 s 18(1): a part-year residency period is part of the year in which the person was
 * a resident, so each of the months had at least 1 resident day and the non-resident days are at
 * most the days in the year less the months; a person not resident at any time is a foreign
 * resident (ITAA 1936 s 251S(1)(a) levies no Medicare levy on them). The days of residence fit in
 * those months, so the non-resident days are at least the rest of the year: a year has 7 months of
 * 31 days and 4 of 30, then February.
 * @param {string} year @param {PartYear | undefined} p */
function partYearFacts(year, p) {
  if (!PART_YEAR_YEARS.includes(year)) throw new Error('The part-year resident option covers 2024-25 to 2026-27.');
  if (!p) throw new Error('Give the months with a part-year residency period and the days you were not a resident.');
  if (!Number.isInteger(p.months) || p.months < 1 || p.months > 12) {
    throw new Error('Enter the months in which you were a resident as a whole number from 1 to 12.');
  }
  if (typeof p.eligiblePensioner !== 'boolean') throw new Error('Say whether you were an eligible pensioner.');
  const days = daysInYear(year);
  const longest = p.months === 12 ? days : Math.min(31 * p.months, 30 * p.months + 7);
  const [least, most] = [days - longest, days - p.months];
  if (!Number.isInteger(p.nonResidentDays) || p.nonResidentDays < least || p.nonResidentDays > most) {
    throw new Error(`Enter the days you were not a resident as a whole number from ${least} to ${most}: at most `
      + `${longest} days fall in ${count(p.months, 'month')}, and each month had at least 1 day of residence.`);
  }
  return { threshold: partYearThreshold(p.months, p.eligiblePensioner), nonResidentDays: p.nonResidentDays };
}

/** Income Tax Rates Act 1986 s 20(1), with ss 3(1), 16 and 18 (Compilation No. 66, 1 July 2026):
 * with a part-year residency period the tax-free threshold is $13,464 ($18,200 less $4,736) plus
 * $4,736 times the months in which there is such a period over 12, kept exact as the Act states no
 * rounding; an eligible pensioner has no part-year residency period (s 18(2)(a)) and keeps $18,200.
 * @param {number} months @param {boolean} eligiblePensioner @returns {number} twelfths of a dollar */
export const partYearThreshold = (months, eligiblePensioner) => (eligiblePensioner ? 18200 * 12 : 13464 * 12 + 4736 * months);

/** The Part I tax with the first band starting at `threshold` twelfths of a dollar, worked in
 * twelfths of a tenth of a cent and rounded half up to the cent.
 * @param {number} income @param {number[][]} scale @param {number} threshold @returns {number} cents */
function partYearTax(income, scale, threshold) {
  const twelfths = scale.reduce((tax, [over, rate], index) => {
    const top = index + 1 < scale.length ? Math.min(income, scale[index + 1][0]) : income;
    return tax + Math.max(0, 12 * top - (index === 0 ? threshold : 12 * over)) * Math.round(rate * 10);
  }, 0);
  return Math.floor((twelfths + 60) / 120);
}

/** Medicare Levy Act 1986 s 9(1) and ITAA 1936 s 251U(1)(d) and (3): a non-resident is a prescribed
 * person, so the levy is reduced by its share for each day they were not a resident (a whole day;
 * a person whose dependants, if any, were also prescribed persons on those days), rounded half up to the cent.
 * @param {number} levy cents times `scale` @param {number} nonResident days @param {number} days @param {number} [scale]
 * @returns {number} cents */
export const partYearLevy = (levy, nonResident, days, scale = 1) => (
  Math.floor((2 * levy * (days - nonResident) + days * scale) / (2 * days * scale)));

/** The days in the income year that starts on 1 July of its first year. @param {string} year */
export const daysInYear = (year) => {
  const end = Number(year.slice(0, 4)) + 1;
  return end % 4 === 0 && (end % 100 !== 0 || end % 400 === 0) ? 366 : 365;
};

/**
 * @typedef {{year: string, taxable: number, fringe: number, super: number, losses: number,
 *   spouse: number | null, children: number, uncoveredDays: number}} Surcharge
 */

/** The Medicare levy surcharge of a resident for the days that they, or for a family their spouse
 * or a dependant, had no private patient hospital cover. Income for surcharge purposes is ITAA
 * 1997 s 995-1's: taxable income, reportable fringe benefits, reportable super contributions and
 * total net investment loss, each in whole dollars. A single person (Medicare Levy Act 1986 s 8B)
 * tests it against the singles tier 1 threshold; a person with dependants and no spouse (s 8C)
 * against the family tier 1 threshold; a person with a spouse all year (s 8D(3)) tests the couple's
 * combined income against the family tier 1 threshold and pays nothing unless their own exceeds the
 * year's threshold amount. Family thresholds double the singles thresholds and rise by $1,500 for
 * each dependent child after the first (Private Health Insurance Act 2007 s 22-40). The tier, from
 * the same income (combined for a couple, s 22-30(2)), sets the rate: 1%, 1.25% or 1.5% (Medicare
 * Levy Act 1986 s 8B(3) and (4)). The rate applies to taxable income under that Act and to
 * reportable fringe benefits under the A New Tax System (Medicare Levy Surcharge-Fringe Benefits)
 * Act 1999 ss 12, 13 and 15, times the uncovered days over the days in the year, rounded half up to the cent.
 * @param {Surcharge} s @returns {{income: number, threshold: number | null, rate: number, surcharge: number}} */
export function medicareLevySurcharge(s) {
  incomeYear(s.year);
  const days = daysInYear(s.year);
  if (!Number.isInteger(s.uncoveredDays) || s.uncoveredDays < 0 || s.uncoveredDays > days) {
    throw new Error(`Enter the days without hospital cover as a whole number from 0 to ${days}.`);
  }
  if (!Number.isInteger(s.children) || s.children < 0 || s.children > 20) {
    throw new Error('Enter the dependent children as a whole number from 0 to 20.');
  }
  if (![s.taxable, s.fringe, s.super, s.losses, s.spouse ?? 0].every(n => Number.isSafeInteger(n) && n >= 0)) {
    throw new Error('Enter surcharge income amounts as non-negative whole dollars.');
  }
  const income = s.taxable + s.fringe + s.super + s.losses;
  if (!Object.hasOwn(SURCHARGE_THRESHOLDS, s.year)) {
    // Medicare Levy Act 1986 ss 8B(1)(c), 8C(1)(c) and 8D(1)(b), and the Fringe Benefits Act ss 12 to 14, apply only
    // for a period without private patient hospital cover, so with none the surcharge is nil whatever the thresholds.
    if (s.uncoveredDays > 0) {
      throw new Error(`${s.year} is supported only with 0 days without hospital cover, when no surcharge applies: the `
        + `${s.year} Medicare levy surcharge income thresholds are not yet published.`);
    }
    return { income, threshold: null, rate: 0, surcharge: 0 };
  }
  const family = s.spouse !== null || s.children > 0;
  const tested = income + (s.spouse ?? 0);
  const [first, second, third] = SURCHARGE_THRESHOLDS[s.year]
    .map((amount) => (family ? 2 * amount + 1500 * Math.max(0, s.children - 1) : amount));
  const liable = tested > first && (s.spouse === null || income > MEDICARE_THRESHOLDS[s.year][0]);
  // The rate in hundredths of a per cent: 1% of a dollar is a cent.
  const hundredths = !liable ? 0 : tested > third ? 150 : tested > second ? 125 : 100;
  const numerator = (s.taxable + s.fringe) * hundredths * s.uncoveredDays;
  const denominator = 100 * days;
  return { income, threshold: first, rate: hundredths / 100,
    surcharge: Math.floor((2 * numerator + denominator) / (2 * denominator)) / 100 };
}
