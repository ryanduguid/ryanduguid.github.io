// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// The FBT car parking, debt waiver, housing, LAFHA, loan, meal entertainment, property, expense payment and residual forms: each reads its fields, runs its
// engine from assets/fbt-benefits.mjs or assets/fbt-housing.mjs and returns the rows assets/accounting-pages.mjs renders.
// The year's rate, threshold and days come from the form's data attributes, which the Node
// tests bind to the ATO's FBT rates and thresholds page as the include cites it.

import { checkDaysFromFirstUse } from './fbt-ev-exemption.mjs';
import { lafha } from './fbt-lafha-page.mjs';
import { count, fieldError } from './money.mjs';

const PARKING_METHODS = { station: 'commercial parking station method', market: 'market value method',
  average: 'average cost method', register: '12-week register method', spaces: 'spaces method' };

const parkingInputs = (value) => ({ method: value('method'), fee: value('fee'), benefits: value('benefits'), each: value('each'),
  firstFee: value('first-fee'), lastFee: value('last-fee'), registerValue: value('register-value'), days: value('days'),
  firstYear: value('first-year'), rate: value('rate'), spaceDays: value('space-days'), spaces: value('spaces'),
  employeesStart: value('employees-start'), employeesEnd: value('employees-end'), spacesStart: value('spaces-start'),
  spacesEnd: value('spaces-end'), contribution: value('contribution') });

// The inputs the chosen method reads, as the result's first line names them.
function parkingSummary(p, money) {
  const fee = `first business day fee ${money('fee')}`;
  const paid = `employee contributions ${money('contribution')}`;
  const method = {
    station: `${count(p.benefits, 'benefit')} at ${money('each')}, ${paid}`,
    market: `${count(p.benefits, 'benefit')} at a market value of ${money('each')}, ${paid}`,
    average: `${count(p.benefits, 'benefit')}, lowest fees ${money('first-fee')} on the first day and ${money('last-fee')} on the last, ${paid}`,
    register: `register value ${money('register-value')} over ${count(p.days, 'day')}, register first valid for the year ending 31 March ${p.firstYear}`,
    spaces: `${count(p.spaces, 'space')} at a daily rate amount of ${money('rate')} for ${count(p.spaceDays, 'day')}, employees ${p.employeesStart} `
      + `and ${p.employeesEnd}, eligible spaces ${p.spacesStart} and ${p.spacesEnd}, ${paid}`,
  }[p.method];
  return `${PARKING_METHODS[p.method]}, ${fee}, ${method}`;
}

function parkingRows(r, aud) {
  return [
    ...(r.average === undefined ? [] : [['Average cost of each benefit', aud(r.average)]]),
    ...(r.annual === undefined ? [] : [['Register value × 52 ÷ 12', aud(r.annual)]]),
    ...(r.statutoryBenefit === undefined ? [] : [['Total statutory benefit', aud(r.statutoryBenefit)],
      ['Average employees and eligible spaces', `${r.averageEmployees} and ${r.averageSpaces}`]]),
    ['Gross taxable value', aud(r.gross)],
    ...(r.contributionApplied === undefined ? [] : [['Employee contributions applied', aud(r.contributionApplied)],
      ['Excess contributions', aud(r.excess)]]),
    ['Taxable value', aud(r.taxableValue)],
  ];
}

// What each method reads that opens at 0 and cannot be nil once a benefit was provided. s 39FB(5): the parking period starts
// and ends on days a space gave a covered employee a benefit.
const PARKING_NEEDS = new Map([
  ['average', [['first-fee', 'the lowest all-day fee on the first day with a benefit'], ['last-fee', 'the lowest all-day fee on the last day with a benefit']]],
  ['register', [['days', 'the days from the first to the last day with a benefit']]],
  ['spaces', [['employees-start', 'at least 1 employee the election covers at the start of the parking period'],
    ['employees-end', 'at least 1 employee the election covers at the end of the parking period'],
    ['spaces-start', 'at least 1 eligible space at the start of the parking period'],
    ['spaces-end', 'at least 1 eligible space at the end of the parking period'], ['rate', 'the daily rate amount of each space']]],
]);

