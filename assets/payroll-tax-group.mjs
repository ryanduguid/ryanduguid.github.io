// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// The australian-accounting `payroll-tax-group` command, ported to run in the browser: from stated facts,
// the payroll tax group one employer belongs to in one jurisdiction for 2026-27 (related bodies
// corporate, common employees, common control, tracing of interests in corporations and smaller groups
// subsumed, less any excluded person), its designated group employer (DGE) and the group's single
// deduction, worked on the group's wages. Each amount is worked exactly and rounds half up to the cent.
// scripts/payroll-tax-group-engine-differential.json holds the command's own result for each case the
// tests compare.

import { field, flag, money, parseDecimal, readFields, refuse, scope } from './aa-command.mjs';

export const PAYROLL_GROUP_YEARS = ['2026-27'];
/** The day the revenue offices' thresholds and rates were last read. */
export const PAYROLL_GROUP_READ = '2026-11-30';

const PARAMS = /** @type {const} */ ([['jurisdiction', 'raw'], ['employer', 'raw'], ['persons', 'raw'],
  ['employed_all_year', 'raw'], ['year', 'raw'], ['scope_confirmed', 'raw']]);
/** @type {ReadonlyArray<readonly [string, 'raw']>} */
const OPTIONAL = ['related_bodies_corporate', 'common_employees', 'controlling_interests',
  'voting_interests', 'exclusions', 'designated_group_employers', 'excess_deduction_order', 'annual_calculation_allowed']
  .map((key) => /** @type {const} */ ([key, 'raw']));

/** @typedef {[bigint, bigint]} Q an exact value, numerator over a positive denominator */
/** @param {bigint} c @returns {Q} */
const ofCents = (c) => [c, 100n];
/** @param {Q} a @param {Q} b @returns {Q} */
const add = ([a, b], [c, d]) => [a * d + c * b, b * d];
/** @param {Q} a @param {Q} b @returns {Q} */
const sub = ([a, b], [c, d]) => [a * d - c * b, b * d];
/** @param {Q} a @param {Q} b @returns {Q} */
const mul = ([a, b], [c, d]) => [a * c, b * d];
/** Divides by a positive rational. @param {Q} a @param {Q} b @returns {Q} */
const div = ([a, b], [c, d]) => [a * d, b * c];
/** @param {Q} a @param {Q} b */
const cmp = ([a, b], [c, d]) => (a * d > c * b ? 1 : a * d < c * b ? -1 : 0);
/** @param {Q} a @param {Q} b */
const least = (a, b) => (cmp(a, b) <= 0 ? a : b);
/** @param {Q} a @param {Q} b */
const most = (a, b) => (cmp(a, b) >= 0 ? a : b);
/** @param {number} dollars @returns {Q} */
const whole = (dollars) => [BigInt(dollars), 1n];
const NIL = whole(0);

/** A value of at least nil, half up to the cent, as the command renders an amount (every amount here is
 * a sum of wages, a share of one or a difference never below nil). @param {Q} q */
export function centsText([n, d]) {
  const text = ((n * 200n / d + 1n) / 2n).toString().padStart(3, '0');
  return `${text.slice(0, -2)}.${text.slice(-2)}`;
}

/** One Act's name, its grouping provisions (related corporations, common employees, common control,
 * tracing, subsumed groups, exclusion, designation), whether it frees a group with a designated group employer
 * under its threshold (Sch 1 cl 8; ACT s 1.8) and whether the command asks for every member's interstate wages. */
const HARMONISED = ['s 70', 's 71', 's 72', 's 73 and ss 76 to 78', 's 74', 's 79', 's 80'];
/** @type {Record<string, {name: string, sections: string[], nil: boolean, giw: boolean}>} */
export const ACTS = {
  nsw: { name: 'Payroll Tax Act 2007 (NSW)', sections: HARMONISED, nil: true, giw: true },
  vic: { name: 'Payroll Tax Act 2007 (Vic)', sections: HARMONISED, nil: true, giw: false },
  qld: { name: 'Payroll Tax Act 1971 (Qld)', sections: ['s 69', 's 70', 's 71', 's 72 and ss 74E to 74G', 's 73', 's 74', 's 75'], nil: false, giw: false },
  wa: { name: 'Pay-roll Tax Assessment Act 2002 (WA)', sections: ['s 30', 's 31', 'ss 32 to 34', 'ss 35A to 35D', 's 36', 's 38', 's 39'], nil: false, giw: false },
  sa: { name: 'Payroll Tax Act 2009 (SA)', sections: HARMONISED, nil: true, giw: false },
  tas: { name: 'Payroll Tax Act 2008 (Tas)', sections: HARMONISED, nil: true, giw: true },
  act: { name: 'Payroll Tax Act 2011 (ACT)', sections: HARMONISED, nil: true, giw: false },
  nt: { name: 'Payroll Tax Act 2009 (NT)', sections: HARMONISED, nil: true, giw: true },
};
const BASES = ['related bodies corporate', 'common employees', 'common control', 'tracing of interests in corporations',
  'smaller groups subsumed'];
