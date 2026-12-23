// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// An estimate of one individual's assessment for a full income year: income tax, offsets, the
// Medicare levy and surcharge and any compulsory study loan repayment, less the tax withheld that
// the person enters, as a refund or an amount owing.
import { incomeTax, medicareLevySurcharge, wholeDollars } from './income-tax.mjs';
import { number } from './money.mjs';
import { studyLoanRepayment } from './study-loan.mjs';
import { beneficiaryOffset, invalidCarerOffset, seniorsOffset, zoneOffset } from './individual-offsets.mjs';
import { privateHealthRebate, refuse } from './private-health-rebate.mjs';
import { foreignTaxOffset } from './foreign-income-tax-offset.mjs';

/**
 * @typedef {{year: string, residency: string, taxable: string, fringe: string, super: string, losses: string,
 *   foreign: string, studyLoan: boolean, uncoveredDays: string, spouse: string | null, spouseTaxable?: string, children: string,
 *   soleCare?: string | null, withheld: string, offsets?: Offsets, partYear?: import('./income-tax.mjs').PartYear, netLabour?: string,
 *   seniors?: Seniors, capitalGain?: boolean}} Return
 * @typedef {{status: string, fringe57a?: string, spouseRebate?: string, spouseEligible?: boolean, spouseExemptPension?: string}} Seniors
 */

/** The family that a resident's Medicare levy is tested on (Medicare Levy Act 1986 s 8, Compilation No. 53, 1 July 2026,
 * read 22 December 2026), or undefined for none. A married person's is the spouse and every dependent child. A person
 * with no spouse needs 'the sole care of another individual' (ITAA 1997 s 961-55(1), for s 8(1)(c)), and a child raises
 * their threshold only where 'family tax benefit ... was payable' to them for that child (s 8(6)). `soleCare` is the
 * number of those children, or null without sole care.
 * @param {Return} r @param {number} children @returns {import('./income-tax.mjs').LevyFamily | undefined} */
function levyFamily(r, children) {
  if (!['resident', 'part-year'].includes(r.residency)) return undefined;
  if (r.spouse !== null) {
    if (r.spouseTaxable === undefined) throw new Error('Enter your spouse’s taxable income: the Medicare levy family reduction is worked out on it.');
    return { spouse: wholeDollars(r.spouseTaxable), children };
  }
  if (children === 0 || r.soleCare === null) return undefined;
  if (r.soleCare === undefined) {
    throw new Error('Say whether you had sole care of a dependent child: the Medicare levy family reduction depends on it.');
  }
  const benefit = number(r.soleCare, { max: 20, integer: true });
  if (benefit > children) {
    // The field is the name of the input on the income tax page.
    throw Object.assign(new Error('Enter no more children with Family Tax Benefit than dependent children.'), { field: 'ftb-children' });
  }
  return { spouse: null, children: benefit };
}

/** An error the income tax page ties to one of its fields. @param {string} field @param {string} message */
const fieldError = (field, message) => Object.assign(new Error(message), { field });

/** The seniors and pensioners tax offset of a person who meets its pension condition, or undefined for one who does not
 * claim it. Rebate income (ITAA 1936 s 6(1)) is taxable income, reportable super contributions, total net investment loss
 * and the adjusted fringe benefits total, which counts a section 57A employer's amounts at 53%, rounded down to the dollar,
 * and other employers' in full, as the income tests calculator does. `spouseSenior` is whether the spouse has an offset of
 * their own, for their levy thresholds. It leaves out what this person could transfer to them. Read literally, regulations
 * s 12(1)(b) and (3)(a) then reduce this person's own base amount, which matters only where their rebate income is well above
 * a low taxable income. The ATO's page does not describe that reduction and australian-accounting does not apply it, so the
 * page discloses it instead.
 * @param {Return} r @param {{taxable: number, fringe: number, contributions: number, losses: number}} income */
