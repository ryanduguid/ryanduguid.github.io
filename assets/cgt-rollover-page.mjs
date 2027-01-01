// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Form mapping, input text summary and result-table formatting for `/tools/business-calculators/cgt-rollover/`.

import { addMonths, formatDay, longDay, parseDate } from './aa-command.mjs';
import { AGREEMENT_BASES, WARN_J5_J6, cgtRollover } from './cgt-rollover.mjs';
import { fieldError } from './money.mjs';

const MODE_WORDS = new Map([['marriage_breakdown', 'Subdivision 126-A marriage or relationship breakdown'],
  ['small_business', 'Subdivision 152-E small business roll-over'], ['wholly_owned_company', 'Subdivision 122-A wholly-owned company roll-over']]);
const BASIS_WORDS = new Map([['court_order', 'court order'], ['maintenance_agreement', 'court-approved maintenance agreement'],
  ['arbitral_award', 'arbitral award'], ['financial_agreement', 'Part VIIIA financial agreement'],
  ['part_viiiab_financial_agreement', 'Part VIIIAB financial agreement'], ['state_law_agreement', 'binding state, territory or foreign agreement']]);

/** Parse pipe-delimited table lines from a form textarea. @param {string} text @param {(cells: string[]) => Record<string, unknown>} map */
const parseLines = (text, map) => text.split('\n').map((s) => s.trim()).filter(Boolean).map((line) => map(line.split('|').map((c) => c.trim())));
const opt = (/** @type {string} */ key, /** @type {string} */ val) => (val.trim() ? { [key]: val.trim() } : {});
/** Yes or no as a boolean; any other text passes through for the engine to refuse. @param {string} text */
const boolCell = (text) => (text === 'yes' || text === 'true' ? true : text === 'no' || text === 'false' || text === '' ? false : text);
/** Surplus cells pass through as an unknown fact for the engine to refuse. @param {string[]} extra */
const extraCells = (extra) => (extra.length ? { extra: extra.join(' | ') } : {});

/** @param {(name: string) => string} value @param {(k: string) => boolean} yes */
function mbFormFacts(value, yes) {
  const basis = value('mb-basis');
  const event = value('mb-event');
  const disposal = event === 'A1' || event === 'B1';
  return {
    transferor: value('mb-transferor'), event, event_date: value('mb-event-date'), basis,
    ...(AGREEMENT_BASES.includes(basis) ? { separated_and_breakdown_connected: yes('mb-separated') } : {}),
    ...(disposal ? {
      trading_stock: yes('mb-trading-stock'), ...(event === 'B1' ? { title_passes: yes('mb-title-passes') } : {}),
      transferor_acquired: value('mb-acquired'), cost_base: value('mb-cost-base'),
      reduced_cost_base: value('mb-reduced-cost-base'), asset_class: value('mb-asset-class'), ...opt('capital_proceeds', value('mb-proceeds')),
    } : { expenditure: value('mb-expenditure') }),
  };
}

/** Form values shaped as the `cgt-rollover` command's call. @param {(name: string) => string} value */
export function cgtRolloverFormInput(value) {
  const year = value('year');
  const rollover = value('rollover');
  const yes = (/** @type {string} */ k) => value(k) === 'yes';
  if (rollover === 'marriage_breakdown') return { rollover, facts: mbFormFacts(value, yes), year, scope_confirmed: true };
  if (rollover === 'small_business') {
    const rep = parseLines(value('sb-replacement-assets'), ([label = '', date = '', first = '', inc = '', fourth = '', qualifies = 'no', ...extra]) => ({
      label, date, first_element_cost_base: first, ...opt('incidental_costs', inc), ...opt('fourth_element_expenditure', fourth),
      qualifies: boolCell(qualifies), ...extraCells(extra),
    }));
    const facts = {
      basic_conditions_met: yes('sb-basic'), capital_gain: value('sb-capital-gain'), disregarded: value('sb-disregarded'),
      last_cgt_event: value('sb-last-event'), ...opt('earnout_latest_due', value('sb-earnout-due')),
      ...(rep.length ? { replacement_assets: rep } : {}),
    };
    return { rollover, facts, year, scope_confirmed: true };
  }
  const assets = parseLines(value('co-assets'), ([label = '', acquired = '', assetClass = 'ordinary', cost = '', reduced = '', mv = '',
    precluded = 'no', proceeds = '', ...extra]) => ({
    label, acquired, asset_class: assetClass, cost_base: cost, reduced_cost_base: reduced, market_value: mv,
    precluded: boolCell(precluded), ...opt('capital_proceeds', proceeds), ...extraCells(extra),
  }));
  const facts = {
    transferor: value('co-transferor'), case: value('co-case'), conditions_met: yes('co-conditions'),
    event_date: value('co-event-date'), shares: Number(value('co-shares')), ...opt('liabilities', value('co-liabilities')), assets,
  };
  return { rollover, facts, year, scope_confirmed: true };
}

