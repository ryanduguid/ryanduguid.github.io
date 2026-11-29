// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// WebMCP tool descriptor for the crypto CGT calculator. Imported by assets/webmcp-tools.mjs.

/** @typedef {import('./webmcp-tools.mjs').ToolKit} ToolKit */
/** @typedef {typeof import('./business-calculators.mjs')} BusinessCalculators */

/** An object without its undefined values, so a fact left out stays out of the command's call. @param {Record<string, unknown>} x */
const stated = (x) => Object.fromEntries(Object.entries(x).filter(([, value]) => value !== undefined));

/** The tool's input schema. @param {ToolKit} kit @param {readonly string[]} years */
function inputSchema(kit, years) {
  const { text, choice, record } = kit;
  const name = (/** @type {string} */ what) => ({ type: /** @type {const} */ ('string'), description: `${what}, not blank.` });
  const units = text('units', 'Units of the crypto asset, above 0, at most 6 decimal places.');
  const cost = (/** @type {string} */ what) => text('trillionCost', `${what} in AUD.`);
  const personalUse = { type: /** @type {const} */ ('boolean'),
    description: 'true when kept mainly for personal use or consumption (ITAA 1997 s 108-20); false when omitted.' };
  const parcel = record({
    parcel: name('A name for the parcel, used once'), asset: name('The crypto asset, such as "Coin A"'),
    acquired: text('date', 'Day acquired, YYYY-MM-DD.'), units,
    how: choice(['purchase', 'income', 'airdrop', 'chain_split'], 'How it was acquired: "income" for staking rewards and the like, '
      + 'at the market value when received; "chain_split" for a new asset from a chain split, with a nil cost base.'),
    acquisitionCost: cost('What was paid; for a purchase only'),
    marketValue: cost('Market value when received; for income or an airdrop only'),
    incidentalCosts: cost('Incidental costs of acquiring it; 0 when omitted for a purchase'), personalUse,
  }, ['parcel', 'asset', 'acquired', 'units', 'how']);
  const pick = record({ parcel: name('The name of a listed parcel'), units }, ['parcel', 'units']);
  const received = record({
    parcel: name('A name for the parcel received'), asset: name('The crypto asset received'), units,
    acquisitionCost: cost('Market value of the crypto asset given (s 110-25(2)(b))'),
    incidentalCosts: cost('Incidental costs of acquiring it; 0 when omitted'), personalUse,
  }, ['parcel', 'asset', 'units', 'acquisitionCost']);
  const disposal = record({
    event: choice(['sale', 'swap', 'lost_or_stolen', 'chain_split_ended'], '"swap" for crypto exchanged for another crypto asset; '
      + '"lost_or_stolen" at the first compensation or, with none, when the loss was discovered (CGT event C1).'),
    asset: name('The crypto asset disposed of'), date: text('date', 'Day of the CGT event, YYYY-MM-DD.'), units,
    capitalProceeds: cost('Money received, the market value of the crypto received in a swap, or compensation; 0 when none'),
    incidentalCosts: cost('Incidental costs of the disposal; 0 when omitted'),
    parcels: { type: 'array', maxItems: 1000, items: pick, description: 'With "selected" identification: the parcels and units taken.' },
    received,
  }, ['event', 'asset', 'date', 'units', 'capitalProceeds']);
  const other = (/** @type {string} */ what) => cost(`${what} from other CGT events this year; 0 when omitted`);
  return record({
    incomeYear: choice([...years], `Income year, ${years[0]} or ${years.at(-1)}.`),
    entity: choice(['individual', 'trust', 'complying_superannuation_entity', 'company'],
      'The taxpayer: an individual or trust has a 50% discount, a complying super fund 33 1/3%, a company none (s 115-100).'),
    identification: choice(['first_in_first_out', 'selected'], 'How parcels are matched; first_in_first_out when omitted.'),
    parcels: { type: 'array', maxItems: 1000, items: parcel, description: 'Each parcel held, 1 to 1,000.' },
    disposals: { type: 'array', maxItems: 1000, items: disposal, description: 'Each disposal, 1 to 1,000.' },
    otherDiscountCapitalGains: other('Discount capital gains'), otherCapitalGains: other('Other capital gains'),
    otherCapitalLosses: other('Capital losses'),
    priorNetCapitalLosses: cost('Net capital losses carried forward from earlier years; 0 when omitted'),
    scopeConfirmed: { type: 'boolean', description: 'true (the default) confirms the scope in the description: an Australian resident, '
      + 'crypto held on capital account and none of what it leaves out; false refuses.' },
  }, ['incomeYear', 'entity', 'parcels', 'disposals']);
}