function parking(form, calculate, { aud, value, money }) {
  const year = { threshold: form.dataset.threshold, days: form.dataset.yearDays, ended: form.dataset.yearEnded };
  const p = parkingInputs(value);
  const r = calculate.fbtCarParking(p, year);
  const result = { inputs: parkingSummary(p, money) };
  if (!r.benefit) {
    return { ...result, rows: [['Taxable value', aud(0)]], principal: 0,
      note: `No car parking benefit arises: the first business day fee is not more than the $${year.threshold} threshold` };
  }
  const nil = PARKING_NEEDS.get(p.method)?.find(([name]) => Number(value(name)) === 0);
  if (nil) throw fieldError(`Enter ${nil[1]}.`, nil[0]);
  const rows = parkingRows(r, aud);
  return { ...result, rows, principal: rows.length - 1, note: parkingNote(p, r, Number(year.ended) - 1) };
}

// What a valued result rests on that the calculator cannot check, by method; `last` is the year before this one.
function parkingNote(p, r, last) {
  // s 39GF(3): a 10% rise on any day of an earlier year ended the register at that year's end.
  if (p.method === 'register') {
    return Number(p.firstYear) <= last ? 'Valid only if the number of car parking fringe benefits did not rise by '
      + `more than 10% on any day in the years ending 31 March ${p.firstYear} to ${last} (subsection 39GF(3)), which this `
      + 'calculator does not check' : undefined;
  }
  // s 39FB(6): the reduction for fewer employees needs representative numbers of employees and spaces.
  if (p.method === 'spaces') {
    return r.averageEmployees < r.averageSpaces ? 'The reduction for fewer employees than spaces applies only if both '
      + 'numbers are representative (subsection 39FB(6)), which this calculator does not check' : undefined;
  }
  // ss 39C, 39D and 39DA reduce each benefit by its own contribution, so a total is right only without excesses.
  return r.contributionApplied + r.excess > 0 ? 'Contributions come off in total: if one benefit’s contribution was '
    + 'more than its value, the excess does not reduce other benefits, so value that benefit separately' : undefined;
}

function loan(form, calculate, { aud, value, money }) {
  const year = { days: form.dataset.yearDays, rate: form.dataset.statutoryRate };
  const r = calculate.fbtLoan({ balances: value('balances'), accrued: value('accrued'), incomeUse: value('income-use'),
    deduction: value('deduction') }, year);
  return { inputs: `daily balances totalling ${money('balances')}, interest accrued ${money('accrued')}, `
    + `${value('income-use')}% income use, deduction for the interest accrued ${money('deduction')}`, principal: 5,
  rows: [[`Notional interest at ${year.rate}%`, aud(r.notional)], ['Gross taxable value', aud(r.gross)],
    ['Gross deduction', aud(r.grossDeduction)], ['Notional deduction', aud(r.notionalDeduction)],
    ['Reduction applied', aud(r.reduction)], ['Taxable value', aud(r.taxableValue)]] };
}

function meal(form, calculate, { aud, value, money }) {
  const year = { ended: form.dataset.yearEnded };
  const method = value('method');
  const first = Number(value('first-year'));
  // The years from the register's first valid year to the year before this one, oldest first.
  const years = [];
  for (let ended = first; ended < Number(year.ended); ended += 1) years.push(ended);
  const earlier = years.map((ended) => form.elements.namedItem(`earlier-${ended}`) ? value(`earlier-${ended}`) : '');
  const r = calculate.fbtMealEntertainment({ method, expenses: value('expenses'), registerBenefits: value('register-benefits'),
    registerTotal: value('register-total'), firstYear: value('first-year'), earlier }, year);
  if (method === 'split') {
    return { inputs: `50/50 split method, meal entertainment expenses ${money('expenses')}`, principal: 0,
      rows: [['Taxable value, 50% of the expenses', aud(r.taxableValue)]] };
  }
  return { inputs: `12-week register method, meal entertainment expenses ${money('expenses')}, register fringe benefits `
    + `${money('register-benefits')} of ${money('register-total')}, register first valid for the year ending 31 March ${first}`
    + `${years.map((ended) => `, expenses ${money(`earlier-${ended}`)} for ${ended}`).join('')}`, principal: 1,
  rows: [['Register percentage', `${r.registerPercent.toFixed(2)}%`], ['Taxable value', aud(r.taxableValue)],
    ['50/50 split method, for the same expenses', aud(calculate.fbtMealEntertainment({ method: 'split', expenses: value('expenses') }, year).taxableValue)]],
  note: 'Which method to elect is the employer’s choice' };
}

