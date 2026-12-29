// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { fieldError, number, POSITIVE_FRACTION, ratioCents } from './money.mjs';
import { landTaxCents } from './land-tax.mjs';

// Foreign purchaser duty surcharges and foreign owner land tax surcharges, with each jurisdiction's
// test of who is foreign for each. Each revenue office's own pages, read 18 November 2026, are listed
// in the page's sources: Revenue NSW (surcharge purchaser duty, surcharge land tax and Revenue Ruling
// G009), the State Revenue Office Victoria (foreign purchaser additional duty and the absentee owner
// surcharge), the Queensland Revenue Office (additional foreign acquirer duty and the land tax foreign
// surcharge), the Western Australian Department of Treasury and Finance (foreign transfer duty fact
// sheet of 22 October 2026), RevenueSA (foreign ownership surcharge), the State Revenue Office
// Tasmania (foreign investor duty surcharge and land tax surcharge guidelines) and the ACT Revenue
// Office (foreign ownership surcharge for land tax). The ACT's duty determination DI2026-155 and the
// Northern Territory's Stamp Duty Act 1978 set no foreign purchaser duty, and the Territory has no
// land tax. Each land tax surcharge scale is the land tax calculator's, in its form (from, base,
// rate, over, rule for each band); scripts/business-calculators.test.mjs binds the two.

/**
 * @typedef {'citizen' | 'permanent' | 'nz' | 'other' | 'partner'} ResidencyStatus an Australian
 *   citizen; a permanent visa holder; a New Zealand citizen on a special category visa; anyone else;
 *   a partner (provisional) or retirement visa holder, whose status this page does not decide
 * @typedef {'individual' | 'company' | 'trust' | 'discretionary' | 'smsf'} BuyerType
 * @typedef {{type: BuyerType, status: ResidencyStatus, daysBefore: string, daysDecember: string,
 *   nzResident: boolean, resides: boolean, absent: boolean, home: boolean, overseas: boolean, largest: string,
 *   combined: string, absentee: string, capital: string, amendable: boolean, control: boolean, named: boolean, defaults: string,
 *   exemption: boolean}} ForeignBuyer
 * @typedef {'residential' | 'primary' | 'other'} PropertyUse
 * @typedef {{place: string, use: PropertyUse, value: string, share: string, land: string}} ForeignPurchase the
 *   jurisdiction, the property's use, its dutiable value and that of the buyer's share, in whole dollars,
 *   and the taxable land value the land tax surcharge applies to
 * @typedef {{foreign: boolean, why: string}} Verdict
 * @typedef {{name: string, duty?: string, primary?: string, land?: string, trustLand?: string,
 *   landOn?: 'residential' | 'all'}} SurchargeLaw
 */

/** @type {Record<string, SurchargeLaw>} */
export const FOREIGN_SURCHARGES = {
  'AU-NSW': { name: 'New South Wales', duty: '9', land: '0,0,5,0,excess', landOn: 'residential' },
  'AU-VIC': { name: 'Victoria', duty: '8', land: '0,0,0,0,excess;50000,0,4,0,excess',
    trustLand: '0,0,0,0,excess;25000,0,4,0,excess', landOn: 'all' },
  'AU-QLD': { name: 'Queensland', duty: '8', land: '0,0,0,0,excess;350000,0,3,349999,excess', landOn: 'all' },
  'AU-WA': { name: 'Western Australia', duty: '7' },
  'AU-SA': { name: 'South Australia', duty: '7' },
  'AU-TAS': { name: 'Tasmania', duty: '8', primary: '1.5', land: '0,0,2,0,excess', landOn: 'residential' },
  'AU-ACT': { name: 'Australian Capital Territory', land: '0,0,0.75,0,excess', landOn: 'residential' },
  'AU-NT': { name: 'Northern Territory' },
};

/** A share or rate per cent to 2 decimal places, in hundredths of 1%. @param {string} value */
const hundredths = (value) => BigInt(Math.round(number(value, { max: 100 }) * 100));
/** @param {boolean} foreign @param {string} why @returns {Verdict} */
const verdict = (foreign, why) => ({ foreign, why: `${foreign ? 'Foreign' : 'Not foreign'}: ${why}` });
/** A share test: `held` hundredths of 1% against `limit` per cent, at or over, or over. */
const atLeast = (/** @type {bigint} */ held, /** @type {number} */ limit) => held >= BigInt(limit * 100);
const over = (/** @type {bigint} */ held, /** @type {number} */ limit) => held > BigInt(limit * 100);