/** Plain-English summary of a `cgt-rollover` input for the result box and boundary table.
 * @param {ReturnType<typeof cgtRolloverFormInput>} x @param {(n: number) => string} aud */
export function cgtRolloverInputsText(x, aud) {
  const moneyStr = (/** @type {string} */ v) => aud(Number(v) || 0);
  const f = /** @type {Record<string, any>} */ (x.facts);
  if (x.rollover === 'marriage_breakdown') {
    const head = `${x.year}; ${MODE_WORDS.get(x.rollover)}; ${f.transferor}, event ${f.event} on ${longDay(f.event_date)}, ${BASIS_WORDS.get(f.basis)}`;
    if (f.event !== 'A1' && f.event !== 'B1') return `${head}; expenditure ${moneyStr(f.expenditure)}`;
    const proc = f.capital_proceeds ? `; capital proceeds ${moneyStr(f.capital_proceeds)}` : '';
    return `${head}; ${f.asset_class.replace('_', ' ')} asset acquired ${longDay(f.transferor_acquired)}; cost base ${moneyStr(f.cost_base)}, `
      + `reduced cost base ${moneyStr(f.reduced_cost_base)}${proc}`;
  }
  if (x.rollover === 'small_business') {
    const count = f.replacement_assets?.length ?? 0;
    const earnout = f.earnout_latest_due ? `; earnout due ${longDay(f.earnout_latest_due)}` : '';
    return `${x.year}; ${MODE_WORDS.get(x.rollover)}; capital gain ${moneyStr(f.capital_gain)}, disregard ${moneyStr(f.disregarded)}; `
      + `last CGT event ${longDay(f.last_cgt_event)}${earnout}; ${count} replacement ${count === 1 ? 'asset' : 'assets'}`;
  }
  const liab = f.liabilities ? `; liabilities undertaken ${moneyStr(f.liabilities)}` : '';
  return `${x.year}; ${MODE_WORDS.get(x.rollover)}; ${f.transferor}, ${f.case} case on ${longDay(f.event_date)}; ${f.shares} `
    + `${f.shares === 1 ? 'share' : 'shares'}${liab}; ${f.assets.length} ${f.assets.length === 1 ? 'asset' : 'assets'}`;
}

/** @param {Record<string, string>} a @param {(v: string) => string} moneyStr @returns {[string, string][]} */
const disRows = (a, moneyStr) => ('disregarded_capital_gain' in a ? [
  ['Disregarded capital gain', moneyStr(a.disregarded_capital_gain)],
  ['Disregarded capital loss', moneyStr(a.disregarded_capital_loss)],
] : []);

/** The last day of the replacement asset period. From 29 February the 2 years end on 28 February, the
 * narrower reading of subsection 104-190(1A), as on the CGT concessions page; the command ends them on 1 March.
 * @param {Record<string, any>} facts @param {string} to the command's last day */
function periodEnd(facts, to) {
  const last = facts.last_cgt_event;
  if (!last.endsWith('-02-29')) return to;
  const twoYears = `${Number(last.slice(0, 4)) + 2}-02-28`;
  const due = parseDate(facts.earnout_latest_due);
  const earnout = due === null ? '' : formatDay(addMonths(due, 6));
  return earnout > twoYears ? earnout : twoYears;
}

/** @param {string | number} n @param {string} from @param {string} to */
const outsidePeriod = (n, from, to) => `Check the date of replacement asset ${n}: it must be in the replacement asset period, `
  + `${longDay(from)} to ${longDay(to)} (ITAA 1997 s 104-190(1A)).`;

/** The command's refusal of a replacement asset's date with that last day, or null for any other refusal.
 * @param {string} message @param {Record<string, any>} facts */
export function periodRefusal(message, facts) {
  const [, late, from, to] = /^replacement asset (\d+): date must be in the replacement asset period, (\S+) to (\S+) /.exec(message) ?? [];
  return late ? outsidePeriod(late, from, periodEnd(facts, to)) : null;
}