const [CORPORATIONS, EMPLOYEES, CONTROL, TRACING, SUBSUMED] = [0, 1, 2, 3, 4];

/** @param {string} message @returns {never} */
function invalid(message) {
  return refuse('payroll_tax_group.fact_invalid', message);
}

/** @typedef {{id: string, taxable: Q, interstate: Q, exponent: number, interstateStated: boolean, business: boolean | null}} Person */

/** A list the command takes, or nil when not given. @param {unknown} value @param {string} name @returns {unknown[]} */
function items(value, name) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) invalid(`${name} must be a list.`);
  return value;
}

/** An object's keys, refusing one it does not take (the command reads its keys in sorted order).
 * @param {unknown} item @param {string} what @param {string[]} allowed @returns {Record<string, unknown>} */
function keys(item, what, allowed) {
  if (item === null || typeof item !== 'object' || Array.isArray(item)) invalid(`Each of ${what} must be an object.`);
  const record = /** @type {Record<string, unknown>} */ (item);
  const extra = Object.keys(record).sort((a, b) => Number(a > b) - Number(a < b)).find((key) => !allowed.includes(key));
  if (extra !== undefined) refuse('input.field_unknown', `${what} does not take ${extra}; it takes ${allowed.join(', ')}.`);
  return record;
}

/** A wage amount as a string, nil when not given, with its exponent. @param {unknown} value @param {string} what
 * @returns {[Q, number]} */
function amount(value, what) {
  if (value === undefined) return [NIL, 0];
  const dec = typeof value === 'string' ? parseDecimal(value) : null;
  if (!dec) invalid(`${what} must be an amount as a string.`);
  // money refuses a non-finite decimal, so this one has an exponent.
  return [ofCents(money(dec)), /** @type {{exponent: number}} */ (dec).exponent];
}

/** @param {unknown} item @returns {Person} */
function person(item) {
  const p = keys(item, 'persons', ['id', 'taxable_wages', 'interstate_wages', 'carries_on_business']);
  if (typeof p.id !== 'string') invalid('Each person needs an id string.');
  const [taxable, te] = amount(p.taxable_wages, 'taxable_wages');
  const [interstate, ie] = amount(p.interstate_wages, 'interstate_wages');
  const business = p.carries_on_business;
  if (business !== undefined && typeof business !== 'boolean') invalid('carries_on_business must be true or false.');
  return { id: p.id, taxable, interstate, exponent: Math.min(te, ie), interstateStated: 'interstate_wages' in p,
    business: business ?? null };
}

/** Each person's place by id. */
class Index {
  /** @param {Map<string, number>} places */
  constructor(places) { this.places = places; }

  /** @param {unknown} value @returns {number} */
  of(value) {
    const at = typeof value === 'string' ? this.places.get(value) : undefined;
    if (at === undefined) refuse('payroll_tax_group.person_unknown', `${JSON.stringify(value)} is not a person listed in persons.`);
    return at;
  }

  /** A non-empty list of persons, each once, in input order. @param {unknown} value @param {string} what */
  set(value, what) {
    if (!Array.isArray(value)) invalid(`${what} must be a list of person ids.`);
    /** @type {number[]} */
    const set = [];
    for (const id of value) {
      const at = this.of(id);
      if (set.includes(at)) invalid(`${what} names ${JSON.stringify(id)} twice.`);
      set.push(at);
    }
    if (set.length === 0) invalid(`${what} must name at least one person.`);
    return set.sort((a, b) => a - b);
  }

  /** @param {unknown} value @param {string} name @returns {[number, number][]} */
  pairs(value, name) {
    return items(value, name).map((item) => {
      const set = this.set(item, name);
      if (set.length !== 2) invalid(`Each of ${name} must name 2 persons.`);
      return /** @type {[number, number]} */ ([set[0], set[1]]);
    });
  }
}

const FACT_TESTS = ['board_composition', 'directors_obliged', 'discretionary_object', 'sole_owner'];
const PERCENT_TESTS = ['board_members', 'director_votes', 'partnership_capital', 'partnership_profits', 'trust_interests', 'voting_shares'];
const HALF = /** @type {Q} */ ([1n, 2n]);

/** A percentage string as a fraction above nil and at most 1. @param {unknown} value @returns {Q} */
function fraction(value) {
  const dec = typeof value === 'string' ? parseDecimal(value) : null;
  // The command compares a NaN with nil, which its decimal arithmetic refuses.
  if (typeof value === 'string' && /^\s*[+-]?s?nan\d*\s*$/i.test(value)) refuse('decimal.invalid_operation', 'percent is not a number.');
  const fail = () => refuse('payroll_tax_group.percent_invalid', 'percent must be a string above 0 and at most 100.');
  if (!dec?.finite || dec.negative || dec.coefficient === 0n) return fail();
  /** @type {Q} */
  const p = dec.exponent < 0 ? [dec.coefficient, 10n ** BigInt(-dec.exponent)] : [dec.coefficient * 10n ** BigInt(dec.exponent), 1n];
  if (cmp(p, whole(100)) > 0) return fail();
  return div(p, whole(100));
}