/** The common test of an individual: an Australian citizen, a permanent visa holder or a New Zealand
 * citizen on a special category visa is not foreign; anyone else is. @param {ForeignBuyer} b */
const visaTest = (b) => (b.status === 'other'
  ? verdict(true, 'not an Australian citizen, a permanent visa holder or a New Zealand citizen on a special category visa')
  : verdict(false, 'an Australian citizen, a permanent visa holder or a New Zealand citizen on a special category visa'));

/** The absentee tests of Victoria and Queensland land tax: a non-citizen without a permanent visa
 * who does not ordinarily reside in Australia and was away on the day or for over 6 months of the year
 * before. @param {ForeignBuyer} b @param {string} when */
const absenteeTest = (b, when) => {
  const absentee = (/** @type {boolean} */ is, /** @type {string} */ why) => ({ foreign: is, why: `${is ? 'Absentee' : 'Not an absentee'}: ${why}` });
  if (b.status === 'citizen' || b.status === 'permanent') return absentee(false, 'an Australian citizen or permanent visa holder');
  if (b.resides) return absentee(false, 'ordinarily resides in Australia');
  return absentee(b.absent, `does not ordinarily reside in Australia and ${b.absent ? 'was' : 'was not'} away ${when}`);
};

/** New South Wales: a foreign person under the FATA as section 104J of the Duties Act 1997 modifies
 * it (Revenue Ruling G009): an individual not ordinarily resident, a 20% substantial interest of one
 * foreign person with associates or a 40% aggregate interest, and for a discretionary trust any
 * potential foreign beneficiary or a deed that could be amended to admit one (section 104JA).
 * @param {ForeignBuyer} b @param {string} days @param {string} when */
function nswTest(b, days, when) {
  if (b.type === 'individual') {
    if (b.status === 'citizen') return verdict(false, 'an Australian citizen is never a foreign person (section 104J)');
    if (b.status === 'other') return verdict(true, 'a temporary or bridging visa holder, or a non-citizen with no visa (G009)');
    const present = number(days, { max: 366, integer: true }) >= 200;
    return verdict(!present, `a permanent visa holder or New Zealand citizen on a special category visa, in Australia `
      + `${present ? '200 days or more' : 'fewer than 200 days'} of the 12 months before ${when} (G009)`);
  }
  if (b.type === 'discretionary') {
    return verdict(hundredths(b.capital) > 0n || b.amendable, hundredths(b.capital) > 0n || b.amendable
      ? 'a discretionary trust a foreign person could benefit from, now or by amending the deed (section 104JA)'
      : 'no foreign person can benefit and the deed cannot be amended to allow one (section 104JA)');
  }
  const [largest, combined] = [hundredths(b.largest), hundredths(b.combined)];
  return verdict(atLeast(largest, 20) || atLeast(combined, 40), 'a substantial interest is 20% or more held by one foreign '
    + `person with associates, or 40% or more by foreign persons together; here ${b.largest}% and ${b.combined}% (G009)`);
}

/** Victoria's foreign purchaser test (Duties Act 2000, as SRO Victoria states it): a foreign
 * natural person, a corporation incorporated outside Australia or with a foreign controlling interest
 * of more than 50%, and a trust with a foreign substantial interest of more than 50% of the capital,
 * a discretionary trust's beneficiaries being taken to hold the most they could receive.
 * @param {ForeignBuyer} b */
function vicDutyTest(b) {
  if (b.type === 'individual') {
    if (b.status === 'nz') {
      return verdict(!b.nzResident, `a New Zealand citizen who ${b.nzResident ? 'ordinarily resides' : 'does not ordinarily reside'} `
        + 'in Australia for 6 consecutive months within the 12 months before or after settlement');
    }
    return b.status === 'other' ? verdict(true, 'not an Australian citizen or permanent visa holder')
      : verdict(false, 'an Australian citizen or permanent visa holder');
  }
  if (b.type === 'company' && b.overseas) return verdict(true, 'a corporation incorporated outside Australia');
  const held = hundredths(b.type === 'discretionary' ? b.capital : b.combined);
  return verdict(over(held, 50), `foreign persons with associates hold ${b.type === 'discretionary' ? b.capital : b.combined}%, `
    + `against more than 50% (${b.type === 'company' ? 'a controlling interest' : 'a substantial interest in the capital'})`);
}

