// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// WebMCP tool descriptor for JobSeeker payment under Benefit Rate Calculator B (Social Security Act 1991 s 1068).
// Imported by assets/webmcp-business-e.mjs.

/** @typedef {import('./webmcp-tools.mjs').ToolKit} ToolKit */
/** @typedef {typeof import('./business-calculators.mjs')} BusinessCalculators */

/** The fact names an agent passes, in camel case, by the command's names. @param {string} key */
const camel = (key) => key.replace(/_([a-z0-9])/g, (_, letter) => letter.toUpperCase());

/** @param {ToolKit} kit
 * @param {Pick<BusinessCalculators, 'jobseekerPayment' | 'JOBSEEKER_YEARS' | 'JOBSEEKER_FACTS' | 'JOBSEEKER_SITUATIONS' | 'JOBSEEKER_PARTNERS'>} calculate */
export function jobseekerPaymentTool(kit, calculate) {
  const { tool, text, choice, record, CALCULATORS } = kit;
  const boolean = (/** @type {string} */ description) => ({ type: /** @type {const} */ ('boolean'), description });
  return tool({
    name: 'calculate_jobseeker_payment',
    title: 'JobSeeker payment calculator',
    description: 'One fortnight\'s JobSeeker payment on a day from 1 July 2026 to 19 March 2027 under Benefit Rate Calculator B '
      + '(Social Security Act 1991 s 1068): maximum basic rate, energy supplement and optional pharmaceutical allowance (read to '
      + '31 December 2026), less the ordinary income reduction (50% from $150 to $256 and 60% above, or 40% over $150 for a single '
      + 'principal carer) and partner income test where partnered. From 20 September 2026 maximum typical rates including energy '
      + 'supplement are $833.70 single and $763.00 partnered. Every fact must be true or the call is refused. Amounts in AUD with '
      + 'at most 2 decimal places.',
    inputSchema: record({
      date: text('date', 'The day the rate is for, YYYY-MM-DD, from 2026-07-01 to 2027-03-19.'),
      situation: choice(calculate.JOBSEEKER_SITUATIONS.map(([name]) => name),
        'Family situation under Table B (excluding exempt principal carer under point 1068-B5 and illness-separated or partner-in-gaol couples).'),
      pharmaceuticalAllowance: boolean('Whether pharmaceutical allowance under Module D is payable (read to 2026-12-31 only).'),
      ordinaryIncome: text('cost', 'Person\'s ordinary income a fortnight in AUD.'),
      partner: choice([...calculate.JOBSEEKER_PARTNERS],
        'Partner\'s status: none for single, not_receiving for a partner aged 22 or over and under Age Pension age receiving no social security payment (a partner of Age Pension age receiving no payment is not worked), or pension.'),
      partnerIncome: text('cost', 'Partner\'s ordinary income a fortnight in AUD ("0.00" for single).'),
      ...Object.fromEntries(calculate.JOBSEEKER_FACTS.map(([key, words]) => [camel(key),
        boolean(`Established that ${words}; false when omitted.`)])),
      scopeConfirmed: boolean('Confirmed: the stated scope holds; required true, false refuses.'),
    }, ['date', 'situation', 'pharmaceuticalAllowance', 'ordinaryIncome', 'partner', 'partnerIncome', 'scopeConfirmed']),
    run(input) {
      const facts = Object.fromEntries(calculate.JOBSEEKER_FACTS.map(([key]) => [key, input[camel(key)] ?? false]));
      const r = calculate.jobseekerPayment({
        date: input.date,
        situation: input.situation,
        pharmaceutical_allowance: input.pharmaceuticalAllowance,
        ordinary_income: input.ordinaryIncome,
        partner: input.partner,
        partner_income: input.partnerIncome,
        facts,
        year: calculate.JOBSEEKER_YEARS[0],
        scope_confirmed: input.scopeConfirmed,
      });
      return { ...r, source: `${CALCULATORS}jobseeker-payment/` };
    },
  });
}