/** Whether one controlling-interest fact passes its test (s 72(2)). @param {Record<string, unknown>} item */
function passes(item) {
  const test = typeof item.test === 'string' ? item.test : '';
  if (FACT_TESTS.includes(test)) {
    if ('percent' in item) invalid(`The ${test} test takes no percent.`);
    return true;
  }
  if (PERCENT_TESTS.includes(test)) return cmp(fraction(item.percent), HALF) > 0;
  return refuse('payroll_tax_group.test_invalid', `test must be ${[...FACT_TESTS, ...PERCENT_TESTS].join(', ')}.`);
}

/** @typedef {{persons: Person[], related: [number, number][], employees: [number, number][],
 *   control: [number[], number][], voting: [number[], number, Q][]}} Facts */

/** @param {Person[]} persons @param {Index} index @param {Map<string, import('./aa-command.mjs').Field>} fields
 * @returns {Facts} */
function facts(persons, index, fields) {
  const related = index.pairs(field(fields, 'related_bodies_corporate').value, 'related_bodies_corporate');
  const employees = index.pairs(field(fields, 'common_employees').value, 'common_employees');
  /** @type {[number[], number][]} */
  const control = [];
  for (const raw of items(field(fields, 'controlling_interests').value, 'controlling_interests')) {
    const item = keys(raw, 'controlling_interests', ['holders', 'business', 'test', 'percent']);
    const holders = index.set(item.holders, 'holders');
    const business = index.of(item.business);
    if (passes(item)) control.push([holders, business]);
  }
  for (const [holders] of control) {
    if (holders.length === 1 && persons[holders[0]].business === null) {
      refuse('payroll_tax_group.business_unstated', `${persons[holders[0]].id} holds a controlling interest alone, so whether it carries on a business of its own decides the group: state carries_on_business for it.`);
    }
  }
  /** @type {[number[], number, Q][]} */
  const voting = [];
  for (const raw of items(field(fields, 'voting_interests').value, 'voting_interests')) {
    const item = keys(raw, 'voting_interests', ['holders', 'corporation', 'percent']);
    const holders = index.set(item.holders, 'holders');
    const corporation = index.of(item.corporation);
    if (voting.some(([h, c]) => c === corporation && h.join() === holders.join())) {
      invalid('voting_interests names the same holders and corporation twice; give their whole voting power once.');
    }
    voting.push([holders, corporation, fraction(item.percent)]);
  }
  return { persons, related, employees, control, voting };
}

/** Persons joined into groups, with the provision behind each union. */
class Groups {
  /** @param {number} size */
  constructor(size) {
    this.parent = Array.from({ length: size }, (_, i) => i);
    /** @type {{kind: number, persons: number[]}[]} */
    this.bases = [];
  }

  /** @param {number} at */
  root(at) {
    let p = at;
    while (this.parent[p] !== p) p = this.parent[p];
    return p;
  }

  /** Joins `persons`; true when that joined 2 groups. @param {number} kind @param {number[]} persons */
  join(kind, persons) {
    let changed = false;
    for (let i = 1; i < persons.length; i += 1) {
      const [a, b] = [this.root(persons[i - 1]), this.root(persons[i])];
      if (a !== b) {
        this.parent[a] = b;
        changed = true;
      }
    }
    if (persons.length > 1) this.bases.push({ kind, persons });
    return changed;
  }

  /** Every person in the group `at` is in, in input order. @param {number} at */
  members(at) {
    const root = this.root(at);
    return this.parent.map((_, p) => p).filter((p) => this.root(p) === root);
  }
}

/** A map keyed by a list of persons, kept in the command's order (lists compared element by element). */
const keyOf = (/** @type {number[]} */ list) => list.join(',');
/** @param {string} a @param {string} b */
const listOrder = (a, b) => {
  const [x, y] = [a.split(',').map(Number), b.split(',').map(Number)];
  for (let i = 0; i < Math.min(x.length, y.length); i += 1) if (x[i] !== y[i]) return x[i] - y[i];
  return x.length - y.length;
};

/** The businesses each set of holders controls, passed along chains (s 72(4), (5), (7), (8)) and to a
 * related body corporate (s 72(3)). @param {Facts} f @param {boolean[]} out @returns {Map<string, Set<number>>} */
function controlled(f, out) {
  /** @type {Map<string, Set<number>>} */
  const held = new Map();
  const entry = (/** @type {number[]} */ key) => {
    const k = keyOf(key);
    if (!held.has(k)) held.set(k, new Set());
    return /** @type {Set<number>} */ (held.get(k));
  };
  f.persons.forEach((p, i) => { if (p.business === true && !out[i]) entry([i]).add(i); });
  for (const [holders, business] of f.control) {
    if (!out[business] && holders.every((h) => !out[h])) entry(holders).add(business);
  }
  const size = () => [...held.values()].reduce((sum, set) => sum + set.size, 0);
  for (;;) {
    const before = size();
    const snapshot = new Map([...held].map(([k, set]) => [k, new Set(set)]));
    for (const set of held.values()) {
      for (const b of [...set]) for (const more of snapshot.get(keyOf([b])) ?? []) set.add(more);
    }
    for (const [a, b] of f.related) {
      for (const [from, to] of [[a, b], [b, a]]) {
        const more = snapshot.get(keyOf([from]));
        if (more && !out[to]) {
          const target = entry([to]);
          for (const x of more) if (x !== from && x !== to) target.add(x);
        }
      }
    }
    if (size() === before) return new Map([...held].sort(([x], [y]) => listOrder(x, y)));
  }
}