/** Victoria's absentee owner surcharge: an absentee individual, a corporation incorporated outside
 * Australia or with an absentee controlling interest over 50%, a fixed trust with any absentee
 * beneficiary (on the land held for them), and a discretionary trust with an absentee specified
 * (named) beneficiary; a complying super fund is an excluded trust. @param {ForeignBuyer} b */
function vicLandTest(b) {
  if (b.type === 'individual') return absenteeTest(b, 'on 31 December or for over 6 months of the year before the tax year');
  if (b.type === 'smsf') return verdict(false, 'a complying superannuation fund is an excluded trust');
  if (b.type === 'discretionary') {
    return verdict(b.named, `a specified (named) beneficiary ${b.named ? 'is' : 'is not'} an absentee`);
  }
  if (b.type === 'company' && b.overseas) return verdict(true, 'a corporation incorporated outside Australia');
  // Victoria tests absentee interests here, not foreign ones: a foreign person who lives in Australia is no absentee.
  const held = hundredths(b.absentee);
  return b.type === 'company' ? verdict(over(held, 50), `absentee persons hold ${b.absentee}%, against more than 50%`)
    : verdict(held > 0n, `absentee beneficiaries hold ${b.absentee}% of the trust land, which bears the surcharge`);
}

/** The 50%-or-more tests of Queensland, Western Australia, South Australia, Tasmania and the ACT,
 * with each one's rule for a discretionary trust. @param {ForeignBuyer} b @param {string} place */
function majorityTest(b, place) {
  if (b.type === 'individual') return visaTest(b);
  if (b.type === 'company' && b.overseas) return verdict(true, 'a corporation incorporated outside Australia');
  if (b.type !== 'discretionary') {
    const held = hundredths(b.combined);
    return verdict(atLeast(held, 50), `foreign persons with associates hold ${b.combined}%, against 50% or more`);
  }
  const [capital, defaults] = [hundredths(b.capital), hundredths(b.defaults)];
  const rules = {
    'AU-QLD': [atLeast(defaults, 50), `foreign takers in default hold ${b.defaults}%, against 50% or more`],
    'AU-WA': [b.control || atLeast(defaults, 50), `${b.control ? 'a foreign trustee or appointor controls the trust' : 'no trustee or appointor is foreign'}, and foreign takers in default hold ${b.defaults}%, against 50% or more`],
    'AU-SA': [b.control || b.named || defaults > 0n, 'foreign if a trustee, an appointor, a named object or a taker in default is a foreign person'],
    'AU-TAS': [atLeast(capital, 50), `the trustee could give foreign persons ${b.capital}% of the capital, against 50% or more`],
    'AU-ACT': [b.named && atLeast(capital, 50), `only a foreign person named in the deed counts, at the most they could receive: ${b.named ? `${b.capital}%` : 'none named'}, against 50% or more`],
  }[place];
  return verdict(.../** @type {[boolean, string]} */ (rules));
}

/** The ACT's foreign ownership surcharge: a foreign individual is not an Australian citizen, permanent
 * resident, New Zealand citizen on a special category visa or person ordinarily resident in Australia,
 * and pays no surcharge on the home they live in as their principal place of residence.
 * @param {ForeignBuyer} b @returns {Verdict} */
function actLandTest(b) {
  if (b.type !== 'individual') return majorityTest(b, 'AU-ACT');
  if (b.status !== 'other') return visaTest(b);
  if (b.resides) return verdict(false, 'ordinarily resident in Australia');
  return b.home ? { foreign: false, why: 'Not payable: a foreign person who lives in the home as their principal place of residence' }
    : verdict(true, 'not an Australian citizen, permanent resident, New Zealand citizen on a special category visa or ordinarily resident');
}

