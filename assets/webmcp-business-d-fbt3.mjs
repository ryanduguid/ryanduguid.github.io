// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { FBT_LAFHA_METHODS, FBT_LAFHA_YEARS } from './fbt-lafha.mjs';
import { checkModeFields } from './webmcp-business-c-workforce.mjs';

const fields = ['accommodationComponent', 'accommodationExpenses', 'foodComponent', 'foodExpenses',
  'adultDays', 'childDays'];
const allowed = new Set([...fields, 'normalFoodAmount']);
const byMethod = new Map([['maintains-home', allowed], ['fly-in-fly-out', allowed]]);
const required = new Map([['maintains-home', fields], ['fly-in-fly-out', fields]]);
const common = new Set(['method', 'allowance', 'ended']);

/** @param {import('./webmcp-tools.mjs').ToolKit} kit
 * @param {typeof import('./fbt-lafha.mjs').fbtLafha} fbtLafha */
export function fbtLafhaTool(kit, fbtLafha) {
  const { text, choice, whole, record, tool, dollars, CALCULATORS } = kit;
  return tool({
    name: 'calculate_fbt_lafha',
    title: 'FBT living-away-from-home allowance calculator',
    description: 'Calculate taxable value, Type 2 gross-up, FBT and standalone reportable amount in AUD for one LAFHA period. '
      + 'Confirm eligibility and expense evidence first. Section 31B uses the full allowance. Split periods if the rule changes.',
    inputSchema: record({
      method: choice(FBT_LAFHA_METHODS, 'Maintains a home in Australia (s 31), qualifying FIFO or DIDO (s 31A), or other (s 31B).'),
      ended: choice(FBT_LAFHA_YEARS, 'FBT year ending 31 March. Defaults to 2027.'),
      allowance: text('cost', 'Total allowance paid for this period in AUD.'),
      accommodationComponent: text('cost', 'Accommodation part of the allowance in AUD.'),
      accommodationExpenses: text('cost', 'Substantiated accommodation expense in AUD.'),
      foodComponent: text('cost', 'Food and drink part of the allowance in AUD.'),
      foodExpenses: text('cost', 'Eligible food expense in AUD after checking section 31G.'),
      normalFoodAmount: text('cost', 'Usual food costs already deducted in AUD. Defaults to zero.'),
      adultDays: whole(0, 1000000, 'Total eligible person-days for people aged 12 before the FBT year began.'),
      childDays: whole(0, 1000000, 'Total eligible person-days for younger children.'),
    }, ['method', 'allowance']),
    run(input) {
      const { method, allowance, ended = '2027', adultDays, childDays } = input;
      checkModeFields(input, method, byMethod, required, common);
      const r = fbtLafha(method === 'other' ? { method, allowance } : {
        ...input, method, allowance, adultDays: String(adultDays), childDays: String(childDays),
      }, { ended, fbtRate: '47' });
      return {
        fbtYearEnding: ended + '-03-31', method, provision: r.provision,
        exemptAccommodation: dollars(r.exemptAccommodation), statutoryFoodTotal: dollars(r.statutoryFoodTotal),
        applicableStatutoryFoodTotal: dollars(r.applicableStatutoryFoodTotal), exemptFood: dollars(r.exemptFood),
        totalReductions: dollars(r.totalReductions), taxableValue: dollars(r.taxableValue),
        grossUpType: 2, grossUpRate: '1.8868', fbtRatePercent: '47',
        grossedUpTaxableValue: dollars(r.grossedUp), fbt: dollars(r.fbt),
        rfbaStatus: r.rfbaStatus, rfbaStandalone: dollars(r.rfba), currency: 'AUD',
        source: CALCULATORS + 'fbt-lafha/',
      };
    },
  });
}