// Each property, in-house property or in-house residual valuation rule: how a result names it, and
// what its price field holds, or null where it reads only the notional value; the acquired rule reads both.
export const RULES = {
  'in-house-salary-packaging': ['in-house under salary packaging, the notional value', null],
  'in-house-trade-price': ['in-house made and sold to the trade, the lowest arm’s length price', 'lowest trade price'],
  'in-house-public-price': ['in-house made and sold to the public, 75% of the lowest public price', 'lowest public price'],
  'in-house-produced-other': ['in-house made but not identical, 75% of the notional value', null],
  'in-house-acquired': ['in-house bought for the business, the lesser of the arm’s length purchase price and the notional value',
    'arm’s length purchase price'],
  'in-house-other': ['in-house other, 75% of the notional value', null],
  'external-cost-price': ['external bought at arm’s length, the cost price', 'cost price'],
  'external-expenditure': ['external from a third party, the employer’s expenditure', 'employer’s expenditure'],
  'external-notional-value': ['external other, the notional value', null],
  'in-house-residual-salary-packaging': ['in-house residual under salary packaging, the notional value', null],
  'in-house-residual-public-price': ['in-house residual provided to the public, 75% of the lowest public price', 'lowest public price'],
  'in-house-residual-other': ['in-house residual other, 75% of the notional value', null],
};

/** Whether the rule reads the notional value. @param {string} method */
const readsNotional = (method) => RULES[method][1] === null || method === 'in-house-acquired'; // eslint-disable-line security/detect-object-injection -- the method is 1 of the form's own choices

/** Refuses a nil price or notional value the chosen rule reads: a box left at 0 would leave nothing taxable.
 * @param {string} method @param {Function} value */
function requireRuleValues(method, value) {
  const [, price] = RULES[method]; // eslint-disable-line security/detect-object-injection -- the method is 1 of the form's own choices
  if (price && Number(value('price')) === 0) throw fieldError(`Enter the ${price} to use this rule.`, 'price');
  if (readsNotional(method) && Number(value('notional')) === 0) throw fieldError('Enter the notional value to use this rule.', 'notional');
}

/** The valuation rule's part of a result's inputs line: its name and the figures it reads.
 * @param {string} method @param {Function} money */
function ruleSummary(method, money) {
  const [name, price] = RULES[method];
  const notional = readsNotional(method) ? `, notional value ${money('notional')}` : '';
  return `${name}${price ? `, ${price} ${money('price')}` : ''}${notional}`;
}

/** The s 62 reduction left, where the rule takes one, to end a result's inputs line.
 * @param {string} method @param {Function} money */
const reductionLeft = (method, money) => (method.startsWith('in-house-') && !method.endsWith('-salary-packaging')
  ? `, in-house reduction left ${money('available')}` : '');

/** The rows of the BenefitValue `r` that `labels` names and `r` has, in that order.
 * @param {Record<string, number | undefined>} r @param {[string, string][]} labels @param {Function} aud */
const valueRows = (r, labels, aud) => labels.filter(([key]) => r[key] !== undefined).map(([key, label]) => [label, aud(r[key])]);

/** The otherwise deductible rule's rows, RD named `rd`. @param {string} rd @returns {[string, string][]} */
const deductibleRows = (rd) => [['grossDeduction', 'Gross deduction'], ['deductionApplied', rd],
  ['notionalDeduction', 'Notional deduction'], ['reduction', 'Otherwise deductible reduction']];
/** @type {[string, string][]} */
const IN_HOUSE_ROWS = [['inHouseReduction', 'In-house reduction, section 62'], ['taxableValue', 'Taxable value']];
const IN_HOUSE_NOTE = 'The $1,000 in-house reduction in section 62 is for all of the employee’s in-house fringe benefits '
  + 'in the year together';