/** Who is foreign for each surcharge, by jurisdiction. */
const TESTS = {
  'AU-NSW': { duty: (/** @type {ForeignBuyer} */ b) => nswTest(b, b.daysBefore, 'the contract'),
    land: (/** @type {ForeignBuyer} */ b) => nswTest(b, b.daysDecember, '31 December') },
  'AU-VIC': { duty: vicDutyTest, land: vicLandTest },
  'AU-QLD': { duty: (/** @type {ForeignBuyer} */ b) => majorityTest(b, 'AU-QLD'),
    land: (/** @type {ForeignBuyer} */ b) => (b.type === 'individual' ? absenteeTest(b, 'on 30 June or for over 6 months of the financial year') : majorityTest(b, 'AU-QLD')) },
  'AU-WA': { duty: (/** @type {ForeignBuyer} */ b) => majorityTest(b, 'AU-WA') },
  'AU-SA': { duty: (/** @type {ForeignBuyer} */ b) => majorityTest(b, 'AU-SA') },
  'AU-TAS': { duty: (/** @type {ForeignBuyer} */ b) => majorityTest(b, 'AU-TAS'), land: (/** @type {ForeignBuyer} */ b) => majorityTest(b, 'AU-TAS') },
  'AU-ACT': { land: actLandTest },
  'AU-NT': {},
};

/** Refuses what the page leaves to each Commissioner or does not decide, and checks every answer.
 * @param {ForeignBuyer} b */
function checkBuyer(b) {
  if (!['individual', 'company', 'trust', 'discretionary', 'smsf'].includes(b.type)) throw new Error('Choose who is buying.');
  if (!['citizen', 'permanent', 'nz', 'other', 'partner'].includes(b.status)) throw new Error('Choose the individual’s citizenship or visa.');
  if (b.exemption) {
    throw new Error('Exemptions, refunds and relief from these surcharges are decided by each Commissioner on application, so this page does not work them out.');
  }
  if (b.type === 'individual' && b.status === 'partner') {
    throw new Error('This page does not decide the status of a partner (provisional) or retirement visa holder: each revenue office treats them differently.');
  }
  for (const flag of ['nzResident', 'resides', 'absent', 'home', 'overseas', 'amendable', 'control', 'named']) {
    if (typeof b[/** @type {keyof ForeignBuyer} */ (flag)] !== 'boolean') throw new Error('Answer each yes or no question.');
  }
  for (const days of [b.daysBefore, b.daysDecember]) number(days, { max: 366, integer: true });
  for (const held of [b.capital, b.defaults, b.absentee]) hundredths(held);
  if (hundredths(b.largest) > hundredths(b.combined)) {
    throw fieldError('The largest foreign interest cannot be more than all foreign interests together.', 'largest');
  }
}

/** A territory's name with 'The'. @param {SurchargeLaw} law */
const theName = (law) => `${law.name.endsWith('Territory') ? 'The ' : ''}${law.name}`;
/** Why no duty surcharge applies when none is tested. @param {SurchargeLaw} law */
const noDuty = (law) => (!law.duty ? `${theName(law)} charges no foreign purchaser duty`
  : `No surcharge: ${law.name} charges it on residential${law.primary ? ' and primary production' : ''} property only`);
/** Why no land tax surcharge applies when none is tested. @param {SurchargeLaw} law */
const noLand = (law) => (!law.land ? `${theName(law)} charges no foreign owner land tax surcharge${law.name === 'Northern Territory' ? ', and no land tax' : ''}`
  : `No surcharge: ${law.name} charges it on residential land only`);

/** @param {number} share whole dollars @param {string} rate per cent */
const purchaseSurcharge = (share, rate) => ratioCents(BigInt(share) * hundredths(rate), 100n);

/** The foreign purchaser duty rate for a property's use, where one applies. @param {SurchargeLaw} law @param {PropertyUse} use */
const surchargeRate = (law, use) => (use === 'residential' ? law.duty : use === 'primary' ? law.primary : undefined);

/** Alternative sole buyers of the same property. The individual uses the selected duty scale. Each
 * investor pays general duty, plus a surcharge for the property's use only when the user selects it.
 * @param {{place: string, value: string, use: PropertyUse, general: number, individual: number}} purchase
 * @param {(name: string) => boolean} checked
 * @param {(amount: number) => string} aud */