/** The value of each chain of direct interests from `from` to each corporation linked to it (s 77).
 * @param {Facts} f @param {number} from @param {boolean[]} out @param {number[]} path @returns {Map<number, Q>} */
function linked(f, from, out, path) {
  /** @type {Map<number, Q>} */
  const reach = new Map();
  const plus = (/** @type {number} */ at, /** @type {Q} */ value) => reach.set(at, add(reach.get(at) ?? NIL, value));
  for (const [holders, next, value] of f.voting) {
    if (holders.length !== 1 || holders[0] !== from || out[next]) continue;
    if (path.includes(next)) {
      refuse('payroll_tax_group.interest_cycle', 'The voting interests hold one another in a cycle, so no chain of corporations ends (s 77(2)).');
    }
    path.push(next);
    const beyond = linked(f, next, out, path);
    path.pop();
    plus(next, value);
    for (const [c, v] of beyond) plus(c, mul(value, v));
  }
  return reach;
}

/** Each holder's aggregate interest in each corporation, direct and indirect (ss 76 to 78), where it is
 * more than 50%. @param {Facts} f @param {boolean[]} out @returns {[number[], number][]} */
function traced(f, out) {
  /** @type {Map<string, [number[], number, Q]>} */
  const totals = new Map();
  const entry = (/** @type {number[]} */ holders, /** @type {number} */ c, /** @type {Q} */ v) => {
    const k = `${keyOf(holders)};${c}`;
    totals.set(k, [holders, c, add(totals.get(k)?.[2] ?? NIL, v)]);
  };
  for (const [holders, first, value] of f.voting) {
    if (out[first] || holders.some((h) => out[h])) continue;
    entry(holders, first, value);
    for (const [c, v] of linked(f, first, out, [first])) entry(holders, c, mul(value, v));
  }
  return [...totals.values()]
    .sort(([h1, c1], [h2, c2]) => listOrder(keyOf(h1), keyOf(h2)) || c1 - c2)
    .filter(([, , value]) => cmp(value, HALF) > 0)
    .map(([holders, c]) => [holders, c]);
}

/** The groups `f` forms without the persons in `out` (ss 70 to 74). @param {Facts} f @param {boolean[]} out */
function form(f, out) {
  const g = new Groups(f.persons.length);
  for (const [a, b] of f.related) if (!out[a] && !out[b]) g.join(CORPORATIONS, [a, b]);
  for (const [a, b] of f.employees) if (!out[a] && !out[b]) g.join(EMPLOYEES, [a, b]);
  const held = controlled(f, out);
  for (const set of held.values()) if (set.size > 1) g.join(CONTROL, [...set].sort((a, b) => a - b));
  for (const [holders, c] of traced(f, out)) g.join(TRACING, [...new Set([...holders, c])].sort((a, b) => a - b));
  // Members of a group that together control a business bring in the persons who carry it on (s 74(2)).
  for (let grew = true; grew;) {
    grew = false;
    for (const [k, set] of held) {
      const holders = k.split(',').map(Number);
      if (holders.length < 2) continue;
      const root = g.root(holders[0]);
      if (holders.every((h) => g.root(h) === root) && [...set].some((b) => g.root(b) !== root)) {
        g.join(SUBSUMED, [holders[0], ...[...set].sort((a, b) => a - b)]);
        grew = true;
      }
    }
  }
  return g;
}

/** The persons a list of ids names, nil when not given or empty. @param {Index} index @param {unknown} value @param {string} what */
const named = (index, value, what) => (value === undefined || (Array.isArray(value) && value.length === 0) ? [] : index.set(value, what));

/** The jurisdiction's deduction base on the group's Australian wages, and its rates as the command shows them.
 * @param {string} place @param {Q} gaw @param {number} exponent the least exponent of the members' wage strings
 * @returns {[Q, Record<string, string>]} */