/** The notes a result rests on: the declaration or evidence a reduction needs, and s 62's annual total.
 * @param {Record<string, number | undefined>} r @param {string} declaration */
function benefitNote(r, declaration) {
  const notes = [(r.reduction ?? 0) > 0 && declaration, r.inHouseReduction !== undefined && IN_HOUSE_NOTE].filter(Boolean);
  return notes.length ? notes.join('. ') : undefined;
}

function property(_form, calculate, { aud, value, money }) {
  const method = value('method');
  const r = calculate.fbtProperty({ method, price: value('price'), notional: value('notional'), contribution: value('contribution'),
    incomeUse: value('income-use'), contributionDeduction: value('contribution-deduction'), available: value('available') });
  requireRuleValues(method, value);
  const rows = valueRows(r, [['gross', 'Value before the contribution'], ['contributionApplied', 'Employee contribution applied'],
    ['excess', 'Excess contribution'], ['valueAfterContribution', 'Value after the contribution'],
    ...deductibleRows('Deduction for the contribution applied'), ...IN_HOUSE_ROWS], aud);
  return { inputs: `${ruleSummary(method, money)}, employee contribution ${money('contribution')}, ${value('income-use')}% `
    + `income use, deduction for the contribution ${money('contribution-deduction')}${reductionLeft(method, money)}`,
  rows, principal: rows.length - 1,
  note: benefitNote(r, 'The otherwise deductible reduction needs the employee’s declaration before the declaration date '
    + '(paragraph 44(1)(c)), unless the benefit is an exclusive employee benefit or under a recurring fringe benefit declaration') };
}

function expensePayment(_form, calculate, { aud, value, money }) {
  const method = value('method');
  const r = calculate.fbtExpensePayment({ method, expenditure: value('expenditure'), paid: value('paid'),
    contribution: value('contribution'), incomeUse: value('income-use'), portionDeduction: value('portion-deduction'),
    price: value('price'), notional: value('notional'), available: value('available') });
  const external = method === 'external';
  if (!external) requireRuleValues(method, value);
  const paid = `expenditure ${money('expenditure')}, paid or reimbursed ${money('paid')}, employee contribution ${money('contribution')}`;
  const rows = external
    ? valueRows(r, [['gross', 'Payment or reimbursement'], ['contributionApplied', 'Employee contribution applied'],
      ['excess', 'Excess contribution'], ['valueAfterContribution', 'Value after the contribution'],
      ...deductibleRows('Deduction for the recipient’s portion applied'), ['taxableValue', 'Taxable value']], aud)
    : valueRows(r, [['gross', 'In-house value'], ['recipientsPortion', 'Recipient’s portion'],
      ['contributionApplied', 'Recipient’s portion applied'], ['excess', 'Excess portion'],
      ['valueAfterContribution', 'Value after the portion'], ...IN_HOUSE_ROWS], aud);
  return { inputs: external ? `external, ${paid}, ${value('income-use')}% income use, deduction for the recipient’s portion `
    + `${money('portion-deduction')}` : `${ruleSummary(method, money)}, ${paid}${reductionLeft(method, money)}`,
  rows, principal: rows.length - 1,
  note: benefitNote(r, 'The otherwise deductible reduction needs the evidence paragraph 24(1)(c) asks for, usually '
    + 'documentary evidence of the expenditure, and for most payments the employee’s declaration before the declaration date '
    + '(paragraph 24(1)(e))') };
}