export function buyerDutyRows({ place, value, use, general, individual }, checked, aud) {
  const law = new Map(Object.entries(FOREIGN_SURCHARGES)).get(place);
  if (!law) throw new Error('Choose a state or territory.');
  const whole = number(value, { min: 1, max: 1e9, integer: true, money: true });
  const rate = surchargeRate(law, use);
  const extra = rate ? purchaseSurcharge(whole, rate) : 0n;
  const base = BigInt(Math.round(general * 100));
  const investor = (/** @type {string} */ name, /** @type {string} */ field) => {
    const surcharge = checked(field) ? extra : 0n;
    return [name, aud(general), aud(Number(surcharge) / 100), aud(Number(base + surcharge) / 100)];
  };
  return [
    ['Individual', aud(individual), aud(0), aud(individual)],
    investor('Company', 'foreign-company'),
    investor('Trustee of a trust', 'foreign-trust'),
    investor('SMSF trustee', 'foreign-smsf'),
  ];
}

/** One buyer's foreign purchaser duty surcharge on its share of one property, and the foreign owner
 * land tax surcharge for a full year on the land value entered, in the chosen jurisdiction. A
 * surcharge is the rate times the value, exact until it rounds half up to the cent; Victoria's
 * absentee owner surcharge on a fixed trust falls on the land held for absentee beneficiaries.
 * @param {ForeignBuyer} buyer @param {ForeignPurchase} purchase */
export function foreignSurcharge(buyer, purchase) {
  if (typeof purchase.place !== 'string' || !Object.hasOwn(FOREIGN_SURCHARGES, purchase.place)) throw new Error('Choose a state or territory.');
  const law = FOREIGN_SURCHARGES[purchase.place];
  if (!['residential', 'primary', 'other'].includes(purchase.use)) throw new Error('Choose what the property is used for.');
  checkBuyer(buyer);
  const whole = { min: 1, max: 1e9, integer: true, money: true };
  const share = number(purchase.share, whole);
  if (share > number(purchase.value, whole)) throw fieldError('The buyer’s share cannot be worth more than the whole property.', 'share');
  const land = number(purchase.land, { max: 1e9, integer: true, money: true });
  const tests = /** @type {{duty?: (b: ForeignBuyer) => Verdict, land?: (b: ForeignBuyer) => Verdict}} */ (
    TESTS[/** @type {keyof typeof TESTS} */ (purchase.place)]);
  const rate = surchargeRate(law, purchase.use);
  const dutyTest = rate && tests.duty ? tests.duty(buyer) : null;
  const duty = dutyTest?.foreign ? purchaseSurcharge(share, /** @type {string} */ (rate)) : 0n;
  const landTest = tests.land && (law.landOn === 'all' || purchase.use === 'residential') ? tests.land(buyer) : null;
  let surcharge = 0n;
  if (landTest?.foreign) {
    const trust = buyer.type !== 'individual' && buyer.type !== 'company';
    surcharge = landTaxCents(land, (trust && law.trustLand) || /** @type {string} */ (law.land)).amount;
    if (purchase.place === 'AU-VIC' && buyer.type === 'trust') surcharge = ratioCents(surcharge * hundredths(buyer.absentee), 10000n);
  }
  return { dutyRate: dutyTest ? Number(rate) : null, dutyTest: dutyTest?.why ?? noDuty(law), duty: Number(duty) / 100,
    landTest: landTest?.why ?? noLand(law), land: Number(surcharge) / 100 };
}

/** The Foreign Investment Review Board's fee for one application to acquire residential land in
 * 2026-27, from its Guidance Note 10 (version 12, 19 September 2026) and schedule of fees (version
 * 8, 1 July 2026), both read 19 November 2026. The fee constant for residential land is $1 million:
 * $15,600 to $1 million of consideration, then $31,300 for each further whole or part million to
 * $40 million, and $1,245,500 above it; $4,600 under $75,000. An established dwelling's fee is 3
 * times the amount. */
export const FIRB_FEES = { year: '2026-27', lower: 4600, base: 15600, step: 31300, constant: 1000000, maximum: 1245500, tiers: 40, established: 3 };

/** The FIRB application fee for 2026-27 on the consideration, in whole dollars: nil without an
 * application, else the residential land fee, tripled for an established dwelling. Lower fee rules,
 * concessions and waivers are not worked out.
 * @param {'none' | 'vacant' | 'established'} kind @param {string} consideration */
export function firbFee(kind, consideration) {
  if (!['none', 'vacant', 'established'].includes(kind)) throw new Error('Choose whether a FIRB application is made, and for which kind of residential land.');
  const value = number(consideration, { min: 1, max: 1e9, integer: true, money: true });
  if (kind === 'none') return { fee: 0 };
  const f = FIRB_FEES;
  // Above the fee constant, a multiple of it pays (multiple − 1) steps and any other amount the
  // multiple rounded down: both are the whole millions below the consideration.
  const fee = value < 75000 ? f.lower : value <= f.constant ? f.base : value > f.tiers * f.constant ? f.maximum
    : Math.floor((value - 1) / f.constant) * f.step;
  return { fee: kind === 'established' ? fee * f.established : fee };
}

