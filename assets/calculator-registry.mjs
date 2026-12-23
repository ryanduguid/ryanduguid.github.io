// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Only these local module names may reach import(). A page can have several forms.
const engines = new Map([
  ['abn-acn-check', ['abn-acn-check']],
  ['age-pension', ['age-pension']],
  ['alcohol-excise', ['alcohol-excise']],
  ['asic-fees', ['asic-fees']],
  ['ato-penalties-interest', ['ato-penalties-interest']],
  ['blackhole-expenditure', ['blackhole-expenditure']],
  ['book-to-tax', ['book-to-tax']],
  ['borrowing-expenses', ['borrowing-expenses']],
  ['break-even', ['business-core']],
  ['business-days', ['business-days']],
  ['business-use', ['business-core']],
  ['cash', ['business-core']],
  ['casual-overtime', ['casual-overtime']],
  ['cgt', ['cgt']],
  ['cgt-concessions', ['cgt-concessions']],
  ['cgt-parcels', ['cgt-parcels', 'cgt-parcels-page']],
  ['cgt-rollover', ['cgt-rollover', 'cgt-rollover-page']],
  ['company-tax', ['company-tax', 'company-tax-statement']],
  ['consolidation-eliminations', ['consolidation-eliminations']],
  ['contractor-employee', ['contractor-employee']],
  ['crypto-cgt', ['crypto-cgt']],
  ['debt-forgiveness', ['debt-forgiveness']],
  ['deferred-revenue', ['deferred-revenue']],
  ['deferred-tax', ['deferred-tax']],
  ['depreciation-pools', ['depreciation-pools']],
  ['div7a', ['div7a']],
  ['div7a-schedule', ['div7a']],
  ['division-296', ['division-296']],
  ['endorsement-review', ['endorsement-review']],
  ['esic', ['esic']],
  ['fbt-car', ['business-core', 'fbt-benefits', 'fbt-ev-exemption']],
  ['fbt-car-parking', ['fbt-benefits']],
  ['fbt-debt-waiver', ['fbt-benefits']],
  ['fbt-expense-payment', ['fbt-benefits']],
  ['fbt-housing', ['fbt-housing']],
  ['fbt-lafha', ['fbt-lafha']],
  ['fbt-instalment', ['fbt-instalment', 'fbt-return-page']],
  ['fbt-loan', ['fbt-benefits']],
  ['fbt-meal-entertainment', ['fbt-benefits']],
  ['fbt-property', ['fbt-benefits']],
  ['fbt-residual', ['fbt-benefits']],
  ['fbt-return', ['fbt-return', 'fbt-return-page']],
  ['first-home-owner-grant', ['business-core', 'first-home-owner-grant']],
  ['fixed-fee', ['business-core']],
  ['foreign-resident-withholding', ['foreign-resident-withholding']],
  ['foreign-surcharge', ['business-core', 'foreign-surcharge']],
  ['franking-account', ['franking-account']],
  ['ftb-part-b', ['ftb-part-b']],
  ['fuel-tax-credits', ['fuel-tax-credits']],
  ['gic-payment-plan', ['business-core']],
  ['gst', ['business-core']],
  ['gst-adjustments', ['gst-adjustments', 'gst-adjustments-page']],
  ['gst-corrections', ['gst-corrections']],
  ['gst-food-retailer', ['gst-food-retailer', 'gst-food-retailer-page']],
  ['gst-margin-scheme', ['gst-margin-scheme']],
  ['help-to-buy', ['help-to-buy']],
  ['hire-purchase', ['finance-schedule']],
  ['home-guarantee', ['home-guarantee']],
  ['hourly', ['business-core']],
  ['impairment-test', ['impairment-test']],
  ['instant-asset-write-off', ['instant-asset-write-off']],
  ['insurance-duty', ['insurance-duty']],
  ['jobseeker-payment', ['jobseeker-payment']],
  ['land-tax', ['land-tax']],
  ['lease', ['lease']],
  ['leave-provisions', ['leave-provisions']],
  ['loan', ['finance-schedule']],
  ['long-service-leave', ['long-service-leave']],
  ['luxury-car-tax', ['luxury-car-tax']],
  ['margin', ['business-core']],
  ['motor-vehicle-duty', ['motor-vehicle-duty']],
  ['non-resident-withholding', ['non-resident-withholding']],
  ['objection-deadline', ['business-core']],
  ['partnership-net-income', ['partnership-net-income']],
  ['payday-cashflow', ['payday-cashflow']],
  ['payg-instalments', ['business-core']],
  ['payroll-tax', ['payroll-tax']],
  ['payroll-tax-group', ['payroll-tax-group', 'payroll-tax-group-page']],
  ['payroll-tax-monthly', ['payroll-tax-monthly']],
  ['payroll-tax-reconcile', ['payroll-tax-reconcile', 'payroll-tax-reconcile-page']],
  ['pcg-2021-4', ['pcg-2021-4']],
  ['pcg-2021-4-allocation', ['pcg-2021-4']],
  ['portable-lsl-levy', ['portable-lsl-levy']],
  ['prepayments', ['prepayments']],
  ['psi-determination', ['psi-determination']],
  ['rd-tax-offset', ['rd-tax-offset']],
  ['rent-assistance', ['rent-assistance']],
  ['rental-property', ['rental-property', 'rental-property-result']],
  ['residential-vacancy-fee', ['residential-vacancy-fee']],
  ['salary-dividend', ['salary-dividend']],
  ['sgc-payday', ['sgc-payday']],
  ['smsf-member-allocation', ['smsf-member-allocation']],
  ['smsf-tax', ['smsf-tax']],
  ['sole-trader-company', ['sole-trader-company']],
  ['staff', ['business-core']],
  ['super-benefit-tax', ['dasp-tax', 'super-benefit-tax', 'super-lump-sum', 'super-withholding']],
  ['tax-invoice', ['tax-invoice']],
  ['termination-payment', ['business-core']],
  ['thin-capitalisation', ['thin-capitalisation']],
  ['thin-capitalisation-financial-adi', ['thin-capitalisation-financial-adi']],
  ['tofa-accruals', ['tofa-accruals']],
  ['tourist-refund', ['tourist-refund']],
  ['trading-stock', ['trading-stock']],
  ['transfer-duty', ['business-core', 'foreign-surcharge', 'land-duty']],
  ['trust-loss-tests', ['trust-loss-tests']],
  ['trust-streaming', ['trust-streaming']],
  ['unused-leave', ['unused-leave']],
  ['variance', ['business-core']],
  ['vehicle-class', ['vehicle-class']],
  ['vic-property-taxes', ['vic-property-taxes']],
  ['wine-equalisation-tax', ['wine-equalisation-tax']],
  ['workers-compensation', ['workers-compensation']],
]);