export function deductionBase(place, gaw, exponent) {
  const over = (/** @type {number} */ t) => most(NIL, sub(gaw, whole(t)));
  const above = (/** @type {number} */ t) => cmp(gaw, whole(t)) > 0;
  switch (place) {
    case 'nsw': return [whole(1200000), { threshold: '1200000', rate: '0.0545' }];
    case 'vic': return [least(whole(1000000), most(NIL, sub(whole(1000000), div(over(3000000), whole(2))))),
      { threshold: '1000000', phase_out_from: '3000000', phase_out_rate: '0.5', rate: '0.0485', surcharge_threshold: '10000000',
        second_surcharge_threshold: '100000000', surcharge_rate: '0.005' }];
    case 'qld': return [most(NIL, sub(whole(1300000), div(over(1300000), whole(7)))),
      { threshold: '1300000', rate: above(6500000) ? '0.0495' : '0.0475', levy_threshold: '10000000', levy_rate: '0.0025',
        additional_levy_threshold: '100000000', additional_levy_rate: '0.005' }];
    case 'wa': return [most(NIL, sub(whole(1000000), div(mul(over(1000000), whole(1000000)), whole(6500000)))),
      { threshold: '1000000', upper_threshold: '7500000', rate: '0.055' }];
    case 'sa': return [whole(600000), { threshold: '1500000', maximum_deduction: '600000', full_rate: '0.0495',
      rate: !above(1500000) ? '0' : above(1700000) ? '0.0495' : saPhased(sub(gaw, whole(1500000)), exponent) }];
    case 'tas': return [whole(1250000), { threshold: '1250000', top_bracket: '2000000', lower_rate: '0.04', higher_rate: '0.061' }];
    case 'act': {
      const band = [[20000000, '0.0675'], [50000000, '0.0685'], [100000000, '0.0735'], [150000000, '0.0785']]
        .find(([to]) => !above(/** @type {number} */ (to)));
      return [whole(1750000), { threshold: '1750000', rate: /** @type {string} */ (band?.[1] ?? '0.0875') }];
    }
    default: return [most(NIL, sub(whole(2500000), div(over(2500000), whole(2)))),
      { threshold: '2500000', rate: cmp(gaw, whole(100000000)) < 0 ? '0.055' : '0.065' }];
  }
}

/** South Australia's phased rate, (wages over $1,500,000) / 200000 x 0.0495, as the command's decimal
 * arithmetic writes it (Python's Decimal string, trailing zeros then trimmed).
 * @param {Q} over @param {number} exponent the exponent of the wages over the threshold */
export function saPhased(over, exponent) {
  // An exact quotient takes the ideal exponent (the dividend's) unless its value needs more places.
  const [n, d] = div(over, whole(200000));
  let [coefficient, exp] = [n, 0];
  while (coefficient % d !== 0n) [coefficient, exp] = [coefficient * 10n, exp - 1];
  coefficient /= d;
  while (exp > exponent) [coefficient, exp] = [coefficient * 10n, exp - 1];
  const text = decimalString(coefficient * 495n, exp - 4);
  let end = text.length;
  while (text[end - 1] === '0') end -= 1;
  return text.slice(0, end);
}

/** Python's str() of a Decimal below 1 with this coefficient (at least 2 digits) and exponent.
 * @param {bigint} coefficient @param {number} exponent */
function decimalString(coefficient, exponent) {
  const digits = coefficient.toString();
  const adjusted = exponent + digits.length - 1;
  if (adjusted < -6) return `${digits[0]}.${digits.slice(1)}E${adjusted}`;
  return `0.${'0'.repeat(-digits.length - exponent)}${digits}`;
}

const PLACES = ['nsw', 'vic', 'qld', 'wa', 'sa', 'tas', 'act', 'nt'];

/** The persons the commissioner excluded, refusing a related body corporate of another member (Queensland: of a
 * member not also excluded).
 * @param {Map<string, import('./aa-command.mjs').Field>} fields @param {Index} index @param {Facts} f
 * @param {string} place @param {Person[]} persons */
function exclusions(fields, index, f, place, persons) {
  const act = ACTS[place];
  const excluded = named(index, field(fields, 'exclusions').value, 'exclusions');
  for (const x of excluded) {
    const barred = f.related.some(([a, b]) => (a === x || b === x) && (place !== 'qld' || !excluded.includes(a === x ? b : a)));
    if (barred) refuse('payroll_tax_group.exclusion_barred', `${persons[x].id} cannot be excluded: it is a related body corporate of another member, and ${act.name} ${act.sections[5]} bars that.`);
  }
  return excluded;
}

/** The persons, refusing an id listed twice, and their index.
 * @param {Map<string, import('./aa-command.mjs').Field>} fields */
function readPersons(fields) {
  /** @type {Person[]} */
  const persons = [];
  const places = new Map();
  for (const item of items(field(fields, 'persons').value, 'persons')) {
    const p = person(item);
    if (places.has(p.id)) refuse('payroll_tax_group.person_duplicate', `${p.id} is listed twice in persons.`);
    places.set(p.id, persons.length);
    persons.push(p);
  }
  return { persons, index: new Index(places) };
}

/** The group's designated group employer, or null; 2 or a non-member refuse.
 * @param {Map<string, import('./aa-command.mjs').Field>} fields @param {Index} index @param {Groups} groups
 * @param {number[]} members @param {Person[]} persons */
function designated(fields, index, groups, members, persons) {
  const root = groups.root(members[0]);
  /** @type {number | null} */
  let dge = null;
  for (const p of named(index, field(fields, 'designated_group_employers').value, 'designated_group_employers')) {
    if (!members.includes(p)) {
      if (groups.root(p) === root || groups.members(p).length < 2) refuse('payroll_tax_group.dge_not_member', `${persons[p].id} is not a member of a group, so it cannot be its designated group employer.`);
      continue;
    }
    if (dge !== null) refuse('payroll_tax_group.dge_conflict', 'A group has only one designated group employer; 2 are stated for this group.');
    dge = p;
  }
  return dge;
}