// The electric cars exemption's conditions as the FBT car result names them, with their provisions.
const EV_CONDITIONS = {
  'current-employee': 'Provided to a current employee, s 8A(1)(a)',
  'zero-or-low-emissions': 'A battery electric or hydrogen fuel cell electric car, s 8A(1)(b)',
  'hybrid-committed': 'Committed before 1 April 2025 for a period that began before then and includes the benefit, Schedule 2 item 5(2)(b)',
  'hybrid-no-new-commitment': 'No new commitment from 1 April 2025 for a period including the benefit, Schedule 2 item 5(2)(c)',
  'hybrid-exempt-before': 'An exempt car benefit with the car before 1 April 2025, Schedule 2 item 5(2)(d) and (e)',
  'first-held-and-used': 'First held and used on or after 1 July 2022, Schedule 1 item 7(2)',
  'first-sale': 'No luxury car tax payable on the first retail sale before the benefit, s 8A(1)(c)',
  'other-supply': 'No luxury car tax payable on another sale or an import before the benefit, s 8A(1)(c)',
};
const EV_KINDS = { battery: 'battery electric', 'fuel-cell': 'hydrogen fuel cell electric', 'plug-in-hybrid': 'plug-in hybrid electric' };
const longDate = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export const EV_EXEMPT_NOTE = 'The taxable value before the exemption still counts in the employee’s reportable fringe benefits amount '
  + '(subsection 135P(3)), reported when the employee’s total for the year is more than $2,000, unless the car is a pooled or shared '
  + 'car, whose benefit is excluded. The car’s registration, insurance, repairs, maintenance and fuel, electricity included, are exempt '
  + 'too (subsection 53(1)) and not reported; a home charging station is not a car expense under that exemption';

/** The electric cars exemption for the FBT car form: its inputs, a row for each condition and the
 * verdict, or null for a car it cannot reach.
 * @param {HTMLFormElement} form @param {Record<string, Function>} calculate the engines
 * @param {{aud: Function, value: Function, money: Function}} format the page's helpers */
export function fbtEvResult(form, calculate, { aud, value, money }) {
  const kind = value('kind');
  if (kind === 'other') return null;
  const yes = (name) => value(name) === 'yes';
  const hybrid = kind === 'plug-in-hybrid'
    ? { committed: yes('hybrid-committed'), newCommitment: yes('hybrid-new'), exemptBefore: yes('hybrid-exempt-before') } : undefined;
  const e = calculate.fbtEvExemption({ vehicle: kind, currentEmployee: yes('current-employee'), firstUsed: value('first-used'),
    firstSale: value('first-sale'), lctValue: value('lct-value'), otherSupply: yes('other-supply'), ...(hybrid ? { hybrid } : {}) },
  { ended: form.dataset.yearEnded });
  checkDaysFromFirstUse(Number(value('days')), value('first-used'), Number(form.dataset.yearEnded));
  const commitments = hybrid ? `, ${hybrid.committed ? '' : 'not '}committed before 1 April 2025, ${hybrid.newCommitment ? 'a' : 'no'} new `
    + `commitment since, ${hybrid.exemptBefore ? 'an' : 'no'} exempt car benefit before 1 April 2025` : '';
  return { exempt: e.exempt,
    inputs: `${EV_KINDS[kind]} car for a ${yes('current-employee') ? 'current' : 'former or future'} employee, first held and used `
      + `${longDate(value('first-used'))}, first sold at retail ${longDate(value('first-sale'))} `
      + `${e.threshold === null ? 'after the FBT year, so after every benefit in it'
        : `at a luxury car tax value of ${money('lct-value')} against the ${e.saleYear} fuel-efficient threshold of ${aud(e.threshold)}`}, `
      + `${yes('other-supply') ? '' : 'no '}luxury car tax on another sale or an import before the benefit${commitments}`,
    rows: [...e.conditions.map(({ condition, met }) => [EV_CONDITIONS[condition], met ? 'met' : 'not met']),
      ['Electric cars exemption, section 8A', e.exempt ? 'applies' : 'does not apply']] };
}

function debtWaiver(_form, calculate, { aud, value, money }) {
  const fbtYear = value('fbt-period');
  const commercialBadDebt = value('commercial-bad-debt') === 'yes';
  const r = calculate.fbtDebtWaiver({ waived: value('waived'), fbtYear, commercialBadDebt });
  const inputs = `FBT year ${fbtYear}, amount waived ${money('waived')}, `
    + `${commercialBadDebt ? 'genuine commercial bad debt' : 'employment-related waiver'}`;
  if (!r.fringeBenefit) {
    return { inputs, rows: [['Taxable value', aud(0)]], principal: 0,
      note: 'No debt waiver fringe benefit arises: a genuine bad debt written off solely for commercial reasons is not '
        + 'provided in respect of employment (section 14; ATO FBT guide, chapter 8). Check income tax bad debt and '
        + 'commercial debt forgiveness rules instead' };
  }
  return { inputs, principal: 2,
    rows: [['Taxable value', aud(r.taxableValue)], ['Grossed-up taxable value (Type 2)', aud(r.grossedUp)], ['FBT at 47%', aud(r.fbt)]],
    note: 'Under section 15, the taxable value is the full amount waived: neither recipient’s contributions nor the '
      + 'otherwise deductible rule reduces a debt waiver fringe benefit. Assumes a non-exempt employment-related waiver '
      + 'and does not assess the section 58P minor benefits exemption (under $300; TD 2008/11 paragraph 14). If the total '
      + 'taxable value of the employee’s non-excluded fringe benefits for the FBT year is more than $2,000, report the '
      + 'benefit at the Type 2 gross-up rate (1.8868)' };
}