function seniorsClaim(r, { taxable, fringe, contributions, losses }) {
  const s = r.seniors;
  if (!s) return undefined;
  if (r.residency !== 'resident') {
    throw fieldError('seniors', 'The seniors and pensioners tax offset is worked out for a full-year Australian resident only. Answer No to '
      + 'see the result without it, or use the ATO’s calculator.');
  }
  if (r.offsets?.rebatableBenefit !== undefined) {
    throw fieldError('rebatable-benefit', 'The beneficiary tax offset is not worked out beside the seniors and pensioners tax offset: a person '
      + 'entitled to both gets only the greater (ITAA 1936 s 160AAA(4)), and this calculator does not compare them. The ATO’s beneficiary '
      + 'tax offset and seniors and pensioners tax offset calculator does.');
  }
  if ((s.status === 'single') !== (r.spouse === null)) {
    throw new Error('For the seniors and pensioners tax offset, a person with a spouse all year is one of a couple and a person '
      + 'with no spouse is single.');
  }
  if (fringe > 0 && !s.fringe57a?.trim()) {
    throw fieldError('seniors-fringe', 'Enter how much of your reportable fringe benefits came from an employer exempt from fringe benefits tax '
      + 'under section 57A, or 0: only 53% of it counts for this offset.');
  }
  const exempt = wholeDollars(s.fringe57a?.trim() || '0');
  if (exempt > fringe) throw fieldError('seniors-fringe', 'Enter no more than your reportable fringe benefits total.');
  const rebateIncome = taxable + contributions + losses + fringe - exempt + Math.floor((exempt * 53) / 100);
  if (r.spouse === null) return { ...seniorsOffset(r.year, s.status, rebateIncome, null), rebateIncome, spouseSenior: false };
  if (s.spouseRebate === undefined) throw new Error('Enter your spouse’s rebate income: a couple is tested on half their joint rebate income.');
  if (typeof s.spouseEligible !== 'boolean') throw new Error('Say whether your spouse is also eligible for the seniors and pensioners tax offset.');
  if (s.spouseEligible && s.spouseExemptPension === undefined) {
    throw new Error('Enter your spouse’s exempt pension income, or 0: it reduces the unused offset they can transfer to you.');
  }
  const spouse = { rebateIncome: wholeDollars(s.spouseRebate), taxableIncome: wholeDollars(String(r.spouseTaxable)), eligible: s.spouseEligible,
    exemptPension: wholeDollars(s.spouseExemptPension ?? '0') };
  if (spouse.rebateIncome < spouse.taxableIncome) {
    throw fieldError('spouse-rebate', 'Enter at least your spouse’s taxable income: rebate income is that plus their reportable super, '
      + 'investment losses and reportable fringe benefits.');
  }
  const theirs = seniorsOffset(r.year, s.status, spouse.rebateIncome, { rebateIncome, taxableIncome: 0, eligible: false, exemptPension: 0 });
  return { ...seniorsOffset(r.year, s.status, rebateIncome, spouse), rebateIncome, spouseSenior: spouse.eligible && theirs.offset >= 1 };
}

/** Taxable income and the other parts of income, each in whole dollars; `spouse` is the spouse's
 * income for surcharge purposes, or null with no spouse all year, and `spouseTaxable` the spouse's taxable income. Only a resident pays the levy
 * surcharge, as the levy (Medicare Levy Act 1986 ss 8B(1)(d), 8C(1)(d) and 8D(1)(c): a prescribed
 * person, which includes a foreign resident, pays none). Repayment income adds exempt foreign
 * employment income to the parts of income for surcharge purposes (HESA s 154-5(1)). Where the family reduction leaves no
 * levy payable or reduces it, there is no repayment: HESA s 154-1(2), read 22 December 2026, says a person 'is not liable
 * under this section to pay an amount' for such a year, and the ATO's 'Compulsory repayments' (last updated 3 June 2026)
 * says the same of every study and training support loan. The result is
 * the tax withheld less the total, rounded to the cent: positive is a refund, negative an amount
 * owing. A part-year resident (`partYear`) pays no surcharge here and gets no study loan repayment,
 * as australian-accounting's personal-tax-estimate composes neither for one: the surcharge and the
 * repayment are worked out for a full-year resident.
 * @param {Return} r */