/** The buyer as the result's inputs describe it. @param {ForeignBuyer} b */
function buyerText(b) {
  const interests = `foreign interests ${b.largest}% largest and ${b.combined}% together, absentee interests ${b.absentee}%`;
  return {
    individual: `an individual: ${{ citizen: 'an Australian citizen', permanent: 'a permanent visa holder', nz: 'a New Zealand citizen on a special category visa',
      other: 'another visa or none', partner: 'a partner or retirement visa holder' }[b.status]}`,
    company: `a company${b.overseas ? ' incorporated outside Australia' : ''}, ${interests}`,
    trust: `the trustee of a fixed or unit trust, ${interests}`,
    smsf: `the trustee of a self-managed super fund, ${interests}`,
    discretionary: `the trustee of a discretionary trust, ${b.capital}% of capital could go to foreign persons, foreign takers in default ${b.defaults}%`,
  }[b.type];
}

const FIRB_KINDS = { none: 'no FIRB application', vacant: 'FIRB application for residential land without an established dwelling',
  established: 'FIRB application for an established dwelling' };

/** @typedef {{kind: 'none' | 'vacant' | 'established', consideration?: string,
 * ownership?: 'sole' | 'joint' | 'tenant-in-common', interest?: string}} FirbApplication */

const ESTABLISHED_DWELLING_BAN = 'From 1 April 2025 to 30 June 2029 foreign persons are generally banned from buying established dwellings, with limited exceptions';
const FIRB_JOINT = 'This is the full fee before payment adjustments. Regulation 57(1) applies when at least 2 joint tenants incur equal fees for the same interest on the same day under subsection 113(1) of the Foreign Acquisitions and Takeovers Act 1975, and the fees are calculated under the same section of the Fees Imposition Regulations. If one fee is paid in full or in part on a later day, each remaining fee falls at the end of that day by the amount paid towards that one fee on that day';
const FIRB_IN_COMMON = 'A tenant in common pays the fraction of the full fee that corresponds to their ownership under regulation 57(2)';

/** @param {FirbApplication['ownership']} ownership @param {string} [interest] */
function firbOwnershipFraction(ownership, interest) {
  if (!ownership || !['sole', 'joint', 'tenant-in-common'].includes(ownership)) {
    throw new Error('Choose the FIRB ownership type: sole purchaser, joint tenant or tenant in common.');
  }
  if (ownership !== 'tenant-in-common') {
    if (interest && interest !== '1/1') throw new Error('A fractional FIRB ownership share applies to a tenant in common.');
    return [1n, 1n];
  }
  const fraction = POSITIVE_FRACTION.exec(interest ?? '');
  if (!fraction || BigInt(fraction[1]) >= BigInt(fraction[2])) {
    throw new Error('Enter the FIRB ownership share as a fraction above 0 and below 1, such as 1/2.');
  }
  return [BigInt(fraction[1]), BigInt(fraction[2])];
}

/** Use consideration under Foreign Acquisitions and Takeovers Regulation 2015 s 14.
 * Tenants in common pay their fraction of the whole fee under the fee regulations, s 57(2).
 * @param {FirbApplication} application @param {ForeignPurchase['use']} use */
export function firbApplicationFee({ kind, consideration, ownership, interest }, use) {
  const feeYear = FIRB_FEES.year;
  if (kind === 'none') return { feeYear, fee: 0, whole: 0, ownership: null, notes: [] };
  if (use !== 'residential') {
    throw new Error('The FIRB fee here is for residential land; agricultural and commercial land have their own fee steps.');
  }
  if (!consideration) throw new Error('Enter the consideration for the whole acquisition for FIRB.');
  const [numerator, denominator] = firbOwnershipFraction(ownership, interest);
  const whole = firbFee(kind, consideration).fee;
  const fee = Number(ratioCents(BigInt(whole) * 100n * numerator, denominator)) / 100;
  const notes = kind === 'established' ? [ESTABLISHED_DWELLING_BAN] : [];
  if (ownership === 'joint') notes.push(FIRB_JOINT);
  if (ownership === 'tenant-in-common') notes.push(FIRB_IN_COMMON);
  return { feeYear, fee, whole, ownership, notes };
}