/** A small business result with that last day, refusing a replacement asset dated after it.
 * @param {import('./cgt-rollover.mjs').CgtRolloverResult} r @param {Record<string, any>} facts */
export function endPeriod(r, facts) {
  const p = /** @type {{from: string, to: string}} */ (r.replacement_asset_period);
  const to = periodEnd(facts, p.to);
  const late = (r.replacement_assets ?? []).findIndex(({ date }) => date > to);
  if (late >= 0) throw fieldError(outsidePeriod(late + 1, p.from, to), 'sb-replacement-assets');
  return { ...r, replacement_asset_period: { ...p, to }, ...(r.cgt_event_date ? { cgt_event_date: to } : {}) };
}

/** @param {import('./cgt-rollover.mjs').CgtRolloverResult} r @param {string} inputs @param {(v: string) => string} moneyStr */
function smallBusinessResult(r, inputs, moneyStr) {
  const a = r.amounts;
  const p = /** @type {{from: string, to: string}} */ (r.replacement_asset_period);
  const eventText = r.cgt_event === null ? 'No CGT event J5 or J6 (disregarded gain met)'
    : `CGT event ${r.cgt_event} on ${longDay(/** @type {string} */ (r.cgt_event_date))}`;
  // With nothing listed yet, the whole disregarded gain comes back under s 104-197 unless an asset or expenditure qualifies by the end of the period.
  /** @type {[string, string][]} */
  const endRows = r.replacement_assets ? [
    ['Period-end CGT event', eventText],
    ['Qualifying replacement amount incurred', moneyStr(a.amount_incurred)],
    ['Capital gain at period end', moneyStr(a.capital_gain_at_period_end)],
  ] : [
    ['Period-end CGT event', `CGT event J5 on ${longDay(p.to)} if nothing qualifies by then`],
    ['Capital gain at period end in that case', moneyStr(a.disregarded_capital_gain)],
  ];
  /** @type {[string, string][]} */
  const rows = [
    ['Capital gain after earlier concessions', moneyStr(a.capital_gain)],
    ['Capital gain disregarded (Subdivision 152-E)', moneyStr(a.disregarded_capital_gain)],
    ['Remaining capital gain', moneyStr(a.remaining_capital_gain)],
    ['Replacement asset period (s 104-190(1A))', `${longDay(p.from)} to ${longDay(p.to)}`],
    ...endRows,
  ];
  const tables = r.replacement_assets ? {
    replacement: r.replacement_assets.map((item) => [item.label, longDay(item.date), moneyStr(item.amount_incurred), item.qualifies ? 'Yes' : 'No']),
  } : undefined;
  const warnings = r.replacement_assets ? r.warnings : [...r.warnings, WARN_J5_J6];
  const note = warnings.join(' ').replace('replacement_assets', 'replacement assets').replace(/\.$/, '');
  return { inputs, rows, principal: 1, note, ...(tables ? { tables } : {}) };
}

/** @param {import('./cgt-rollover.mjs').CgtRolloverResult} r @param {string} inputs @param {(v: string) => string} moneyStr */
function companyResult(r, inputs, moneyStr) {
  const a = r.amounts;
  /** @type {[string, string][]} */
  const rows = [
    ['Shares cost base in total', moneyStr(a.shares_cost_base)],
    ['Shares reduced cost base in total', moneyStr(a.shares_reduced_cost_base)],
    ['Cost base per share', moneyStr(a.cost_base_per_share)],
    ['Reduced cost base per share', moneyStr(a.reduced_cost_base_per_share)],
    ['Shares acquired', longDay(/** @type {string} */ (r.shares_acquired))],
    ...disRows(a, moneyStr),
  ];
  const assets = /** @type {NonNullable<import('./cgt-rollover.mjs').CgtRolloverResult['assets']>} */ (r.assets);
  const tables = {
    company: assets.map((item) => (item.precluded
      ? [item.label, 'Precluded', 'Outside s 122-70', 'Outside s 122-70', '-', '-', '-']
      : [item.label, 'Ordinary', moneyStr(/** @type {string} */ (item.cost_base)),
        moneyStr(/** @type {string} */ (item.reduced_cost_base)), longDay(/** @type {string} */ (item.acquired_for_discount)),
        'disregarded_capital_gain' in item ? moneyStr(/** @type {string} */ (item.disregarded_capital_gain)) : '-',
        'disregarded_capital_loss' in item ? moneyStr(/** @type {string} */ (item.disregarded_capital_loss)) : '-'])),
  };
  return { inputs, rows, principal: 2, note: `${r.shares_authority}. ${r.warnings.join(' ')}`.replace(/\.$/, ''), tables };
}