/** Queensland's order for the members sharing the excess deduction (s 46).
 * @param {Map<string, import('./aa-command.mjs').Field>} fields @param {Index} index @param {string} place
 * @param {number | null} dge @param {number[]} members @param {Person[]} persons @returns {number[]} */
function excessOrder(fields, index, place, dge, members, persons) {
  const orderArg = field(fields, 'excess_deduction_order').value;
  if (orderArg === undefined) return [];
  const order = Array.isArray(orderArg) ? orderArg.map((id) => index.of(id)) : [-1];
  const fits = place === 'qld' && dge !== null
    && order.every((p) => members.includes(p) && p !== dge && persons[p].taxable[0] !== 0n)
    && order.every((p, i) => !order.slice(0, i).includes(p));
  if (!fits) refuse('payroll_tax_group.excess_order_invalid', 'excess_deduction_order applies in Queensland only, with a designated group employer, and must name other members of its group with Queensland taxable wages, each once (Payroll Tax Act 1971 (Qld) s 46).');
  return order;
}

/** The group's amounts as the command's steps, the rates shown and whether a member is liable.
 * @param {string} place @param {{nil: boolean}} act @param {number[]} members @param {Person[]} persons
 * @param {boolean} claims */
function groupSteps(place, act, members, persons, claims) {
  const gtw = members.reduce((sum, p) => add(sum, persons[p].taxable), NIL);
  const giw = members.reduce((sum, p) => add(sum, persons[p].interstate), NIL);
  const gaw = add(gtw, giw);
  /** @type {[string, Q][]} */
  const steps = [['taxable_wages', gtw], ['interstate_wages', giw], ['australian_wages', gaw]];
  const floored = claims && act.nil;
  let liable = true;
  /** @type {Record<string, string>} */
  let rates = {};
  if (gaw[0] === 0n) {
    steps.push(['group_deduction', NIL]);
    liable = !floored;
  } else {
    const exponent = Math.min(0, ...members.map((p) => persons[p].exponent));
    const [base, shown] = deductionBase(place, gaw, exponent);
    rates = shown;
    steps.push(['australian_deduction', base]);
    if (floored && cmp(gaw, whole(Number(shown.threshold))) <= 0) {
      steps.push(['group_deduction', NIL]);
      liable = false;
    } else {
      const shared = div(mul(least(base, gaw), gtw), gaw);
      steps.push(['deduction', shared], ['group_deduction', claims ? shared : NIL]);
    }
  }
  return { steps, rates, liable, gtw, gaw };
}

/** The designated group employer's own steps (Queensland's excess, Tasmania's top bracket) and the excess shares.
 * @param {string} place @param {number | null} dge @param {Person[]} persons @param {[string, Q][]} steps
 * @param {number[]} order @param {boolean} liable @param {Q} gtw @param {Q} gaw */
function dgeSteps(place, dge, persons, steps, order, liable, gtw, gaw) {
  /** @type {{person: string, share: string}[]} */
  const shares = [];
  if (dge === null || place === 'wa') return shares;
  const deduction = steps[steps.length - 1][1];
  const own = persons[dge].taxable;
  if (place !== 'qld') {
    if (cmp(own, deduction) < 0) belowDeduction();
  } else {
    const claimed = least(deduction, own);
    const excess = sub(deduction, claimed);
    if (excess[0] !== 0n && order.length === 0) {
      refuse('payroll_tax_group.excess_unnominated', 'The group deduction exceeds the designated group employer\'s wages, and no excess_deduction_order is stated: the DGE nominates the members who share it (Payroll Tax Act 1971 (Qld) s 46), or the commissioner determines them (s 47).');
    }
    let left = excess;
    for (const p of order) {
      const share = least(left, persons[p].taxable);
      left = sub(left, share);
      shares.push({ person: persons[p].id, share: centsText(share) });
    }
    steps.push(['dge_deduction', claimed], ['excess_deduction', excess], ['excess_unshared', left]);
  }
  if (place === 'tas' && liable && cmp(gaw, whole(2000000)) > 0) {
    const top = div(mul(gtw, whole(2000000)), gaw);
    if (cmp(own, top) < 0) belowDeduction();
    steps.push(['top_bracket_deduction', top]);
  }
  return shares;
}

/**
 * The command's result for a call, or a thrown refusal with its code.
 * @param {Record<string, unknown> | null} call
 */