// Names come only from the registries below. A retry can change the query, never the path.
function loadEngine(name, suffix) {
  const url = new URL(`./${name}.mjs`, import.meta.url);
  url.search = suffix;
  return import(url.href); // eslint-disable-line no-unsanitized/method -- only allowlisted engine names form the path, retries change URL.search only
}

export async function loadBusinessCalculators(kinds, suffix = '') {
  const names = new Set(kinds.flatMap(kind => engines.get(kind) ?? []));
  const modules = await Promise.all([...names].map(name => loadEngine(name, suffix)));
  return Object.assign({}, ...modules);
}

const individual = new Set([
  'income-tax', 'take-home-pay', 'study-loan', 'salary-packaging',
  'novated-lease', 'bonus-withholding', 'division-293', 'lump-sum-arrears',
  'super-projection', 'sole-trader', 'concessional-catch-up', 'income-tests',
]);

// Secondary forms export their result from the engine itself.
const secondary = new Map([
  ['foreign-income-conversion', 'foreignIncomeConversionResult'],
  ['minors-income', 'minorsIncomeResult'],
  ['net-medical-expenses', 'netMedicalResult'],
  ['non-commercial-losses', 'nonCommercialLossesResult'],
]);

export async function loadIndividualCalculators(kinds, suffix = '') {
  const selected = kinds.filter(kind => individual.has(kind) || secondary.has(kind));
  const modules = await Promise.all(selected.map(kind =>
    loadEngine(secondary.has(kind) ? kind : `individual-${kind}-result`, suffix)));
  const results = new Map(selected.map((kind, i) => [kind, Reflect.get(modules.at(i), secondary.get(kind) ?? 'result')]));
  return {
    individualResult: (kind, value, aud) => results.get(kind)?.(value, aud),
    engines: modules.length ? Object.assign({}, ...modules.map(m => m.engines)) : undefined,
  };
}