const RESIDUAL_LABELS = new Map([
  ['in-house-public-price', 'in-house identical public offering, 75% of lowest public price'],
  ['in-house-notional', 'in-house non-identical or fallback, 75% of notional value'],
  ['in-house-salary-packaging', 'in-house under salary packaging, 100% of notional value'],
  ['external-cost-price', 'external purchased at arm’s length, cost price'],
  ['external-expenditure', 'external third-party provider (not employer or associate), arm’s length expenditure'],
  ['external-notional', 'external other (non-arm’s length or associate), notional value'],
]);

const MINOR_BENEFIT_LABELS = new Map([
  ['excluded-in-house', 'Not available (in-house residual benefit, s 58P(1)(c))'],
  ['review-required', 'Review required (under $300; not automatically exempt)'],
  ['above-threshold', 'Not available ($300 or more, s 58P(1)(e))'],
  ['nil-taxable-value', 'Not needed (nil taxable value)'],
]);

function residualNote(r) {
  const parts = [];
  if (r.minorBenefitStatus === 'review-required') {
    parts.push('Taxable value is below $300, but the section 58P minor benefits exemption is not automatic: assess '
      + 'infrequency, regularity, associated benefits and surrounding circumstances under paragraph 58P(1)(f) and TR 2007/12');
  } else if (r.minorBenefitStatus === 'excluded-in-house') {
    parts.push('In-house residual fringe benefits do not qualify for the section 58P minor benefits exemption regardless '
      + 'of value (paragraph 58P(1)(c))');
  } else if (r.minorBenefitStatus === 'above-threshold') {
    parts.push('A benefit with a notional taxable value of $300 or more fails the section 58P(1)(e) minor benefits threshold');
  }
  if (r.section62Status === 'eligible') parts.push(IN_HOUSE_NOTE);
  else if (r.section62Status === 'excluded-salary-packaging') {
    parts.push('Salary-packaged in-house residual benefits are valued at 100% of notional value and are excluded from the '
      + '$1,000 section 62 reduction (subsection 62(2))');
  }
  parts.push('Does not apply the section 52 otherwise deductible rule or assess sections 47 and 47A exemptions, which '
    + 'require separate eligibility review. Type 1 gross-up requires employer or provider GST credit entitlement for '
    + 'providing the benefit, not merely GST on an invoice');
  return parts.join('. ');
}

function residual(form, calculate, { aud, value, money }) {
  const year = { fbtRate: form.dataset.fbtRate, ended: form.dataset.yearEnded };
  const method = value('method');
  const periodType = value('period-type');
  const type = value('type');
  const periodStart = value('period-start');
  const periodEnd = value('period-end');
  const r = calculate.fbtResidual({
    method, periodType, amount: value('amount'), contribution: value('contribution'),
    available: value('available'), type,
    ...(periodType === 'period' ? { periodStart, periodEnd } : {}),
  }, year);
  const period = periodType === 'period' ? `period ${longDate(periodStart)} to ${longDate(periodEnd)}` : 'non-period';
  const s62Input = r.section62Eligible ? `, in-house reduction left ${money('available')}` : '';
  const inputs = `${RESIDUAL_LABELS.get(method)}, ${period}, valuation amount ${money('amount')}, `
    + `employee contribution ${money('contribution')}${s62Input}, Type ${type} gross-up`;
  const s62Row = r.section62Status === 'eligible'
    ? [['In-house reduction, section 62', aud(r.inHouseReduction)]]
    : (r.section62Status === 'excluded-salary-packaging'
      ? [['In-house reduction, section 62', 'Not available (salary-packaged, s 62(2))']] : []);
  const rows = [
    ['Statutory valuation rule', r.provision],
    ...(r.periodDays === undefined ? [] : [['Period length (within FBT year)', count(r.periodDays, 'day')]]),
    ['Value before contribution', aud(r.gross)],
    ['Employee contribution applied', aud(r.contributionApplied)],
    ['Excess contribution', aud(r.excess)],
    ['Value after contribution', aud(r.valueAfterContribution)],
    ...s62Row,
    ['Taxable value', aud(r.taxableValue)],
    ['Section 58P minor benefit', MINOR_BENEFIT_LABELS.get(r.minorBenefitStatus)],
    [`Grossed-up taxable value (Type ${type})`, aud(r.grossedUp)],
    [`FBT at ${year.fbtRate}%`, aud(r.fbt)],
  ];
  return { inputs, rows, principal: rows.length - 1, note: residualNote(r) };
}