export function taxEstimate(r) {
  // ITAA 1997 Division 119 (Act No. 49 of 2026): a minimum tax on gains from CGT events from 1 July 2027, for a person
  // who is an Australian resident at any time in the year (s 119-10(1)(b)).
  if (r.capitalGain && r.year === '2027-28' && r.residency !== 'foreign') {
    throw fieldError('capital-gain', 'From 1 July 2027 a minimum tax can apply to a capital gain (Division 119 of the Income Tax Assessment Act 1997), which can add '
      + 'to the tax. This calculator does not work it out, so it gives no 2027-28 result with a capital gain.');
  }
  if (typeof r.studyLoan !== 'boolean') throw new Error('Say whether you have a study or training loan.');
  const [fringe, contributions, losses] = [r.fringe, r.super, r.losses].map(wholeDollars);
  const days = number(r.uncoveredDays, { max: 366, integer: true });
  const children = number(r.children, { max: 20, integer: true });
  const spouse = r.spouse === null ? null : wholeDollars(r.spouse);
  const withheld = Math.round(number(r.withheld, { max: 1e9, money: true }) * 100);
  if (r.residency === 'part-year' && r.studyLoan) {
    throw new Error('The study loan repayment is worked out for a full-year resident only: for a part-year resident, '
      + 'answer No and see the study and training loan repayment calculator.');
  }
  const taxable = wholeDollars(r.taxable);
  const family = levyFamily(r, children);
  const claim = seniorsClaim(r, { taxable, fringe, contributions, losses });
  const tax = incomeTax(r.taxable, r.year, r.residency, r.partYear, r.netLabour,
    family && claim ? { ...family, spouseSenior: claim.spouseSenior } : family, claim?.offset);
  const surcharge = medicareLevySurcharge({ year: r.year, taxable, fringe, super: contributions, losses, spouse,
    children, uncoveredDays: r.residency === 'resident' ? days : 0 });
  const loan = r.studyLoan ? studyLoanRepayment({ taxable: r.taxable, fringe: r.fringe, losses: r.losses,
    super: r.super, foreign: r.foreign }, r.year) : null;
  const repayment = tax.familyReduction ? 0 : loan?.repayment ?? 0;
  const cents = (/** @type {number} */ value) => Math.round(value * 100);
  const total = cents(tax.total) + cents(surcharge.surcharge) + cents(repayment);
  const result = { ...tax, ...(claim ? { seniorsClaim: claim } : {}), surchargeIncome: surcharge.income, surchargeThreshold: surcharge.threshold,
    surchargeRate: surcharge.rate, surcharge: surcharge.surcharge, repaymentIncome: loan?.repaymentIncome ?? 0,
    studyLoan: repayment, assessed: total / 100, withheld: withheld / 100, refund: (withheld - total) / 100 };
  return r.offsets ? withOffsets(result, r, r.offsets) : result;
}

/**
 * @typedef {{rebatableBenefit?: string, carer?: Omit<import('./individual-offsets.mjs').CarerInput, 'year'>,
 *   zone?: Omit<import('./individual-offsets.mjs').ZoneInput, 'year' | 'invalid_carer_tax_offset'>,
 *   privateHealth?: {maintained: boolean, lines: import('./private-health-rebate.mjs').StatementLine[]},
 *   foreign?: Record<string, unknown>}} Offsets
 */

/** The estimate with the further offsets. The non-refundable ones come off the tax on taxable
 * income in the order of ITAA 1997 s 63-10(1), never below nil: the seniors and pensioners tax offset (item 5) or the
 * beneficiary tax offset (item 15), which `seniorsClaim` refuses together, then the low income and low and middle income tax offsets, the invalid and invalid carer
 * tax offset and the zone or overseas forces tax offset (item 20), after the working Australians tax offset (item 3). None reduces the Medicare levy
 * or the surcharge. The zone offset's relevant rebate amount includes the invalid carer offset
 * (ITAA 1936 s 79A(4)). Dependant notional tax offsets for zone or overseas forces offsets need an
 * Australian resident claimant (ITAA 1997 s 961-5(1)(b)), so they are refused for a full-year
 * foreign resident and for a working holiday maker (whom this calculator models as a foreign
 * resident). The private health insurance tax offset is refundable (s 67-23 item 5) and
 * comes off the total, which it can take below nil; an excess premium reduction is added to it
 * (Private Health Insurance Act 2007 s 282-18(6)). A foreign resident gets no private health
 * insurance offset here: the estimate does not test that every person insured is an eligible
 * person (ITAA 1997 s 61-205(1)(c)). The foreign income tax offset (s 63-10(1) item 22) comes off last,
 * and what the tax on taxable income cannot take comes off the Medicare levy and then the surcharge,
 * never below nil (the ATO's Guide to foreign income tax offset rules 2026, 'About the FITO limit');
 * its worked limit takes this estimate's taxable income and its Medicare levy and surcharge as the
 * levy on that income (s 770-75(3)), and works only for a resident.
 * @template {{tax: number, wato?: number, seniors?: number, offset: number, lmito: number, medicare: number, surcharge: number, studyLoan: number,
 *   withheld: number, surchargeIncome: number}} T
 * @param {T} base @param {Return} r @param {Offsets} o */
