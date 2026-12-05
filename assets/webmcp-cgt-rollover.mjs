// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// WebMCP descriptor for CGT roll-overs (Subdivisions 126-A, 152-E and 122-A).

import { CGT_ROLLOVER_BASES, CGT_ROLLOVER_MODES } from './cgt-rollover.mjs';

const TOP_FACTS = /** @type {const} */ ({
  transferor: 'transferor', event: 'event', eventDate: 'event_date', basis: 'basis',
  separatedAndBreakdownConnected: 'separated_and_breakdown_connected', tradingStock: 'trading_stock',
  titlePasses: 'title_passes', transferorAcquired: 'transferor_acquired', costBase: 'cost_base',
  reducedCostBase: 'reduced_cost_base', assetClass: 'asset_class', capitalProceeds: 'capital_proceeds',
  expenditure: 'expenditure', basicConditionsMet: 'basic_conditions_met', capitalGain: 'capital_gain',
  disregarded: 'disregarded', lastCgtEvent: 'last_cgt_event', earnoutLatestDue: 'earnout_latest_due',
  case: 'case', conditionsMet: 'conditions_met', shares: 'shares', liabilities: 'liabilities',
});
const REP_KEYS = /** @type {const} */ ({
  label: 'label', date: 'date', firstElementCostBase: 'first_element_cost_base',
  incidentalCosts: 'incidental_costs', fourthElementExpenditure: 'fourth_element_expenditure', qualifies: 'qualifies',
});
const ASSET_KEYS = /** @type {const} */ ({
  label: 'label', acquired: 'acquired', assetClass: 'asset_class', costBase: 'cost_base',
  reducedCostBase: 'reduced_cost_base', marketValue: 'market_value', precluded: 'precluded',
  capitalProceeds: 'capital_proceeds',
});

/** @param {Record<string, unknown>} src @param {Record<string, string>} keys */
const mapKeys = (src, keys) => Object.fromEntries(Object.entries(src).map(([k, v]) => [keys[k], v]));

/** @param {import('./webmcp-tools.mjs').ToolKit} kit */
function rolloverItemSchemas({ choice, record, text }) {
  const repSchema = record({
    label: { type: 'string', description: 'Non-empty label for the replacement asset or fourth element expenditure.' },
    date: text('date', 'YYYY-MM-DD date acquired or fourth element expenditure incurred.'),
    firstElementCostBase: text('trillionCost', 'First element of cost base in AUD, non-negative, at most 2dp and 1e12.'),
    incidentalCosts: text('trillionCost', 'Optional incidental costs in AUD.'),
    fourthElementExpenditure: text('trillionCost', 'Optional fourth element expenditure in AUD.'),
    qualifies: { type: 'boolean', description: 'true when active asset and s 104-197(2) stakeholder rules are satisfied at period end.' },
  }, ['label', 'date', 'firstElementCostBase', 'qualifies']);
  const assetSchema = record({
    label: { type: 'string', description: 'Non-empty label for the disposed asset.' },
    acquired: text('date', 'YYYY-MM-DD acquisition date of the asset (from 1985-09-20).'),
    assetClass: choice(['ordinary', 'collectable', 'personal_use'], 'CGT asset class.'),
    costBase: text('trillionCost', 'Asset cost base when disposed of, in AUD.'),
    reducedCostBase: text('trillionCost', 'Asset reduced cost base when disposed of, in AUD.'),
    marketValue: text('trillionCost', 'Asset market value when disposed of, in AUD.'),
    precluded: { type: 'boolean', description: 'true when the asset is a precluded asset under ITAA 1997 s 122-25(3).' },
    capitalProceeds: text('trillionCost', 'Optional stated capital proceeds attributed to this asset, in AUD.'),
  }, ['label', 'acquired', 'assetClass', 'costBase', 'reducedCostBase', 'marketValue', 'precluded']);
  return { repSchema, assetSchema };
}