function housingIndexation(form) {
  const select = form.elements?.namedItem?.('state');
  const options = select?.options ? [...select.options] : [];
  return options.length ? Object.fromEntries(options.map((opt) => [opt.value, opt.dataset.factor])) : undefined;
}

function housingInputsSummary(method, value, money, type) {
  if (method === 'remote-area-exempt') return 'remote area of Australia, all section 58ZC conditions confirmed';
  const rent = `recipient’s rent ${money('contribution')}`;
  if (method === 'outside-australia') return `outside Australia, market rent ${money('market-value')}, ${rent}, Type ${type} gross-up`;
  if (method === 'accommodation-business') {
    const share = value('in-house') === 'yes' ? 'in-house (75%)' : 'non-in-house (100%)';
    return `accommodation business, ${share}, market rent ${money('market-value')}, ${rent}, Type ${type} gross-up`;
  }
  if (method === 'base-year') {
    return `Australia (non-remote) base year, market rent ${money('market-value')} over ${count(value('tenancy-days'), 'day')}, ${rent}, Type ${type} gross-up`;
  }
  return `Australia (non-remote) indexed year, prior statutory annual value ${money('prior-annual')}, ${value('state')}, `
    + `last base year ending 31 March ${value('base-year-ended')}, ${count(value('tenancy-days'), 'day')}, ${rent}, Type ${type} gross-up`;
}

function housingNote(method, r, type) {
  if (r.exempt) {
    return 'Exempt under section 58ZC and excluded from reportable fringe benefits. Requires all subsection 58ZC(2) '
      + 'conditions to be met: remote area in Australia for the whole tenancy period, current employee whose usual '
      + 'place of employment is in a remote area, business necessity or industry custom, and an arm’s length '
      + 'arrangement not entered into to obtain the concession (or the extended 100 km rule in subsection 140(1A) '
      + 'for qualifying regional hospitals, charities, ambulance and police employers)';
  }
  const parts = [];
  if (method === 'indexed') {
    parts.push('A material alteration changing market rent by 10% or more deems a new unit of accommodation '
      + '(subsection 26(5)) and starts a new base year, which this calculator does not check');
  }
  if (r.rfbaStatus === 'reportable') {
    parts.push('Standalone reportable fringe benefits amount uses Type 2 (1.8868) in whole dollars, cents dropped (s 135P(2)), '
      + 'regardless of employer FBT type; combine with other non-excluded benefits');
  } else if (r.rfbaStatus === 'at-or-below-threshold') {
    parts.push('Standalone taxable value does not exceed $2,000, so this benefit alone triggers no reportable fringe benefits '
      + 'amount; combine all non-excluded benefits at Type 2 (1.8868) if their total exceeds $2,000');
  }
  parts.push(type === '1'
    ? 'Type 1 requires GST credit entitlement for providing the benefit (such as commercial residential premises), '
      + 'not merely GST on an invoice'
    : 'Residential accommodation is ordinarily an input-taxed supply with no GST credits, so Type 2 (1.8868) applies '
      + 'unless credits are claimable');
  parts.push('Excludes ss 60 and 61C reductions, s 65J rebates and s 57A caps');
  return parts.join('. ');
}