function withOffsets(base, r, o) {
  const cents = (/** @type {number} */ value) => Math.round(value * 100);
  const benefit = o.rebatableBenefit === undefined ? null
    : beneficiaryOffset({ year: r.year, rebatable_benefit: o.rebatableBenefit });
  const carer = o.carer ? invalidCarerOffset({ ...o.carer, year: r.year }) : null;
  const zone = o.zone ? zoneOffset({ ...o.zone, year: r.year,
    invalid_carer_tax_offset: carer ? carer.offset.toFixed(2) : undefined }) : null;
  if (o.zone && Array.isArray(o.zone.dependants) && o.zone.dependants.length > 0) {
    if (r.residency === 'foreign') {
      refuse('estimate.residency_unsupported', 'A full-year foreign resident cannot claim dependant notional tax offsets '
        + 'for the zone or overseas forces tax offset (ITAA 1997 s 961-5(1)(b)).');
    }
    if (r.residency === 'working-holiday') {
      refuse('estimate.residency_unsupported', 'This calculator takes a working holiday maker as a foreign resident and '
        + 'does not test Australian residence for the zone or overseas forces dependant notional tax offset '
        + '(ITAA 1997 s 961-5(1)(b)).');
    }
  }
  let privateHealth = null;
  if (o.privateHealth) {
    if (r.residency !== 'resident') {
      refuse('input.field_unknown', 'The private health insurance tax offset needs every person insured to be an eligible '
        + 'person (ITAA 1997 s 61-205(1)(c)), which this calculator does not test for a foreign or part-year resident or working holiday maker.');
    }
    privateHealth = privateHealthRebate({ year: r.year, income_for_surcharge_purposes: String(base.surchargeIncome),
      spouse_income_for_surcharge_purposes: r.spouse ?? undefined, dependent_children: Number(r.children),
      maintained_dependent_person: o.privateHealth.maintained, lines: o.privateHealth.lines });
  }
  let foreign = null;
  if (o.foreign) {
    const worked = o.foreign.limit_method === 'worked';
    if (worked && r.residency !== 'resident') {
      refuse('foreign_income_tax_offset.worked_residency', 'The worked foreign income tax offset limit uses a full-year resident’s rates; for a foreign or '
        + 'part-year resident or working holiday maker, give the income tax payable figures instead.');
    }
    foreign = foreignTaxOffset({ ...o.foreign, year: r.year, ...(worked ? { taxable_income: r.taxable,
      medicare_levy: ((cents(base.medicare) + cents(base.surcharge)) / 100).toFixed(2) } : {}) });
  }
  let left = cents(base.tax);
  const apply = (/** @type {number} */ amount) => {
    const applied = Math.min(left, cents(amount));
    left -= applied;
    return applied / 100;
  };
  const applied = { ...(base.wato === undefined ? {} : { wato: apply(base.wato) }),
    ...(base.seniors === undefined ? {} : { seniors: apply(base.seniors) }), beneficiary: apply(benefit?.offset ?? 0),
    offset: apply(base.offset), lmito: apply(base.lmito),
    carerOffset: apply(carer?.offset ?? 0), zoneOffset: apply(zone?.offset ?? 0) };
  let unusedForeign = cents(foreign?.offset ?? 0);
  const take = (/** @type {number} */ from) => {
    const taken = Math.min(from, unusedForeign);
    unusedForeign -= taken;
    return taken;
  };
  const [fromTax, fromLevy] = [take(left), take(cents(base.medicare))];
  const fromSurcharge = take(cents(base.surcharge));
  left -= fromTax;
  const total = left + cents(base.medicare) - fromLevy;
  const assessed = total + cents(base.surcharge) - fromSurcharge + cents(base.studyLoan) + cents(privateHealth?.excess ?? 0)
    - cents(privateHealth?.offset ?? 0);
  const withheld = cents(base.withheld);
  return { ...base, ...applied, foreignOffset: (fromTax + fromLevy + fromSurcharge) / 100, foreignUnused: unusedForeign / 100,
    netTax: left / 100, total: total / 100, assessed: assessed / 100,
    refund: (withheld - assessed) / 100, benefit, carer, zone, privateHealth, foreign };
}