/** Cells of an asset's line that the page calls something else. */
const CELL_WORDS = new Map([['acquired', 'acquisition date'], ['asset_class', 'kind'], ['precluded', 'yes or no for precluded'], ['qualifies', 'yes or no']]);

/** A refusal in the page's words where the command names its own input. @param {unknown} error @param {(name: string) => string} value
 * @param {(n: number) => string} aud */
function rolloverRefusal(error, value, aud) {
  const { code, message } = /** @type {Error & { code?: string }} */ (error);
  const say = (/** @type {string} */ words, /** @type {string} */ field) => Object.assign(new Error(words), { code, field });
  const [, day, period = ''] = /^(event_date|last_cgt_event) must be in (.*)$/.exec(message) ?? [];
  const year = period.replace(/\d{4}-\d\d-\d\d/g, (iso) => longDay(iso));
  if (day === 'last_cgt_event') return say(`Enter a last CGT event in ${year}`, 'sb-last-event');
  if (day) return value('rollover') === 'marriage_breakdown' ? say(`Enter a CGT event date in ${year}`, 'mb-event-date') : say(`Enter a disposal date in ${year}`, 'co-event-date');
  if (message.startsWith('disregarded must') && Number(value('sb-capital-gain')) === 0) return say('Enter the capital gain after earlier concessions and CGT discount, above $0.', 'sb-capital-gain');
  if (message.startsWith('disregarded must')) return say(message.replace('disregarded must be above nil and at most capital_gain', () => 'Enter a gain to disregard above $0 and at most the capital gain'), 'sb-disregarded');
  if (message.startsWith('earnout_latest_due')) return say('Enter a latest earnout due date on or after the last CGT event.', 'sb-earnout-due');
  if (message.startsWith('transferor_acquired must')) return say('Enter a date the transferor acquired the asset on or before the CGT event date.', 'mb-acquired');
  if (message.startsWith('The liabilities the company undertakes')) return say(message.replace(/ ([\d.]+)(?=, (?:exceed|allows))/g, (_, n) => ` ${aud(Number(n))}`), 'co-liabilities');
  if (message.startsWith('facts: assets')) return value('co-assets').trim() ? say('The disposal scope is 1 asset: list only that asset.', 'co-assets') : say('Enter the assets disposed of, one per line.', 'co-assets');
  const outside = periodRefusal(message, { last_cgt_event: value('sb-last-event'), earnout_latest_due: value('sb-earnout-due') });
  if (outside) return say(outside, 'sb-replacement-assets');
  const [, list, n, cell] = /^(replacement asset|asset) (\d+): (\w+) must be (?:a |one )/.exec(message) ?? [];
  if (!list) return error;
  return say(`Check the ${CELL_WORDS.get(cell) ?? cell.replaceAll('_', ' ')} of ${list} ${n}: write each line in the order the label gives, with | between.`, list === 'asset' ? 'co-assets' : 'sb-replacement-assets');
}

/** Rendered calculator result rows and optional tables for the page.
 * @param {(name: string) => string} value @param {(n: number) => string} aud */
export function cgtRolloverResult(value, aud) {
  const input = cgtRolloverFormInput(value);
  let r;
  try {
    r = cgtRollover(input);
  } catch (error) {
    throw rolloverRefusal(error, value, aud);
  }
  const moneyStr = (/** @type {string} */ v) => aud(Number(v) || 0);
  const inputs = cgtRolloverInputsText(input, aud);
  if (r.rollover === 'small_business') return smallBusinessResult(endPeriod(r, input.facts), inputs, moneyStr);
  if (r.rollover === 'wholly_owned_company') return companyResult(r, inputs, moneyStr);
  const a = r.amounts;
  /** @type {[string, string][]} */
  const rows = [
    ['Transferee first element of cost base', moneyStr(a.cost_base)],
    ['Transferee first element of reduced cost base', moneyStr(a.reduced_cost_base)],
    ['Transferee acquisition date', longDay(/** @type {string} */ (r.acquired))],
    ['Acquisition date for CGT discount', longDay(/** @type {string} */ (r.acquired_for_discount))],
    ['Asset character carried', /** @type {string} */ (r.asset_class).replace('_', ' ')],
    ...disRows(a, moneyStr),
  ];
  return { inputs, rows, principal: 0, note: [r.authority, r.warnings.join(' ')].filter(Boolean).join('; ').replace(/\.$/, '') };
}