function housingRfbaDisplay(r, aud) {
  if (r.rfbaStatus === 'reportable') return aud(r.rfba);
  if (r.rfbaStatus === 'at-or-below-threshold') return 'Not triggered standalone ($2,000.00 or less)';
  return 'Not needed (nil taxable value)';
}

function housing(form, calculate, { aud, value, money }) {
  const year = { fbtRate: form.dataset.fbtRate, ended: form.dataset.yearEnded, days: form.dataset.yearDays,
    indexation: housingIndexation(form) };
  const method = value('method');
  const type = value('type');
  const r = calculate.fbtHousing({
    method, marketValue: value('market-value'), inHouse: value('in-house') === 'yes',
    tenancyDays: value('tenancy-days'), priorStatutoryAnnualValue: value('prior-annual'),
    state: value('state'), baseYearEnded: value('base-year-ended'), contribution: value('contribution'), type,
  }, year);
  const inputs = housingInputsSummary(method, value, money, type);
  if (r.exempt) {
    return {
      inputs,
      rows: [['Statutory valuation rule', r.provision], ['Taxable value', aud(0)], [`FBT at ${year.fbtRate}%`, aud(0)],
        ['Reportable fringe benefits amount (s 135P)', 'Exempt: not reportable (s 58ZC)']],
      principal: 2,
      note: housingNote(method, r, type),
    };
  }
  const rows = [
    ['Statutory valuation rule', r.provision],
    ...(r.indexationFactor === undefined ? [] : [['State indexation factor (s 28)', r.indexationFactor]]),
    ...(r.inHouseFactor === undefined ? [] : [['In-house valuation factor', r.inHouseFactor]]),
    ...(r.statutoryAnnualValue === undefined ? [] : [['Statutory annual value', aud(r.statutoryAnnualValue)]]),
    ['Gross taxable value', aud(r.gross)],
    ['Recipient’s rent applied', aud(r.contributionApplied)],
    ['Excess rent', aud(r.excess)],
    ['Taxable value', aud(r.taxableValue)],
    [`Grossed-up taxable value (Type ${type})`, aud(r.grossedUp)],
    [`FBT at ${year.fbtRate}%`, aud(r.fbt)],
    ['Reportable fringe benefits amount (standalone, s 135P)', housingRfbaDisplay(r, aud)],
  ];
  return { inputs, rows, principal: rows.length - 2, note: housingNote(method, r, type) };
}

/** How a refusal that one entry answers starts, and the field to mark. */
const FIELD_REFUSALS = [['The deduction for the interest accrued cannot', 'deduction'], ['The register’s meal entertainment must be', 'register-total'],
  ['The deduction for the employee’s contribution cannot', 'contribution-deduction'], ['The payment or reimbursement cannot', 'paid'],
  ['The deduction for the recipient’s portion cannot', 'portion-deduction'], ['Enter the period start date', 'period-start'],
  ['Enter the period end date', 'period-end'], ['This period crosses 31 March', 'period-end'], ['The period start date must', 'period-start'], ['Tenancy days must', 'tenancy-days'],
  ['Enter eligible adult or child days', 'adult-days']];

/** The result of the FBT benefit form `form`, for renderResult in accounting-pages.mjs.
 * @param {HTMLFormElement} form @param {Record<string, Function>} calculate the engines
 * @param {{aud: Function, value: Function, money: Function}} format the page's helpers */
export function fbtBenefitResult(form, calculate, format) {
  const result = new Map([['fbt-car-parking', parking], ['fbt-debt-waiver', debtWaiver], ['fbt-housing', housing],
    ['fbt-lafha', lafha], ['fbt-loan', loan], ['fbt-meal-entertainment', meal], ['fbt-property', property],
    ['fbt-expense-payment', expensePayment], ['fbt-residual', residual]])
    .get(form.dataset.calculator);
  if (!result) throw new Error('Unknown calculator.');
  try {
    return result(form, calculate, format);
  } catch (error) {
    const refused = /** @type {Error} */ (error);
    const [, field] = FIELD_REFUSALS.find(([start]) => refused.message.startsWith(start)) ?? [];
    throw Object.assign(refused, field ? { field } : {});
  }
}