/** The command's call from the tool's input: facts left out take the page's defaults. @param {Record<string, any>} input */
function call(input) {
  const holding = (/** @type {Record<string, any>} */ p, /** @type {boolean} */ bought) => ({
    parcel: p.parcel, asset: p.asset, units: p.units, acquisition_cost: p.acquisitionCost, market_value: p.marketValue,
    incidental_costs: p.incidentalCosts ?? (bought ? '0' : undefined), personal_use: p.personalUse });
  return {
    entity: input.entity, identification: input.identification ?? 'first_in_first_out',
    parcels: input.parcels.map((/** @type {Record<string, any>} */ p) => stated({ ...holding(p, p.how === 'purchase'), acquired: p.acquired, how: p.how })),
    disposals: input.disposals.map((/** @type {Record<string, any>} */ d) => stated({
      event: d.event, asset: d.asset, date: d.date, units: d.units, capital_proceeds: d.capitalProceeds, incidental_costs: d.incidentalCosts ?? '0',
      parcels: d.parcels, received: d.received && stated(holding(d.received, true)) })),
    other_discount_capital_gains: input.otherDiscountCapitalGains ?? '0', other_capital_gains: input.otherCapitalGains ?? '0',
    other_capital_losses: input.otherCapitalLosses ?? '0', prior_net_capital_losses: input.priorNetCapitalLosses ?? '0',
    year: input.incomeYear, scope_confirmed: input.scopeConfirmed ?? true };
}

/** The tool's answer from the command's result. @param {ReturnType<BusinessCalculators['cryptoCgt']>} r @param {string} calculators */
function answer(r, calculators) {
  const a = r.amounts;
  return { incomeYear: r.period, totalCapitalGains: a.total_capital_gains, capitalLosses: a.capital_losses, discount: a.discount,
    netCapitalGain: a.net_capital_gain, netCapitalLoss: a.net_capital_loss, netCapitalLossesCarriedForward: a.net_capital_losses_carried_forward,
    ordinaryIncome: a.ordinary_income, matches: r.matches, holdings: r.holdings, amounts: a, currency: 'AUD',
    source: `${calculators}crypto-cgt/` };
}

/** @param {ToolKit} kit @param {BusinessCalculators['cryptoCgt']} cryptoCgt @param {readonly string[]} years */
export function cryptoCgtTool(kit, cryptoCgt, years) {
  const { tool, CALCULATORS } = kit;
  return tool({
    name: 'calculate_crypto_cgt',
    title: 'Crypto CGT calculator',
    description: 'Capital gains and losses on crypto assets held in parcels for 2025-26 and 2026-27, and the year\'s net capital gain or '
      + 'net capital loss: a sale or a swap for another crypto asset is CGT event A1 (ITAA 1997 s 104-10), a swap\'s proceeds being the '
      + 'market value of the crypto received; lost or stolen crypto is CGT event C1. Parcels are matched first in, first out or as selected, '
      + 'and a gain is discounted when held at least 12 months, counting neither the day acquired nor the day of the event (s 115-25(1)). '
      + 'A personal use asset\'s loss is disregarded, as is its gain where it cost $10,000 or less. A parcel received as staking rewards or '
      + 'an airdrop takes the market value given. It refuses an asset acquired on or before 21 September 1999. A disposal dated before the '
      + 'income year is matched to parcels but not counted in the amounts for the year. Scope: an individual or trust that was an Australian '
      + 'resident throughout (s 115-100 limits the discount for foreign and temporary residents), a complying super fund or a company, with crypto '
      + 'held on capital account; it leaves out trading stock and crypto held in a business, decentralised finance, wrapping, lending, gifts, '
      + 'fees paid in crypto and the small business concessions. Amounts in AUD.',
    inputSchema: inputSchema(kit, years),
    run: (input) => answer(cryptoCgt(call(input)), CALCULATORS),
  });
}