export function payrollTaxGroup(call) {
  const fields = readFields(call, 'payroll-tax-group', PARAMS, OPTIONAL);
  const period = scope(fields, PAYROLL_GROUP_YEARS);
  const place = /** @type {string} */ (field(fields, 'jurisdiction').value);
  if (!PLACES.includes(place)) refuse('payroll_tax_group.jurisdiction_invalid', 'jurisdiction must be nsw, vic, qld, wa, sa, tas, act or nt.');
  const act = ACTS[place];
  if (!flag(field(fields, 'employed_all_year').value, 'employed_all_year')) {
    refuse('payroll_tax_group.part_year', `A group whose members paid wages for only part of the year is not worked: each Act scales the group's threshold by the days on which a member paid wages (C / FY)${act.giw ? `, and C is not an input (${act.name} Sch 1 cl 7)` : ''}.`);
  }
  const allowedArg = field(fields, 'annual_calculation_allowed').value;
  if (allowedArg !== undefined && place !== 'nt') invalid('annual_calculation_allowed is taken in the Northern Territory only (Payroll Tax Act 2009 (NT) Sch 1 cl 9(1)(c)).');
  const allowed = allowedArg === undefined ? null : flag(allowedArg, 'annual_calculation_allowed');
  const { persons, index } = readPersons(fields);
  const f = facts(persons, index, fields);
  const employer = index.of(field(fields, 'employer').value);
  const excluded = exclusions(fields, index, f, place, persons);
  const out = persons.map((_, i) => excluded.includes(i));
  const groups = form(f, out);
  const members = groups.members(employer);
  if (out[employer] || members.length < 2) refuse('payroll_tax_group.not_grouped', `${persons[employer].id} is not a member of a group on these facts: use payroll-tax.`);
  if (act.giw) {
    const unstated = members.find((p) => !persons[p].interstateStated);
    if (unstated !== undefined) invalid(`${persons[unstated].id}'s interstate_wages is not stated: ${act.name} Sch 1 cl 7 counts the group's actual interstate wages (GIW), so state "0.00" where a member paid none.`);
  }
  const dge = designated(fields, index, groups, members, persons);
  const order = excessOrder(fields, index, place, dge, members, persons);
  if (dge === null && place === 'sa') refuse('payroll_tax_group.no_dge_unsettled', 'A South Australian group with no designated group employer is not worked: Sch 1 of the Payroll Tax Act 2009 (SA) has no Part for one.');

  const claims = dge !== null || place === 'wa';
  const { steps, rates, liable, gtw, gaw } = groupSteps(place, act, members, persons, claims);
  if (place === 'nt' && dge !== null && liable && allowed !== true) {
    refuse('payroll_tax_group.nt_annual_unallowed', 'Payroll Tax Act 2009 (NT) Sch 1 cl 9 applies to a group with a designated group employer above the group threshold amount only if the Commissioner, by writing, allows the group to calculate payroll tax under it (cl 9(1)(c)); otherwise Sch 2 cl 14 applies, which this worksheet does not work.');
  }
  const shares = dgeSteps(place, dge, persons, steps, order, liable, gtw, gaw);
  const ids = (/** @type {number[]} */ list) => list.map((p) => persons[p].id);
  /** @type {Record<string, unknown>} */
  const result = {
    period,
    amounts: Object.fromEntries(steps.map(([id, value]) => [id, centsText(value)])),
    rates,
    group: ids(members),
    excluded: ids(excluded),
    designated_group_employer: dge === null ? null : persons[dge].id,
    bases: groups.bases.filter((b) => b.persons.some((p) => members.includes(p)))
      .map((b) => ({ basis: BASES[b.kind], persons: ids(b.persons), provision: `${act.name} ${act.sections[b.kind]}` })),
  };
  if (place === 'qld') result.excess_shares = shares;
  if (act.nil) result.members_liable = liable;
  return result;
}

/** The group and its amounts, flat, as the page's boundary cases state them. @param {Record<string, unknown>} call */
export function payrollGroupAmounts(call) {
  const r = /** @type {any} */ (payrollTaxGroup(call));
  return { group: r.group.join(', '), ...r.amounts };
}

/** @returns {never} */
function belowDeduction() {
  return refuse('payroll_tax_group.dge_wages_below_deduction', 'The designated group employer\'s taxable wages are less than the deduction it takes: the Act\'s formula would go below nil, and the Act does not say where the rest goes.');
}

const PERSONS_ON_PAGE = ['A', 'B', 'C', 'D'];
const LINKS_ON_PAGE = 4;
export const PLACE_NAMES = new Map([['nsw', 'New South Wales'], ['vic', 'Victoria'], ['qld', 'Queensland'], ['wa', 'Western Australia'],
  ['sa', 'South Australia'], ['tas', 'Tasmania'], ['act', 'the Australian Capital Territory'], ['nt', 'the Northern Territory']]);