/** @param {import('./webmcp-tools.mjs').ToolKit} kit @param {string[]} years */
function rolloverInputSchema(kit, years) {
  const { choice, record, text, whole } = kit;
  const { repSchema, assetSchema } = rolloverItemSchemas(kit);
  return record({
    rollover: choice(CGT_ROLLOVER_MODES, 'Roll-over subdivision to apply.'),
    year: choice(years, 'Income year of the CGT trigger event (from 2020-21 to 2026-27).'),
    scopeConfirmed: { type: 'boolean', description: 'You must confirm eligibility and scope. Omitting this field assumes you have done so (true). Pass false if either is unconfirmed and the tool will refuse the calculation.' },
    facts: record({
      transferor: choice(['individual', 'company', 'trustee'], 'Transferor entity kind (122-A accepts individual or trustee only).'),
      event: choice(['A1', 'B1', 'D1', 'D2', 'D3', 'F1'], '126-A CGT trigger event.'),
      eventDate: text('date', 'YYYY-MM-DD date of the CGT event within the selected income year.'),
      basis: choice(CGT_ROLLOVER_BASES, '126-A court order, maintenance agreement, arbitral award or binding agreement.'),
      separatedAndBreakdownConnected: { type: 'boolean', description: '126-A agreement bases: true when s 126-25 conditions are met.' },
      tradingStock: { type: 'boolean', description: '126-A A1/B1: true when the asset is trading stock of the transferor.' },
      titlePasses: { type: 'boolean', description: '126-A B1: true when title passes at or before the end of the agreement.' },
      transferorAcquired: text('date', '126-A A1/B1: YYYY-MM-DD date transferor acquired the asset (from 1985-09-20).'),
      costBase: text('trillionCost', '126-A A1/B1: transferor cost base in AUD.'),
      reducedCostBase: text('trillionCost', '126-A A1/B1: transferor reduced cost base in AUD.'),
      assetClass: choice(['ordinary', 'collectable', 'personal_use'], '126-A A1/B1 asset character.'),
      capitalProceeds: text('trillionCost', '126-A A1/B1 optional stated capital proceeds in AUD.'),
      expenditure: text('trillionCost', '126-A D1/D2/D3/F1 transferor expenditure or incidental costs in AUD.'),
      basicConditionsMet: { type: 'boolean', description: '152-E: true when Subdivision 152-A basic conditions are met.' },
      capitalGain: text('trillionCost', '152-E: capital gain after earlier concessions and discount, in AUD.'),
      disregarded: text('trillionCost', '152-E: part of the capital gain chosen to disregard, above nil and at most capitalGain.'),
      lastCgtEvent: text('date', '152-E: YYYY-MM-DD date of the last CGT event in the income year for the roll-over.'),
      earnoutLatestDue: text('date', '152-E: optional latest look-through earnout due date.'),
      replacementAssets: { type: 'array', maxItems: 1000, items: repSchema, description: '152-E: 1 to 1,000 replacement assets.' },
      case: choice(['asset', 'business'], '122-A: disposal of one asset or all assets of a business.'),
      conditionsMet: { type: 'boolean', description: '122-A: true when ss 122-20 and 122-25 consideration and ownership rules are met.' },
      shares: whole(1, 1000000000, '122-A: whole number of shares received (1 to 1,000,000,000).'),
      liabilities: text('trillionCost', '122-A: optional liabilities undertaken by the company in AUD.'),
      assets: { type: 'array', maxItems: 1000, items: assetSchema, description: '122-A: 1 to 1,000 assets disposed of.' },
    }, []),
  }, ['rollover', 'year', 'facts']);
}

/**
 * WebMCP descriptor for the CGT roll-overs calculator.
 * @param {import('./webmcp-tools.mjs').ToolKit} kit
 * @param {{cgtRollover: typeof import('./cgt-rollover.mjs').cgtRollover,
 *   CGT_ROLLOVER_YEARS: typeof import('./cgt-rollover.mjs').CGT_ROLLOVER_YEARS}} calculate
 */
export function cgtRolloverTool(kit, { cgtRollover, CGT_ROLLOVER_YEARS }) {
  return toolEntry(kit, cgtRollover, CGT_ROLLOVER_YEARS);
}

/**
 * @param {import('./webmcp-tools.mjs').ToolKit} kit
 * @param {typeof import('./cgt-rollover.mjs').cgtRollover} cgtRollover
 * @param {typeof import('./cgt-rollover.mjs').CGT_ROLLOVER_YEARS} CGT_ROLLOVER_YEARS
 */
function toolEntry(kit, cgtRollover, CGT_ROLLOVER_YEARS) {
  const { tool, CALCULATORS } = kit;
  return tool({
    name: 'calculate_cgt_rollover',
    title: 'CGT roll-overs calculator',
    description: 'Carry out the consequences in AUD of a CGT roll-over chosen and available in 2020-21 to 2026-27 under ITAA 1997 '
      + 'Subdivision 126-A (marriage or relationship breakdown), Subdivision 152-E (small business roll-over, replacement asset '
      + 'period s 104-190(1A), CGT events J5 and J6) or Subdivision 122-A (disposal to a wholly-owned company). Excludes pre-CGT '
      + 'assets, Division 114 indexation, CGT event J2, Division 122 creation cases, Subdivision 122-B, Subdivision 124-M scrip '
      + 'for scrip and Division 615 business restructures.',
    inputSchema: rolloverInputSchema(kit, CGT_ROLLOVER_YEARS),
    run({ rollover, year, facts, scopeConfirmed = true }) {
      /** @type {Record<string, unknown>} */
      const mapped = {};
      for (const [k, v] of Object.entries(facts)) {
        if (k === 'replacementAssets') mapped.replacement_assets = v.map((/** @type {Record<string, unknown>} */ r) => mapKeys(r, REP_KEYS));
        else if (k === 'assets') mapped.assets = v.map((/** @type {Record<string, unknown>} */ a) => mapKeys(a, ASSET_KEYS));
        else mapped[TOP_FACTS[/** @type {keyof typeof TOP_FACTS} */ (k)]] = v;
      }
      const { warnings: _w, ...out } = cgtRollover({ rollover, facts: mapped, year, scope_confirmed: scopeConfirmed });
      return { ...out, currency: 'AUD', source: `${CALCULATORS}cgt-rollover/` };
    },
  });
}