/** The FIRB fee, its refusals marking the form's fields. @type {typeof firbApplicationFee} */
function pageFirbFee(firb, use) {
  try {
    return firbApplicationFee(firb, use);
  } catch (error) {
    const refused = /** @type {Error & { field?: string }} */ (error);
    if (refused.message.startsWith('Enter the consideration for')) refused.field = 'firb-consideration';
    if (refused.message.startsWith('Enter the FIRB ownership share')) refused.field = 'firb-interest';
    throw refused;
  }
}

/** The page's result: its inputs sentence, labelled rows, note and the comparison table. `generals`
 * holds each jurisdiction's general transfer duty on the whole property, which the caller works out
 * from its transfer duty scale, or null where the property is not residential. The comparison puts
 * the same buyer, answers and property in each jurisdiction, under its own test.
 * @param {ForeignBuyer} buyer @param {ForeignPurchase} purchase @param {Record<string, number | null>} generals
 * @param {FirbApplication} firb @param {(value: number) => string} aud */
export function foreignSurchargeResult(buyer, purchase, generals, firb, aud) {
  const r = foreignSurcharge(buyer, purchase);
  const { fee, feeYear, ownership, notes: firbNotes } = pageFirbFee(firb, purchase.use);
  const law = FOREIGN_SURCHARGES[purchase.place];
  const general = generals[purchase.place];
  const money = (/** @type {string} */ text) => aud(Number(text));
  // Each amount comes before its test, so the result opens on a figure.
  const rows = [[r.dutyRate === null ? 'Foreign purchaser duty surcharge' : `Foreign purchaser duty surcharge at ${r.dutyRate}% of the buyer’s share`,
    aud(r.duty)], ['Duty surcharge test', r.dutyTest]];
  if (general !== null) rows.push(['General transfer duty on the whole property, all buyers', aud(general)]);
  const feeBasis = ownership === 'joint' ? ' before payment adjustments' : ownership === 'tenant-in-common' ? ' on the ownership share' : '';
  if (firb.kind !== 'none') rows.push([`FIRB application fee for ${feeYear}${feeBasis}`, aud(fee)]);
  /** Cents of the upfront amounts, added exactly. @param {number[]} amounts */
  const sum = (amounts) => amounts.reduce((total, amount) => total + Math.round(amount * 100), 0) / 100;
  if (general !== null) {
    rows.push([firb.kind === 'none' ? 'Upfront total: general duty and duty surcharge' : 'Upfront total: general duty, duty surcharge and FIRB fee',
      aud(sum([general, r.duty, fee]))]);
  }
  rows.push(['Land tax surcharge for a full year', aud(r.land)], ['Land tax surcharge test', r.landTest]);
  const notes = ['Each test is the jurisdiction’s own, from your answers; the revenue office decides who is foreign', ...firbNotes];
  /** @type {Record<string, string[][]>} */
  const tables = {};
  if (general !== null) {
    tables.places = Object.entries(FOREIGN_SURCHARGES).map(([place, { name }]) => {
      const there = foreignSurcharge(buyer, { ...purchase, place });
      const duty = /** @type {number} */ (generals[place]);
      return [name, aud(duty), aud(there.duty), aud(sum([duty, there.duty, fee]))];
    });
  }
  const ownershipText = ownership === 'joint' ? 'joint tenant'
    : ownership === 'tenant-in-common' ? `tenant in common with a ${firb.interest} interest` : 'sole purchaser';
  // firbApplicationFee above refuses an application without a consideration or an ownership type.
  const application = firb.kind === 'none' ? FIRB_KINDS.none
    : `${FIRB_KINDS[firb.kind]}, federal consideration ${money(/** @type {string} */ (firb.consideration))}, ${ownershipText}`;
  return { inputs: `${law.name}, ${buyerText(buyer)}, ${{ residential: 'residential', primary: 'primary production', other: 'other' }[purchase.use]} `
    + `property worth ${money(purchase.value)}, buyer’s share ${money(purchase.share)}, land value for land tax ${money(purchase.land)}, ${application}`,
  rows, principal: 0, note: notes.join('. '), tables };
}