/** The command's input from the page's form. @param {(name: string) => string} value */
export function payrollGroupFormInput(value) {
  const persons = PERSONS_ON_PAGE.map((id) => {
    const low = id.toLowerCase();
    /** @type {Record<string, unknown>} */
    const p = { id };
    if (value(`taxable-${low}`).trim() !== '') p.taxable_wages = value(`taxable-${low}`);
    if (value(`interstate-${low}`).trim() !== '') p.interstate_wages = value(`interstate-${low}`);
    if (value(`business-${low}`) !== '') p.carries_on_business = value(`business-${low}`) === 'yes';
    return p;
  });
  /** @type {Record<string, unknown[]>} */
  const links = { related_bodies_corporate: [], common_employees: [], controlling_interests: [], voting_interests: [] };
  for (let n = 1; n <= LINKS_ON_PAGE; n += 1) {
    const [kind, from, to] = [value(`link-${n}`), value(`from-${n}`), value(`to-${n}`)];
    if (kind === 'related') links.related_bodies_corporate.push([from, to]);
    if (kind === 'employees') links.common_employees.push([from, to]);
    if (kind === 'voting') links.voting_interests.push({ holders: [from], corporation: to, percent: value(`percent-${n}`) });
    if (kind === 'control') {
      const test = value(`test-${n}`);
      links.controlling_interests.push({ holders: [from], business: to, test,
        ...(FACT_TESTS.includes(test) ? {} : { percent: value(`percent-${n}`) }) });
    }
  }
  const place = value('jurisdiction');
  /** @type {Record<string, unknown>} */
  const call = { jurisdiction: place, employer: value('employer'), persons, employed_all_year: true, year: '2026-27', scope_confirmed: true };
  for (const [key, list] of Object.entries(links)) if (list.length) call[key] = list;
  if (value('dge') !== '') call.designated_group_employers = [value('dge')];
  if (value('excluded') !== '') call.exclusions = [value('excluded')];
  if (place === 'qld' && value('order') !== '') call.excess_deduction_order = [value('order')];
  if (place === 'nt') call.annual_calculation_allowed = value('allowed') === 'yes';
  return call;
}

/** How the page writes the command's input. @param {Record<string, any>} x @param {(value: number) => string} aud */
export function payrollGroupInputsText(x, aud) {
  const wages = x.persons.filter((/** @type {any} */ p) => p.taxable_wages !== undefined || p.interstate_wages !== undefined)
    .map((/** @type {any} */ p) => `${p.id} ${aud(Number(p.taxable_wages ?? 0))}${p.interstate_wages && Number(p.interstate_wages) > 0
      ? ` (and ${aud(Number(p.interstate_wages))} interstate)` : ''}`);
  const links = [...(x.related_bodies_corporate ?? []).map((/** @type {string[]} */ [a, b]) => `${a} and ${b} related bodies corporate`),
    ...(x.common_employees ?? []).map((/** @type {string[]} */ [a, b]) => `${a} and ${b} share employees`),
    ...(x.controlling_interests ?? []).map((/** @type {any} */ c) => `${c.holders.join(' and ')} controls ${c.business} (${c.test.replaceAll('_', ' ')}${c.percent ? ` ${c.percent}%` : ''})`),
    ...(x.voting_interests ?? []).map((/** @type {any} */ v) => `${v.holders.join(' and ')} holds ${v.percent}% of the votes in ${v.corporation}`)];
  return `${PLACE_NAMES.get(x.jurisdiction)}, 2026-27, wages all year; employer ${x.employer}; taxable wages ${wages.join(', ')}`
    + `; ${links.join('; ')}; designated group employer ${x.designated_group_employers?.[0] ?? 'none'}`
    + `${x.exclusions ? `; ${x.exclusions[0]} excluded` : ''}${x.excess_deduction_order ? `; excess to ${x.excess_deduction_order[0]}` : ''}`
    + `${x.jurisdiction === 'nt' ? `; annual calculation ${x.annual_calculation_allowed ? '' : 'not '}allowed in writing` : ''}`;
}

/** What the page calls each amount. */
const ROWS = new Map([['taxable_wages', 'Group taxable wages in the jurisdiction (GTW)'], ['interstate_wages', 'Group interstate wages (GIW)'],
  ['australian_wages', 'Group Australian wages (GTW + GIW)'], ['australian_deduction', 'Deduction on the group’s Australian wages'],
  ['deduction', 'That deduction shared by GTW over the Australian wages'], ['group_deduction', 'The group’s single deduction'],
  ['dge_deduction', 'Taken by the designated group employer, up to its wages (s 45)'], ['excess_deduction', 'Excess deduction (s 45)'],
  ['excess_unshared', 'Excess no member takes (s 48(2))'], ['top_bracket_deduction', 'Top bracket share the designated group employer also deducts (Sch 1 cl 9B(2))']]);

/** The page's result. @param {(name: string) => string} value @param {(value: number) => string} aud */
export function payrollGroupResult(value, aud) {
  const input = payrollGroupFormInput(value);
  const r = /** @type {any} */ (payrollTaxGroup(input));
  /** @type {[string, string][]} */
  const rows = Object.entries(r.amounts).map(([id, amount]) => [/** @type {string} */ (ROWS.get(id)), aud(Number(amount))]);
  for (const { person, share } of r.excess_shares ?? []) rows.push([`Excess taken by ${person} (s 48(2))`, aud(Number(share))]);
  const principal = rows.findIndex(([label]) => label === ROWS.get('group_deduction'));
  const bases = r.bases.map((/** @type {any} */ b) => `${b.persons.join(', ')} by ${b.basis} (${b.provision})`).join('; ');
  const claim = r.designated_group_employer === null ? (input.jurisdiction === 'wa' ? 'the group deducts it (s 17(3A))' : 'no designated group employer, so no member deducts')
    : `${r.designated_group_employer} is the designated group employer and alone deducts it`;
  const liable = r.members_liable === false ? '; no member is liable for the year' : '';
  return { inputs: payrollGroupInputsText(input, aud), rows, principal,
    note: `The group is ${r.group.join(', ')}: ${bases}. ${claim}${liable}` };
}
