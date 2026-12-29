// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// The DOM halves of assets/field-errors.mjs and assets/rate-tables.mjs, run against a small stand-in
// document: field errors are shown, linked and cleared, and rate tables mark today's row and copy
// for Excel. The hub pages' links, topics and calculator search run whole from assets/hub-routes.mjs.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { GLOBAL_INCOME_YEARS } from '../assets/calculator-state.mjs';
import { copyButton, resultText } from '../assets/copy-result.mjs';
import { clearFieldError, ensureControlId, reportFirstInvalid, showFieldError, watchPastedNumbers } from '../assets/field-errors.mjs';
import { toTabSeparated } from '../assets/rate-tables.mjs';
import { directoryResults, directoryRows, ranked, words } from '../assets/directory-search.mjs';

/** A stand-in element: attributes, children and the few methods the scripts call. */
class Element {
  constructor(tag, document) {
    Object.assign(this, { tag, document, attributes: new Map(), children: [], parent: null, id: '', className: '',
      textContent: '', listeners: new Map(), offsetHeight: 44, offsetTop: NaN });
  }
  replaceChildren() { this.children = []; }
  scrollIntoView() {}
  get tagName() { return this.tag.toUpperCase(); }
  get parentElement() { return this.parent; }
  get previousElementSibling() { return this.parent.children[this.parent.children.indexOf(this) - 1] ?? null; }
  get nextElementSibling() { return this.parent.children[this.parent.children.indexOf(this) + 1] ?? null; }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  removeAttribute(name) { this.attributes.delete(name); }
  append(...nodes) {
    for (const node of nodes) {
      if (typeof node === 'string') this.textContent += node;
      else { node.parent?.children.splice(node.parent.children.indexOf(node), 1); node.parent = this; this.children.push(node); }
    }
  }
  prepend(...nodes) {
    for (const node of [...nodes].reverse()) {
      node.parent = this;
      this.children.unshift(node);
    }
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  querySelectorAll(selector) {
    return selector.startsWith(':scope > ') ? this.children.filter((node) => node.matches(selector.slice(9))) : this.all.filter((node) => node.matches(selector));
  }
  before(...nodes) {
    for (const node of nodes) {
      node.parent?.children.splice(node.parent.children.indexOf(node), 1);
      this.parent.children.splice(this.parent.children.indexOf(this), 0, node);
      node.parent = this.parent;
    }
  }
  after(node) { this.insertAdjacentElement('afterend', node); }
  insertAdjacentElement(where, node) {
    assert.equal(where, 'afterend');
    this.parent.children.splice(this.parent.children.indexOf(this) + 1, 0, node);
    node.parent = this.parent;
  }
  remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; }
  closest(selector) {
    for (let node = this.parent; node; node = node.parent) if (node.matches(selector)) return node;
    return null;
  }
  matches(selector) {
    return selector.split(', ').some((one) => {
      const outer = one.split(' ');
      const own = outer.pop();
      if (![this.tag, `#${this.id}`, `${this.tag}[href]`, ...this.className.split(' ').map((name) => `.${name}`)].includes(own)) return false;
      if (outer.at(-1) === '>') return this.parent.matches(outer.slice(0, -1).join(' '));
      return !outer.length || Boolean(this.closest(outer.join(' ')));
    });
  }
  addEventListener(type, listener) { this.listeners.set(type, listener); }
  get all() { return this.children.flatMap((child) => [child, ...child.all]); }
}

class Document extends Element {
  constructor() { super('#document', null); }
  createElement(tag) { return new Element(tag, this); }
  createComment() { return new Element('#comment', this); }
  getElementById(id) { return this.all.find((node) => node.id === id) ?? null; }
}

/** A required number field inside a label, as the calculator forms write it. */
const numberField = (document, validity = { valid: false, valueMissing: true }) => {
  const label = document.createElement('label');
  document.append(label);
  const control = Object.assign(document.createElement('input'), { type: 'number', value: '', min: '', max: '', step: '1',
    willValidate: true, validity, validationMessage: '', focused: false, focus() { this.focused = true; } });
  label.append(control);
  return { label, control };
};

test('a shown field error follows the field’s label, is announced and is linked from the field', () => {
  globalThis.document = new Document();
  const { label, control } = numberField(document);
  control.setAttribute('aria-describedby', 'hint');
  showFieldError(control);
  const id = `${control.id}-error`;
  assert.match(control.id, /^calculator-field-\d+$/);
  const message = document.getElementById(id);
  assert.equal(message.textContent, 'Enter an amount.');
  assert.equal(message.getAttribute('role'), 'alert');
  assert.equal(message.className, 'field-error');
  assert.equal(document.children.indexOf(message), document.children.indexOf(label) + 1);
  assert.equal(control.getAttribute('aria-invalid'), 'true');
  assert.equal(control.getAttribute('aria-describedby'), `hint ${id}`);
  showFieldError(control);
  assert.equal(document.all.filter((node) => node.id === id).length, 1, 'showing again replaces the message');
  clearFieldError(control);
  assert.equal(document.getElementById(id), null);
  assert.equal(control.getAttribute('aria-invalid'), null);
  assert.equal(control.getAttribute('aria-describedby'), 'hint');
  delete globalThis.document;
});

test('a pasted figure is read as written, and one a number field cannot hold is refused beside it', () => {
  globalThis.document = new Document();
  const { label, control } = numberField(document);
  label.textContent = 'Rate (%)';
  let numeric = true;
  const events = [];
  Object.assign(control, { labels: [label], matches: () => numeric, dispatchEvent: ({ type }) => events.push(type) });
  const form = document.createElement('form');
  watchPastedNumbers(form);
  // The field's value after a paste, or 'browser' where the browser is left to paste the text.
  const paste = (text) => {
    let prevented = false;
    const clipboardData = text === undefined ? null : { getData: () => text };
    form.listeners.get('paste')({ target: control, clipboardData, preventDefault() { prevented = true; } });
    return prevented ? control.value : 'browser';
  };
  const refusal = () => document.getElementById(`${control.id}-error`)?.textContent;
  for (const text of [undefined, ' ', '12', '-.5', '+12.50']) assert.equal(paste(text), 'browser', String(text));
  assert.equal(paste('1.2.3'), '');
  assert.equal(refusal(), 'Not pasted. Enter a number using digits only.');
  assert.deepEqual(events, []);
  assert.equal(paste(' (1,250.50)\n'), '-1250.50');
  assert.equal(paste('7.5%'), '7.5');
  assert.deepEqual(events, ['input', 'input']);
  assert.equal(paste('5 years'), '7.5');
  assert.equal(refusal(), 'Not pasted, so this is still 7.5. Enter a number using digits only.');
  // A text field may take a fraction or another unit, so its form decides.
  control.type = 'text';
  for (const text of ['7.5%', '6 2/3']) assert.equal(paste(text), 'browser', text);
  assert.equal(paste('$85,000'), '85000');
  numeric = false;
  assert.equal(paste('$85,000'), 'browser');
  // An amount field with its own pattern has no keypad to be known by.
  control.matches = (selector) => selector.includes('input[data-decimal]');
  assert.equal(paste('AUD 20,000'), '20000');
  delete globalThis.document;
});

test('an error goes after every field on its row, so it moves none of them', () => {
  globalThis.document = new Document();
  const [first, hidden, second, below] = Array.from({ length: 4 }, () => numberField(document));
  for (const { label } of [first, second]) label.offsetTop = 100;
  Object.assign(hidden.label, { offsetHeight: 0, offsetTop: 0 });
  below.label.offsetTop = 200;
  showFieldError(first.control);
  showFieldError(second.control);
  showFieldError(below.control);
  assert.deepEqual(document.children.map((node) => node.id || [first, hidden, second, below].findIndex(({ label }) => label === node)),
    [0, 1, 2, `${first.control.id}-error`, `${second.control.id}-error`, 3, `${below.control.id}-error`]);
  delete globalThis.document;
});

test('clearing the only error removes the describedby link entirely and keeps an existing id', () => {
  globalThis.document = new Document();
  const control = Object.assign(document.createElement('input'), { id: 'income', type: 'number', validity: { valueMissing: true } });
  document.append(control);
  assert.equal(ensureControlId(control), 'income');
  showFieldError(control);
  assert.equal(document.children[1].id, 'income-error', 'a field outside a label gets its message straight after it');
  clearFieldError(control);
  assert.equal(control.getAttribute('aria-describedby'), null);
  delete globalThis.document;
});

test('all invalid controls get errors, only the first is announced and focused and its drawer opens', () => {
  globalThis.document = new Document();
  const valid = numberField(document, { valid: true }).control;
  const empty = numberField(document).control;
  const later = numberField(document).control;
  const date = Object.assign(document.createElement('input'), { type: 'date', value: '2017-01-01', min: '2018-07-01', max: '',
    willValidate: true, validity: { valid: true }, focus() { this.focused = true; } });
  document.append(date);
  const drawer = { contains: node => node === empty, open: false };
  const form = { elements: [valid, empty, later], querySelectorAll: selector => selector === 'details' ? [drawer] : [] };
  assert.equal(reportFirstInvalid(form), false);
  assert.equal(drawer.open, true);
  assert.equal(empty.focused, true);
  assert.equal(later.focused, false);
  assert.equal(later.getAttribute('aria-invalid'), 'true');
  assert.equal(document.getElementById(`${empty.id}-error`).getAttribute('role'), 'alert');
  assert.equal(document.getElementById(`${later.id}-error`).getAttribute('role'), null);
  const group = [numberField(document).control, numberField(document).control];
  for (const control of group) Object.assign(control, { type: 'radio', name: 'frequency' });
  assert.equal(reportFirstInvalid({ ...form, elements: group }), false);
  assert.equal(group[0].getAttribute('aria-invalid'), 'true');
  assert.equal(group[1].getAttribute('aria-invalid'), null);
  assert.equal(group[0].focused, true);
  assert.equal(reportFirstInvalid({ ...form, elements: [valid, date] }), false, 'a date before its min is invalid even if the browser passes it');
  assert.equal(document.getElementById(`${date.id}-error`).textContent, 'Enter 1 July 2018 or later.');
  // A refusal marked this field, and another field has since settled it.
  valid.setAttribute('aria-invalid', 'true');
  const settled = { elements: [valid, { willValidate: false, validity: { valid: false } }], querySelectorAll: () => [valid] };
  assert.equal(reportFirstInvalid(settled), true);
  assert.equal(valid.getAttribute('aria-invalid'), null);
  delete globalThis.document;
});

test('a refused field brings its label into view, a choice its question, and a field with neither itself', () => {
  globalThis.document = new Document();
  const { label, control } = numberField(document);
  control.labels = [label];
  const fieldset = document.createElement('fieldset');
  const [radio, loose, bare] = [0, 1, 2].map(() => numberField(document).control);
  for (const choice of [radio, loose]) Object.assign(choice, { type: 'radio', name: 'frequency', labels: [choice.parent] });
  document.append(fieldset);
  fieldset.append(radio.parent);
  for (const [field, target] of [[control, label], [radio, fieldset], [loose, loose.parent], [bare, bare]]) {
    const seen = [];
    for (const node of [label, fieldset, control, radio, loose, bare, loose.parent]) node.scrollIntoView = () => seen.push(node);
    assert.equal(reportFirstInvalid({ elements: [field], querySelectorAll: () => [] }), false);
    assert.equal(seen.length, 1);
    assert.equal(seen[0], target);
    assert.equal(field.focused, true);
  }
  delete globalThis.document;
});

/** A rate table in its scrolling region, with row headers, and the page's clipboard. */
const ratePage = async (load, headers, { region = true, clipboard } = {}) => {
  const document = new Document();
  const table = document.createElement('table');
  table.className = 'rate-figures';
  const ths = headers.map((text) => Object.assign(document.createElement('th'), { textContent: text }));
  const cell = (node) => ({ ...node, cloneNode() {
    const copy = { textContent: node.textContent, querySelector: (s) => (s === '.rate-current' && node.children?.length
      ? { remove() { copy.textContent = copy.textContent.replace(' In force today', '').replace('In force today', ''); } } : null) };
    copy.textContent = node.textContent + (node.children?.length ? node.children.map((c) => c.textContent).join('') : '');
    return copy;
  } });
  table.querySelectorAll = (selector) => (selector === 'tbody th[scope="row"]' ? ths : []);
  Object.defineProperty(table, 'rows', { get: () => [{ cells: [cell({ textContent: 'Income year' }), cell({ textContent: 'Rate' })] },
    ...ths.map((th) => ({ cells: [cell(th), cell({ textContent: ' 11.5% ' })] }))] });
  if (region) {
    const scroll = document.createElement('div');
    scroll.className = 'table-scroll';
    scroll.setAttribute('aria-label', 'Super guarantee RATES');
    document.append(scroll);
    scroll.append(table);
  } else document.append(table);
  document.querySelectorAll = (selector) => (selector === 'table.rate-figures' ? [table] : []);
  globalThis.document = document;
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard }, configurable: true, writable: true });
  await load();
  delete globalThis.document;
  const wrap = document.all.find((node) => node.className === 'copy-wrap');
  return { document, ths, wrap, button: wrap?.children.find((node) => node.tag === 'button'),
    status: wrap?.children.find((node) => node.tag === 'p') };
};

test('only the first row in force today is marked', async () => {
  const { ths } = await ratePage(() => import('../assets/rate-tables.mjs?marked'), ['2000-01', '1 July 2000 onwards', '1 July 2001 onwards'], { clipboard: { writeText: async (text) => text } });
  assert.deepEqual(ths.map((th) => th.children.map((child) => [child.className, child.textContent])),
    [[], [['rate-current', 'In force today']], []]);
  assert.equal(ths[1].textContent, '1 July 2000 onwards ');
});

test('Copy for Excel copies the table without the in-force label and says so', async () => {
  const copied = [];
  const { wrap, button, status } = await ratePage(() => import('../assets/rate-tables.mjs?copied'), ['2000-01', '1 July 2000 onwards'], { clipboard: { writeText: async (text) => { copied.push(text); } } });
  assert.equal(wrap.children[0].className, 'table-scroll', 'the region moves inside the wrapper');
  assert.equal(button.textContent, 'Copy for Excel');
  assert.equal(button.getAttribute('aria-label'), 'Copy for Excel: super guarantee rates');
  assert.equal(status.getAttribute('role'), 'status');
  const click = button.listeners.get('click')();
  assert.equal(status.textContent, 'Copying table...');
  assert.equal(button.getAttribute('aria-disabled'), 'true');
  await button.listeners.get('click')();
  await click;
  assert.deepEqual(copied, [toTabSeparated([['Income year', 'Rate'], ['2000-01', '11.5%'], ['1 July 2000 onwards', '11.5%']])],
    'a second click whilst copying is ignored');
  assert.equal(status.textContent, 'Copied. Paste into Excel to fill one cell per value.');
  assert.equal(button.getAttribute('aria-disabled'), null);
});

test('a refused clipboard write points to the CSV download', async () => {
  const { button, status } = await ratePage(() => import('../assets/rate-tables.mjs?refused'), ['2000-01'], { clipboard: { writeText: async () => { throw new Error('denied'); } } });
  await button.listeners.get('click')();
  assert.equal(status.textContent, 'Copy unavailable. Download the CSV below instead.');
  assert.equal(button.getAttribute('aria-disabled'), null);
});

test('no copy control without a scrolling region or a clipboard', async () => {
  assert.equal((await ratePage(() => import('../assets/rate-tables.mjs?no-region'), ['2000-01'], { region: false, clipboard: { writeText: async (text) => text } })).wrap, undefined);
  assert.equal((await ratePage(() => import('../assets/rate-tables.mjs?no-clipboard'), ['2000-01'], { clipboard: undefined })).wrap, undefined);
  assert.equal((await ratePage(() => import('../assets/rate-tables.mjs?no-write'), ['2000-01'], { clipboard: { writeText: 'no' } })).wrap, undefined);
});

test('depreciation-compare-links loads effective-life names, degrades cleanly and prepends matching nav', async () => {
  const { bootCompareLinks, buildCompareNav, initCompareLinks, readCompareNames, syncCompareMatches } = await import(
    '../assets/depreciation-compare-links.mjs'
  );
  assert.deepEqual(await readCompareNames(null), []);
  assert.deepEqual(await readCompareNames({ ok: false }), []);
  assert.deepEqual(await readCompareNames({ ok: true, json: async () => { throw new Error('bad'); } }), []);
  assert.deepEqual(await readCompareNames({ ok: true, json: async () => ({ not: 'array' }) }), []);
  const names = await readCompareNames({
    ok: true,
    json: async () => [['Forklifts', '/tools/depreciation-rates/compare/forklifts/', 5]],
  });
  assert.equal(names.length, 1);

  const doc = new Document();
  assert.equal(buildCompareNav(doc, []), null);
  assert.equal(syncCompareMatches(doc, names), false);
  const results = Object.assign(doc.createElement('div'), { id: 'finder-results' });
  const query = Object.assign(doc.createElement('input'), { id: 'asset-query', value: 'forklift' });
  const status = Object.assign(doc.createElement('p'), { id: 'finder-status', textContent: 'No row matches' });
  doc.append(results, query, status);
  assert.equal(syncCompareMatches(doc, []), false);
  assert.equal(syncCompareMatches(doc, names), false);
  status.textContent = '5 rows match ‘forklift’.';
  assert.equal(syncCompareMatches(doc, names), true);
  assert.equal(syncCompareMatches(doc, names), false);
  const nav = results.querySelector('.compare-matches');
  assert.equal(nav.getAttribute('aria-label'), 'Compare across industries');
  assert.equal(nav.all.find((node) => node.tag === 'a').getAttribute('href'), '/tools/depreciation-rates/compare/forklifts/');
  results.children = [];
  query.value = 'unmatched';
  assert.equal(syncCompareMatches(doc, names), false);

  let onMutate = null;
  class FakeObserver {
    constructor(cb) { onMutate = cb; }
    observe(target, opts) { assert.equal(target, results); assert.deepEqual(opts, { childList: true }); }
  }
  assert.deepEqual(await initCompareLinks(new Document(), async () => null, FakeObserver), []);
  assert.deepEqual(await initCompareLinks(doc, async () => { throw new Error('offline'); }, FakeObserver), []);
  query.value = 'forklift';
  results.children = [];
  const loaded = await initCompareLinks(
    doc,
    async () => ({ ok: true, json: async () => [['Forklifts', '/tools/depreciation-rates/compare/forklifts/', 5]] }),
    FakeObserver,
  );
  assert.equal(loaded.length, 1);
  assert.ok(results.querySelector('.compare-matches'));
  results.children = [];
  onMutate();
  assert.ok(results.querySelector('.compare-matches'));

  assert.equal(bootCompareLinks({}), null);
  assert.deepEqual(
    await bootCompareLinks({ document: doc, fetch: async () => ({ ok: false }), MutationObserver: FakeObserver }),
    [],
  );
});

const directory = [
  ['/tools/business-calculators/luxury-car-tax/', 'Luxury car tax calculator', 'Calculator', 'LCT for one car, as a BAS reports it'],
  ['/tools/accounting-questions/business/#q1', 'When is my BAS due?', 'Question', 'BAS'],
  ['/tools/bas-due-dates/', 'BAS due dates', 'Calendar', 'business activity statement'],
  ['/tools/business-calculators/gst-adjustments/', 'GST adjustments calculator', 'Calculator'],
  ['/tools/business-calculators/gst/', 'GST calculator', 'Calculator', 'GST at 10%'],
  ['/tools/ozzit/functions/dates/#oz-days', 'oz.DAYS', 'Excel workbook', 'Ozzit Excel function for a lease'],
  ['/tools/accounting-questions/loans/#q2', 'Can I claim a repayment?', 'Question'],
  ['/tools/business-calculators/loan/', 'Loan repayment schedule calculator', 'Calculator', 'Basis: monthly, for 2026-27'],
  ['/tools/business-calculators/lease/', 'Lease calculator', 'Calculator', 'From 2026-27'],
];

test('search puts a page’s own name first, then names that hold every word, then descriptions', () => {
  const found = (query) => ranked(directoryRows(directory), words(query)).map(({ title }) => title);
  assert.deepEqual(found('bas'), ['BAS due dates', 'When is my BAS due?', 'Luxury car tax calculator']);
  assert.deepEqual(found('GST calculator'), ['GST calculator', 'GST adjustments calculator']);
  assert.deepEqual(found('gst 2026-27'), ['GST calculator', 'GST adjustments calculator'], 'a year does not choose the page');
  assert.deepEqual(found('2026-27'), ['Loan repayment schedule calculator', 'Lease calculator'], 'unless nothing else is asked');
  assert.deepEqual(found('repayments'), ['Loan repayment schedule calculator', 'Can I claim a repayment?'], 'a calculator leads a question');
  assert.deepEqual(found('lease'), ['Lease calculator', 'oz.DAYS']);
  assert.deepEqual(found('dates'), ['BAS due dates', 'oz.DAYS'], 'the address of an Excel function is not its name');
  assert.deepEqual(found('payroll'), []);
  for (const href of ['https://example.com/', '//example.com/', '/\\example.com/', '/\t/example.com/']) {
    assert.throws(() => directoryRows([[href, 'Elsewhere', 'Page']]), /Unexpected directory destination/);
  }
});

test('search lists 8 results, folds the rest, keeps only the latest query and recovers from a failed load', async () => {
  globalThis.document = new Document();
  const list = document.createElement('ul');
  const status = document.createElement('p');
  // The page keeps the first index it loads, so the question index test below searches this one too.
  const rows = [['/tools/accounting-questions/business/#q1', 'When is my BAS due?', 'Question'],
    ...Array.from({ length: 10 }, (_, index) => [`/tools/page-${index}/`, `Lease ${index}`, index ? 'Calculator' : 'Rate table'])];
  const load = globalThis.fetch;
  const search = directoryResults(list, status);
  try {
    globalThis.fetch = async () => ({ ok: false });
    await search(['lease']);
    assert.equal(status.textContent, 'Search is unavailable. Browse the links below.');
    globalThis.fetch = async () => ({ ok: true, json: async () => rows });
    await Promise.all([search(['lease', '1']), search(['lease'])]);
    assert.equal(status.textContent, '10 results.');
    assert.equal(list.children.length, 9, '8 results and 1 fold');
    const [summary, rest] = list.children[8].children[0].children;
    assert.equal(summary.textContent, 'Show 2 more');
    assert.equal(rest.children.length, 2);
    await search(['lease'], ['Rate table']);
    assert.equal(status.textContent, '1 result.');
    assert.equal(list.children[0].children[0].href, '/tools/page-0/');
    await search(['lease'], [], '/tools/');
    assert.equal(status.textContent, 'No matches. Try fewer words or browse a collection.');
    await search([]);
    assert.equal(status.textContent, '');
    assert.equal(directoryResults(null, status)(['lease']), undefined);
  } finally {
    globalThis.fetch = load;
    delete globalThis.document;
  }
});

test('search finds a page by an everyday, misspelt or longer phrase, and nothing for nonsense', async () => {
  const { questions } = JSON.parse(readFileSync(new URL('../_data/accounting_questions.json', import.meta.url), 'utf8')); // eslint-disable-line security/detect-non-literal-fs-filename -- a fixed data file of this repository
  const calculators = '/tools/business-calculators/';
  const rows = [
    [`${calculators}age-pension/`, 'Age pension calculator', 'Calculator', 'One fortnight’s age pension under both means tests.'],
    [`${calculators}ato-penalties-interest/`, 'ATO penalties and interest calculator', 'Calculator', 'GIC, SIC, penalties and credit interest.'],
    [`${calculators}casual-overtime/`, 'Casual and overtime pay calculator', 'Calculator', 'Casual, overtime and penalty pay.'],
    [`${calculators}crypto-cgt/`, 'Crypto CGT calculator', 'Calculator', 'The capital gain on one crypto disposal.'],
    [`${calculators}unused-leave/`, 'Unused leave on termination', 'Calculator', 'Tax on unused leave.'],
    [`${calculators}break-even/`, 'Break-even sales calculator', 'Calculator', 'Whole units and sales required to cover fixed costs.'],
    [`${calculators}cgt/`, 'Capital gains tax calculator', 'Calculator', 'The capital gain or loss on one sale.'],
    [`${calculators}company-tax/`, 'Company tax and franking calculator', 'Calculator', 'A company’s 25% or 30% rate and the maximum franking credit.'],
    [`${calculators}debt-forgiveness/`, 'Commercial debt forgiveness calculator', 'Calculator', 'The net forgiven amount.'],
    [`${calculators}div7a/`, 'Division 7A loan calculator', 'Calculator', 'The minimum yearly repayment on one amalgamated Div 7A loan.'],
    [`${calculators}franking-account/`, 'Franking account calculator', 'Calculator', 'What a company tax return shows as franking deficit tax due at its closing date.'],
    [`${calculators}fuel-tax-credits/`, 'Fuel tax credit calculator', 'Calculator', 'Fuel tax credits at the ATO’s rate for each day.'],
    [`${calculators}gst/`, 'GST calculator', 'Calculator', 'GST at 10%'],
    [`${calculators}luxury-car-tax/`, 'Luxury car tax calculator', 'Calculator', 'LCT for one car, as a BAS reports it'],
    [`${calculators}payroll-tax/`, 'Payroll tax calculator', 'Calculator', 'One employer’s annual payroll tax for 2026-27.'],
    [`${calculators}rental-property/`, 'Rental property calculator', 'Calculator', 'Income, deductions and net rent for one rental property.'],
    [`${calculators}sgc-payday/`, 'SGC and Payday Super calculator', 'Calculator', 'Payday Super due dates in business days, and the super guarantee charge.'],
    [`${calculators}staff/`, 'Staff cost calculator', 'Calculator', 'Annual and monthly cost of a staff member.'],
    [`${calculators}tax-invoice/`, 'Tax invoice generator', 'Calculator', 'A printable tax invoice.'],
    [`${calculators}termination-payment/`, 'ETP and redundancy tax calculator', 'Calculator', 'The tax-free part of a genuine redundancy payment.'],
    ['/tools/individual-tax/study-loan/', 'Study and training loan repayment calculator', 'Calculator', 'The compulsory repayment on a HELP debt.'],
    ['/tools/individual-tax/take-home-pay/', 'Take-home pay calculator', 'Calculator', 'Pay after tax for a salary.'],
    ['/tools/individual-tax/income-tax/', 'Income tax calculator', 'Calculator', 'Income tax, Medicare levy and offsets.'],
    ['/rates/general-interest-charge/', 'General interest charge rate', 'Rate table', 'What is the GIC rate for January to March 2027? 11.93%'],
    ['/rates/individual-income-tax/', 'Individual income tax rates', 'Rate table', 'What is the tax-free threshold for 2026-27?'],
    ['/rates/super-guarantee/', 'Super guarantee rate history', 'Rate table', 'What is the super guarantee rate for 2026-27? 12%'],
    ['/tools/bas-due-dates/', 'BAS due dates', 'Calendar', 'business activity statement'],
    ...questions.filter(({ id }) => [5, 15, 29, 36, 51, 86].includes(id))
      .map(({ id, topic, question, keywords }) => [`/tools/accounting-questions/${topic}/#q${id}`, question, 'Question', keywords]),
  ];
  globalThis.document = new Document();
  const [list, status] = [document.createElement('ul'), document.createElement('p')];
  const load = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: true, json: async () => rows });
    // A module of its own, because the page keeps the first index it loads.
    const { directoryResults: fresh } = await import('../assets/directory-search.mjs?everyday');
    const search = fresh(list, status);
    const first = async (query) => { await search(words(query)); return list.children[0]?.children[0].href ?? status.textContent; };
    const none = 'No matches. Try fewer words or browse a collection.';
    const expected = {
      // These found nothing before.
      'December quarter BAS': '/tools/bas-due-dates/',
      'March quarter BAS': '/tools/bas-due-dates/',
      'quarterly BAS': '/tools/bas-due-dates/',
      'FBT due date': '/tools/bas-due-dates/',
      'tax return deadline': '/tools/bas-due-dates/',
      'company tax return due date': '/tools/bas-due-dates/',
      'smsf annual return due date': '/tools/bas-due-dates/',
      'when is super due': `${calculators}sgc-payday/`,
      'work bonus': `${calculators}age-pension/`,
      'second job': '/tools/individual-tax/take-home-pay/',
      'two jobs': '/tools/individual-tax/take-home-pay/',
      '2 jobs': '/tools/individual-tax/take-home-pay/',
      'hecs second job': '/tools/individual-tax/study-loan/',
      'super 7 business days': `${calculators}sgc-payday/`,
      'diesel rebate': `${calculators}fuel-tax-credits/`,
      'trust resolution': '/tools/accounting-questions/company-compliance/#q86',
      'late BAS penalty': `${calculators}ato-penalties-interest/`,
      'payroll tax threshold': `${calculators}payroll-tax/`,
      'luxury car tax threshold': `${calculators}luxury-car-tax/`,
      'SIC rate': '/rates/general-interest-charge/',
      'shortfall interest charge': '/rates/general-interest-charge/',
      'superanuation': '/rates/super-guarantee/',
      'redundency': `${calculators}termination-payment/`,
      'breakeven': `${calculators}break-even/`,
      'made redundant': `${calculators}termination-payment/`,
      'lost my job': `${calculators}termination-payment/`,
      'pay rise': '/tools/individual-tax/take-home-pay/',
      'franked dividend': `${calculators}company-tax/`,
      'dividend statement': `${calculators}company-tax/`,
      'rental loss': `${calculators}rental-property/`,
      'invoice template': `${calculators}tax-invoice/`,
      'selling shares': `${calculators}cgt/`,
      'shares held over 12 months': `${calculators}cgt/`,
      'late BAS': `${calculators}ato-penalties-interest/`,
      'complete BAS': '/tools/accounting-questions/gst-bas/#q36',
      'bitcoin tax': `${calculators}crypto-cgt/`,
      'casual loading': `${calculators}casual-overtime/`,
      'holiday pay': `${calculators}unused-leave/`,
      'tax on 90000': '/tools/individual-tax/income-tax/',
      'tax on 90k': '/tools/individual-tax/income-tax/',
      'uber driver tax': '/tools/accounting-questions/business-setup/#q29',
      'phone bill': '/tools/accounting-questions/deductions/#q15',
      'bank reconciliation': '/tools/accounting-questions/bookkeeping-close/#q51',
      'new employee': `${calculators}staff/`,
      'hiring first employee': `${calculators}staff/`,
      'hiring staff': `${calculators}staff/`,
      // These already worked.
      'bas': '/tools/bas-due-dates/',
      'gst 2026-27': `${calculators}gst/`,
      'income tax': '/tools/individual-tax/income-tax/',
      'div 7a': `${calculators}div7a/`,
      'super guarantee': '/rates/super-guarantee/',
      'payroll tax': `${calculators}payroll-tax/`,
      // 1 shared word of several is not close, and nonsense matches nothing.
      'bad debts': none,
      'gst registration': none,
      'qwerty zxcvb': none,
      'the of what': none,
    };
    const got = [];
    for (const query of Object.keys(expected)) got.push([query, await first(query)]);
    assert.deepEqual(Object.fromEntries(got), expected);
    await first('late BAS penalty amount');
    assert.equal(status.textContent, 'No page has every word. Closest: 1 result.');
    await first('div 7a');
    assert.equal(status.textContent, '1 result.');
    await search(words('penalties credit'), [], calculators);
    assert.equal(status.textContent, '1 result.', 'a page left out of the first search can still have every word');
  } finally {
    globalThis.fetch = load;
    delete globalThis.document;
  }
});

/** Runs assets/hub-routes.mjs on a page built from [tag, properties, children]. */
let visits = 0;
async function hub(tree, address = {}) {
  const page = new Document();
  const build = ([tag, properties = {}, children = []]) => {
    const node = Object.assign(page.createElement(tag), { hidden: false }, properties);
    node.append(...children.map(build));
    return node;
  };
  page.append(...tree.map(build));
  const went = [];
  const listeners = new Map();
  const location = { hash: '', search: '', pathname: '/tools/business-calculators/', replace: (href) => went.push(href), ...address };
  Object.assign(globalThis, { document: page, location, history: { state: null, replaceState(state) { this.state = state; } },
    window: { location, scrollY: 0, addEventListener: (type, listener) => listeners.set(type, listener), scrollTo: (to) => went.push(to.top) } });
  await import(`../assets/hub-routes.mjs?visit=${visits += 1}`); // eslint-disable-line no-unsanitized/method -- a fixed module and a counter
  return { page, went, listeners, seen: () => page.all.filter((node) => node.matches('.calculator-list > li') && !node.hidden && !node.parent.hidden).map((node) => node.id) };
}
const leavePage = () => { for (const name of ['document', 'location', 'history', 'window']) Reflect.deleteProperty(globalThis, name); };

test('an old answer or form address goes to its new page, and a saved topic search to its topic', async () => {
  try {
    const entry = [['ul', { className: 'calculator-list' }, [['li', { id: 'gst' }, [['a', { href: 'https://duguid.com.au/tools/business-calculators/gst/' }]]]]]];
    assert.deepEqual((await hub(entry, { hash: '#gst' })).went, ['https://duguid.com.au/tools/business-calculators/gst/']);
    assert.deepEqual((await hub(entry, { hash: '#elsewhere' })).went, []);
    const topics = () => [['p', { id: 'question-search-context', hidden: true, append(text = '') { this.textContent += text; } }],
      ['section', { className: 'question-group', id: 'gst-bas' }, [['h2', {}, [['a', { href: 'https://duguid.com.au/tools/accounting-questions/gst-bas/' }]]]]]];
    assert.deepEqual((await hub(topics(), { search: '?topic=gst-bas&q=due' })).went, ['https://duguid.com.au/tools/accounting-questions/gst-bas/?q=due']);
    assert.deepEqual((await hub(topics(), { search: '?topic=gst-bas' })).went, ['https://duguid.com.au/tools/accounting-questions/gst-bas/']);
    const notice = async (search) => { const { page } = await hub(topics(), { search }); return [page.getElementById('question-search-context').textContent, page.querySelector('a').href]; };
    assert.deepEqual(await notice('?q=due&topic=old'), ['Saved search: due. Choose a topic below to search its questions. The saved topic was not recognised.',
      'https://duguid.com.au/tools/accounting-questions/gst-bas/?q=due']);
    assert.deepEqual(await notice('?topic=old'), ['This saved topic is no longer available. Choose a topic below.', 'https://duguid.com.au/tools/accounting-questions/gst-bas/']);
    assert.equal((await notice(''))[0], '');
  } finally { leavePage(); }
});

test('the question index searches as the visitor types, and at once for text the browser kept', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const index = (value) => [['form', { id: 'question-filter', hidden: true }, [['input', { value }]]], ['ul', { id: 'directory-results' }], ['p', { id: 'directory-status' }]];
    const { page } = await hub(index(''));
    mock.timers.tick(200);
    assert.deepEqual([page.getElementById('question-filter').hidden, page.getElementById('directory-status').textContent], [false, '']);
    const input = page.querySelector('input');
    input.value = 'bas';
    input.listeners.get('input')();
    let stopped = false;
    page.getElementById('question-filter').listeners.get('submit')({ preventDefault: () => { stopped = true; } });
    mock.timers.tick(200);
    await new Promise((done) => { setImmediate(done); });
    assert.deepEqual([stopped, page.getElementById('directory-status').textContent], [true, '1 result.']);
    const kept = await hub(index('due'));
    mock.timers.tick(200);
    await new Promise((done) => { setImmediate(done); });
    assert.equal(kept.page.getElementById('directory-status').textContent, '1 result.');
  } finally { mock.timers.reset(); leavePage(); }
});

test('the calculator search leads with the closest match in its category, and Back leaves the order alone', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const calculator = (id, title, about = '') => ['li', { id, textContent: `${title} ${about}` }, [['a', { textContent: title, pathname: `/tools/business-calculators/${id}/` }]]];
  const tree = [['form', { id: 'calc-filter' }, [['input', { id: 'calc-search', value: '', disabled: true }], ['p', { id: 'calc-count' }]]],
    ['p', { id: 'directory-status' }], ['ul', { id: 'directory-results' }],
    ['details', {}, [['summary', { textContent: 'Browse 2 categories' }], ['nav', { className: 'calc-category-bar' }, [['a', { hash: '#cat-pricing' }], ['a', { hash: '#cat-state' }]]]]],
    ['h2', { id: 'cat-pricing', textContent: 'Pricing' }],
    ['ul', { className: 'calculator-list' }, [calculator('margin', 'Margin calculator', 'before land tax'), calculator('loan', 'Loan repayment calculator')]],
    ['h2', { id: 'cat-state', textContent: 'State' }],
    ['ul', { className: 'calculator-list' }, [calculator('transfer-duty', 'Transfer duty calculator', 'not land tax'), calculator('land-tax', 'Land tax calculator')]],
    ['ul', { className: 'calculator-list' }, [calculator('gst', 'GST calculator')]], ['p', { id: 'review-note' }]];
  try {
    const { page, seen, listeners, went } = await hub(tree);
    const [input, count] = [page.getElementById('calc-search'), page.getElementById('calc-count')];
    const type = (value) => { input.value = value; input.listeners.get('input')(); mock.timers.tick(200); };
    const all = ['margin', 'loan', 'transfer-duty', 'land-tax', 'gst'];
    // Each heading leads its own list, and the note under the lists stays under them.
    const layout = () => { const kept = page.children.filter((node) => ['h2', 'ul', 'p'].includes(node.tag)); return kept.slice(kept.findIndex((node) => node.tag === 'h2')).map((node) => node.id || node.children.map((entry) => entry.id).sort().join('+')); };
    const [pricing, state] = [['cat-pricing', 'loan+margin'], ['cat-state', 'land-tax+transfer-duty']];
    assert.deepEqual(layout(), [...pricing, ...state, 'gst', 'review-note']);
    assert.deepEqual([input.disabled, seen(), count.textContent], [false, all, 'Showing all 5 calculators.']);
    type('land tax');
    assert.deepEqual([seen(), count.textContent], [['land-tax', 'transfer-duty', 'margin'], 'Showing 3 of 5 calculators.']);
    assert.deepEqual(layout(), [...state, ...pricing, 'gst', 'review-note']);
    type('state');
    assert.deepEqual(seen(), ['transfer-duty', 'land-tax'], 'a category name finds its calculators');
    type('pricing');
    assert.deepEqual(seen(), ['margin', 'loan'], 'a different search with as many results is a different list');
    assert.equal(page.querySelector('summary').textContent, 'Browse matching categories');
    type('loan');
    assert.deepEqual([seen(), page.getElementById('cat-state').hidden, page.querySelectorAll('.calc-category-bar a').map((link) => link.hidden)], [['loan'], true, [false, true]]);
    const siteStatus = async () => { await new Promise((done) => { setImmediate(done); }); return page.getElementById('directory-status').textContent; };
    assert.equal(await siteStatus(), '', 'the rest of the site is searched only when no calculator matches');
    const moved = mock.method(Element.prototype, 'append');
    listeners.get('popstate')();
    mock.timers.tick(200);
    assert.deepEqual([moved.mock.callCount(), seen()], [0, ['loan']], 'moving a link would take focus from it');
    moved.mock.restore();
    globalThis.history.state = { calculatorSearch: 'land tax' };
    listeners.get('popstate')();
    mock.timers.tick(200);
    assert.deepEqual([input.value, seen()], ['land tax', ['land-tax', 'transfer-duty', 'margin']], 'Back brings its own search');
    type('loan');
    globalThis.window.scrollY = 640;
    listeners.get('pagehide')();
    listeners.get('pageshow')();
    mock.timers.tick(200);
    assert.deepEqual([went, input.value], [[640], 'loan']);
    type('no such thing');
    assert.deepEqual([seen(), page.querySelector('details').hidden, count.textContent], [[], true, 'No calculators match. Clear the search to show all 5.']);
    assert.equal(await siteStatus(), 'No matches. Try fewer words or browse a collection.');
    type('');
    assert.deepEqual([seen(), page.querySelector('summary').textContent, page.querySelector('details').hidden], [all, 'Browse 2 categories', false]);
    globalThis.history.replaceState = () => { throw new Error('unavailable'); };
    type('gst');
    assert.deepEqual(seen(), ['gst']);
    let stopped = false;
    page.getElementById('calc-filter').listeners.get('submit')({ preventDefault: () => { stopped = true; } });
    assert.ok(stopped);
  } finally { mock.timers.reset(); leavePage(); }
});

test('a copied result gives its name, inputs, rows, notes, tables, sources and address, and leaves out what it lacks', () => {
  assert.equal(resultText({
    name: 'Fictional calculator',
    result: { inputs: '2026-27, value $10.00', rows: [['Tax', '$1.00'], ['Rate', '10%']], callout: 'Due 30 June 2027', note: 'Rounded' },
    examples: ['Value'], tables: [[['Day', 'Amount'], ['1', '$1.00']]], sources: ['The Act: https://example.com/act'], address: 'https://example.com/#v=1',
  }), 'Fictional calculator\n\nInputs: 2026-27, value $10.00.\n\nTax: $1.00\nRate: 10%\n\nDue 30 June 2027.\n\nRounded.\n\n'
    + 'Example values still in the form: Value.\n\nDay\tAmount\n1\t$1.00\n\nSources:\nThe Act: https://example.com/act\n\nhttps://example.com/#v=1');
  assert.equal(resultText({ name: 'A', result: { inputs: 'B', rows: [['C', 'D']] }, examples: [], tables: [], sources: [], address: 'E' }),
    'A\n\nInputs: B.\n\nC: D\n\nE');
});

test('the copy button reports success and failure, and takes one press at a time', async (t) => {
  const pending = [];
  let blocked = false;
  const writeText = (text) => new Promise((resolve, reject) => { pending.push([text, () => (blocked ? reject(new Error('blocked')) : resolve())]); });
  for (const [name, value] of [['document', new Document()], ['navigator', { clipboard: { writeText } }]]) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => { if (before) Object.defineProperty(globalThis, name, before); else Reflect.deleteProperty(globalThis, name); }); // eslint-disable-line security/detect-object-injection -- the name is fixed in this file or read from the page the site built
  }
  const status = document.createElement('p');
  const button = copyButton('Copy result', () => 'the text', status, { done: 'Copied', failed: 'Not copied' });
  const press = button.listeners.get('click');
  const first = press();
  await press();
  assert.equal(pending.length, 1);
  assert.deepEqual([pending[0][0], status.textContent, button.getAttribute('aria-disabled')], ['the text', 'Copying...', 'true']);
  pending[0][1]();
  await first;
  assert.deepEqual([status.textContent, button.getAttribute('aria-disabled')], ['Copied', null]);
  blocked = true;
  const second = press();
  pending[1][1]();
  await second;
  assert.equal(status.textContent, 'Not copied');
});

/* eslint-disable security/detect-non-literal-fs-filename, xss/no-mixed-html -- the tests from here read this repository's own pages as text, and no HTML is parsed */
test('a form that names its period serves an example that starts with it, and each source line names a real field', () => {
  const folder = new URL('../_includes/calculators/', import.meta.url);
  let periods = 0;
  let lines = 0;
  for (const file of readdirSync(folder)) {
    const html = readFileSync(new URL(file, folder), 'utf8');
    const period = html.match(/<input [^>]*data-period="([^"]+)"[^>]* checked/)?.[1] ?? html.match(/<form [^>]*data-period="([^"]+)"/)?.[1];
    if (period) {
      periods += 1;
      assert.ok(html.includes(`calculator-example.html inputs="${period}, `), file);
    }
    for (const [, field, kind, values] of html.matchAll(/<li data-applies-field="([^"]+)" data-applies-(values|except)="([^"]+)">/g)) {
      lines += 1;
      // The land tax form has no Northern Territory choice, because no land tax applies there.
      if (file === 'land-tax.html' && values === 'AU-NT') continue;
      const options = field.split(' ').map(name => choices(html, name));
      field.split(' ').forEach((name, index) => assert.ok(options[index].length || html.includes(`name="${name}"`), `${file}: ${name}`)); // eslint-disable-line security/detect-object-injection -- the name is fixed in this file or read from the page the site built
      if (kind === 'values') for (const one of values.split(' ')) {
        const parts = options.length > 1 ? one.split('/') : [one];
        assert.equal(parts.length, options.length, `${file}: ${field} ${one}`);
        parts.forEach((part, index) => assert.ok(options[index].includes(part), `${file}: ${field} ${one}`)); // eslint-disable-line security/detect-object-injection -- the name is fixed in this file or read from the page the site built
      }
    }
  }
  assert.ok(periods >= 14 && lines >= 300, `${periods} periods, ${lines} source lines`);
});

function primaryYearField(html) {
  const fields = new Map();
  for (const m of html.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>|<input\b([^>]*)>/g)) {
    if (m[0].startsWith('<select')) {
      const name = m[1].match(/\sname="([^"]+)"/)?.[1];
      if (!name) continue;
      const options = [...m[2].matchAll(/<option\b([^>]*)>([^<]*)/g)].map(o => o[1].match(/\svalue="([^"]*)"/)?.[1] ?? o[2].trim());
      fields.set(name, { kind: 'select', options });
    } else if ((m[3].match(/\stype="([^"]+)"/)?.[1] ?? 'text') === 'radio') {
      const name = m[3].match(/\sname="([^"]+)"/)?.[1];
      const val = m[3].match(/\svalue="([^"]*)"/)?.[1];
      if (!name || val === undefined) continue;
      const prev = fields.get(name);
      if (prev?.kind === 'radio') prev.options.push(val);
      else fields.set(name, { kind: 'radio', options: [val] });
    }
  }
  let candidate = null;
  for (const [name, spec] of fields) {
    if (name !== 'year' && (!name.endsWith('-year') || name.includes('prior') || name.includes('other'))) continue;
    const years = GLOBAL_INCOME_YEARS.filter(year => spec.options.includes(year));
    if (!years.length) continue;
    if (name === 'year') return { name, years };
    if (!candidate || years.length > candidate.years.length) candidate = { name, years };
  }
  return candidate;
}

test('every calculator with a shared income year serves its year note, and no other does', () => {
  const includes = new URL('../_includes/', import.meta.url);
  const files = [
    ...readdirSync(includes).filter(name => name.endsWith('.html')),
    ...readdirSync(new URL('calculators/', includes)).filter(name => name.endsWith('.html')).map(name => `calculators/${name}`),
  ];
  let notes = 0;
  for (const file of files) {
    const html = readFileSync(new URL(file, includes), 'utf8');
    for (const [, id, form] of html.matchAll(/<form\b[^>]*\sdata-calculator="([^"]+)"[^>]*>([\s\S]*?)<\/form>/g)) {
      const matches = [...form.matchAll(/<p class="field-note calc-year-note">([^<]+)<\/p>/g)];
      const match = primaryYearField(form);
      if (!match) {
        assert.equal(matches.length, 0, `${file} (${id}): unexpected year note`);
        continue;
      }
      notes += 1;
      assert.equal(matches.length, 1, `${file} (${id}): expected 1 year note`);
      assert.equal(matches[0][1], `A choice of ${match.years.join(' or ')} carries across calculators on this device.`, `${file} (${id})`);
      if (id === 'income-tax') {
        assert.match(form, /\{% unless include\.embed %\}<p class="field-note calc-year-note">[^<]+<\/p>\{% endunless %\}/);
      }
    }
  }
  assert.ok(notes >= 69, `expected >= 69 served year notes, got ${notes}`);
});

const textOf = html => html.split(/<[^>]+>/).join('');
const STATES = { NSW: 'New South Wales', VIC: 'Victoria', QLD: 'Queensland', WA: 'Western Australia', SA: 'South Australia',
  TAS: 'Tasmania', ACT: 'Australian Capital Territory', NT: 'Northern Territory' };
const dutyStates = readFileSync(new URL('../_includes/duty-jurisdictions.html', import.meta.url), 'utf8');

/** The values a form offers for one field. */
function choices(html, name) {
  const form = html.replace(/\{% include duty-jurisdictions\.html[^%]*%\}/, () => dutyStates);
  const select = [...form.matchAll(/<select([^>]*)>([\s\S]*?)<\/select>/g)].find(([, attributes]) => attributes.includes(` name="${name}"`))?.[2] ?? '';
  return [...[...form.matchAll(/<input [^>]*>/g)].filter(([tag]) => tag.includes(` name="${name}"`)).map(([tag]) => tag.match(/ value="([^"]*)"/)?.[1]),
    ...[...select.matchAll(/<option(?:[^>]*? value="([^"]*)")?[^>]*>([^<]*)/g)].map(([, value, text]) => value ?? text.trim())].filter(value => value !== undefined); // eslint-disable-line security/detect-unsafe-regex -- the name is fixed in this file or read from the page the site built
}

/** The state or territory a choice stands for. */
const stateOf = choice => choice.match(/^(?:AU-)?(NSW|VIC|QLD|WA|SA|TAS|ACT|NT)(?![a-z])/i)?.[1].toUpperCase();

/** What is wrong with the source lines of a form that asks for a state or territory; undefined where it asks for none. */
function stateLineFaults(html) {
  const names = [...new Set([...html.matchAll(/<(?:input|select) [^>]*?name="([^"]+)"/g)].map(match => match[1]).concat('jurisdiction'))];
  const field = names.find(name => new Set(choices(html, name).map(stateOf).filter(Boolean)).size >= 6);
  if (!field) return undefined;
  const faults = [];
  const covered = new Set();
  const panel = html.match(/{% capture sources %}([\s\S]*?){% endcapture %}|<ul class="sources">([\s\S]*?)<\/ul>/);
  for (const [line, attributes, body] of (panel?.[1] ?? panel?.[2] ?? '').matchAll(/<li([^>]*)>(.*?)<\/li>/g)) {
    const href = body.match(/href="https:\/\/([^/"]+)/)?.[1] ?? '';
    const marked = attributes.match(/data-applies-field="([^"]+)" data-applies-values="([^"]+)"/);
    if (!marked && !/href=|, read \d/.test(body)) continue;
    const text = textOf(body);
    const named = Object.keys(STATES).filter(code => text.includes(STATES[code]) || text.startsWith(`${code}:`)); // eslint-disable-line security/detect-object-injection -- the name is fixed in this file or read from the page the site built
    const host = href.match(/\.(nsw|vic|qld|wa|sa|tas|act|nt)\.gov\.au$/)?.[1].toUpperCase();
    if (marked?.[1].split(' ')[0] === field) {
      const states = [...new Set(marked[2].split(' ').filter(value => stateOf(value)).map(stateOf))];
      marked[2].split(' ').forEach(value => covered.add(value));
      if (named.length === 1 && !(states.length === 1 && states[0] === named[0])) faults.push(`marked ${states}: ${text.slice(0, 80)}`);
    // A Commonwealth law that names a state is not that state's source.
    } else if (host || (named.length === 1 && href !== 'www.legislation.gov.au')) faults.push(`unmarked: ${textOf(line).slice(0, 80)}`);
  }
  // A line for most states means a line for each choice.
  if (new Set([...covered].map(stateOf)).size >= 6) for (const choice of choices(html, field)) {
    if (stateOf(choice) && ![...covered].some(value => value === choice || value.startsWith(`${choice}/`))) faults.push(`no line for ${choice}`);
  }
  return faults;
}

test('a source line for 1 state or territory is marked for it, and each choice has its line', () => {
  const folder = new URL('../_includes/calculators/', import.meta.url);
  const forms = {};
  for (const file of readdirSync(folder)) {
    const html = readFileSync(new URL(file, folder), 'utf8');
    const faults = stateLineFaults(html);
    if (faults) forms[file] = html; // eslint-disable-line security/detect-object-injection -- the name is fixed in this file or read from the page the site built
    assert.deepEqual(faults ?? [], [], file);
  }
  for (const name of ['business-days', 'first-home-owner-grant', 'foreign-surcharge', 'insurance-duty', 'land-tax', 'long-service-leave',
    'motor-vehicle-duty', 'payroll-tax', 'payroll-tax-group', 'payroll-tax-monthly', 'payroll-tax-reconcile', 'portable-lsl-levy',
    'transfer-duty', 'workers-compensation']) assert.ok(forms[`${name}.html`], name);
  // Without its marker, or marked for another state, a line fails; so does a choice left with no line.
  const duty = forms['transfer-duty.html'];
  assert.match(stateLineFaults(duty.replaceAll('<li data-applies-field="jurisdiction" data-applies-values="AU-VIC">', '<li>'))[0], /^unmarked: /);
  assert.match(stateLineFaults(duty.replaceAll('data-applies-values="AU-VIC"', 'data-applies-values="AU-NSW"'))[0], /^marked NSW: /);
  assert.deepEqual(stateLineFaults(forms['payroll-tax.html'].replace('AU-VIC AU-VIC-REGIONAL', 'AU-VIC')), ['no line for AU-VIC-REGIONAL']);
});

let ozzitRun = 0;

/** Loads assets/ozzit-tools.mjs against a minimal DOM stand-in, runs `fn` with globals active and restores globals. */
function withOzzitTools({ hash = '', byId = new Map(), closedDetails = [], scriptRef = null, register = null, fetchImpl = null } = {}, fn) {
  const saved = { document: globalThis.document, window: globalThis.window, Element: globalThis.Element, fetch: globalThis.fetch };
  const winListeners = new Map();
  const docListeners = new Map();
  class FakeElement {
    constructor(opts = {}) { Object.assign(this, opts); }
    closest(selector) { return this._closest?.(selector) ?? null; }
    getAttribute(name) { return this._attrs?.get(name) ?? null; }
  }
  globalThis.Element = FakeElement;
  globalThis.window = {
    location: { hash },
    addEventListener(type, listener) { winListeners.set(type, listener); },
    navigator: register ? { modelContext: { registerTool: register } } : {},
  };
  globalThis.document = {
    getElementById(id) { return byId.get(id) ?? null; },
    addEventListener(type, listener) { docListeners.set(type, listener); },
    querySelectorAll(selector) {
      if (selector === 'details.function-reference:not([open])') return closedDetails.filter(d => !d.open);
      return [];
    },
    querySelector(selector) {
      if (selector === 'script[data-ozzit-reference]' && scriptRef) return { dataset: { ozzitReference: scriptRef } };
      return null;
    },
  };
  if (fetchImpl) globalThis.fetch = fetchImpl;
  ozzitRun += 1;
  return import(`../assets/ozzit-tools.mjs?run=${ozzitRun}`) // eslint-disable-line no-unsanitized/method -- a fixed same-origin module path with this run's cache suffix
    .then(() => new Promise(resolve => setImmediate(resolve)))
    .then(() => fn?.({ FakeElement, winListeners, docListeners, win: globalThis.window }))
    .finally(() => {
      globalThis.document = saved.document;
      globalThis.window = saved.window;
      globalThis.Element = saved.Element;
      globalThis.fetch = saved.fetch;
    });
}

test('ozzit-tools opens target disclosures on load, hashchange, link click and print without breaking guards', async () => {
  let scrolled = 0;
  const foldA = { open: false };
  const foldB = { open: false };
  const foldOpen = { open: true };
  const targetA = { closest: s => (s === 'details.function-reference' ? foldA : null), scrollIntoView() { scrolled += 1; } };
  const targetB = { closest: s => (s === 'details.function-reference' ? foldB : null), scrollIntoView() { scrolled += 1; } };
  const plain = { closest: () => null, scrollIntoView() { scrolled += 1; } };
  const byId = new Map([['oz-a', targetA], ['oz-b', targetB], ['plain', plain]]);

  await withOzzitTools({ hash: '#oz-a', byId, closedDetails: [foldA, foldB, foldOpen] }, async ({ FakeElement, winListeners, docListeners, win }) => {
    assert.equal(foldA.open, true);
    assert.equal(scrolled, 1);

    // Re-triggering hashchange on an already open disclosure does not scroll again; empty, malformed, missing and non-details hashes are ignored.
    for (const h of ['#oz-a', '', '#', '#%E0%A4%A', '#missing', '#plain']) {
      win.location.hash = h;
      winListeners.get('hashchange')();
    }
    assert.equal(scrolled, 1);

    // Click handling: ignores prevented, non-primary, modified, non-Element, non-hash and non-_self links; opens without scrolling for same-page links.
    const click = docListeners.get('click');
    const hrefB = new Map([['href', '#oz-b']]);
    const linkB = new FakeElement({ target: '', _attrs: hrefB, _closest(s) { return s === 'a[href^="#"]' ? this : null; } });
    const linkBlank = new FakeElement({ target: '_blank', _attrs: hrefB, _closest(s) { return s === 'a[href^="#"]' ? this : null; } });
    const linkSelf = new FakeElement({ target: '_self', _attrs: hrefB, _closest(s) { return s === 'a[href^="#"]' ? this : null; } });
    const nonLink = new FakeElement({ _closest: () => null });
    for (const bad of [
      { defaultPrevented: true, button: 0, target: linkB },
      { button: 1, target: linkB },
      { button: 0, metaKey: true, target: linkB },
      { button: 0, ctrlKey: true, target: linkB },
      { button: 0, shiftKey: true, target: linkB },
      { button: 0, altKey: true, target: linkB },
      { button: 0, target: {} },
      { button: 0, target: nonLink },
      { button: 0, target: linkBlank },
    ]) {
      click(bad);
      assert.equal(foldB.open, false);
    }
    click({ button: 0, target: linkSelf });
    assert.equal(foldB.open, true);
    assert.equal(scrolled, 1);
    foldB.open = false;
    click({ button: 0, target: linkB });
    assert.equal(foldB.open, true);
    assert.equal(scrolled, 1);

    // Print handling: stray afterprint is ignored; repeated beforeprint preserves the original closed set; afterprint closes only unfolded items.
    foldB.open = false;
    winListeners.get('afterprint')();
    assert.equal(foldA.open, true);
    winListeners.get('beforeprint')();
    assert.equal(foldB.open, true);
    winListeners.get('beforeprint')();
    winListeners.get('afterprint')();
    assert.equal(foldB.open, false);
    assert.equal(foldA.open, true);
    assert.equal(foldOpen.open, true);
  });
});

test('ozzit-tools registers WebMCP lookup, retries after a failed fetch and warns on registration failure', async () => {
  const registered = [];
  let attempts = 0;
  await withOzzitTools({
    scriptRef: '/assets/ozzit-function-reference-test.json',
    register(tool) { registered.push(tool); },
    async fetchImpl() {
      attempts += 1;
      if (attempts === 1) return { ok: false, status: 503 };
      return { ok: true, async json() { return { modules: [{ module: 'Financial', functions: [{ name: 'oz.Amortiseλ', signature: 'oz.Amortiseλ()', description: 'Demo', parameters: [], notes: [], examples: [] }] }] }; } };
    },
  }, async () => {
    assert.equal(registered.length, 1);
    await assert.rejects(() => registered[0].execute({ name: 'oz.Amortiseλ' }), /HTTP 503/);
    const ok = await registered[0].execute({ name: 'oz.Amortiseλ' });
    assert.equal(attempts, 2);
    assert.match(JSON.stringify(ok), /Amortise/);
    // Second call uses the cached reference rather than fetching again.
    await registered[0].execute({ name: 'oz.Amortiseλ' });
    assert.equal(attempts, 2);
  });

  const warnings = [];
  const warn = mock.method(console, 'warn', (msg) => { warnings.push(msg); });
  await withOzzitTools({
    scriptRef: '/assets/ozzit-function-reference-test.json',
    register() { throw new Error('register denied'); },
  }).finally(() => warn.mock.restore());
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /WebMCP tool registration failed/);
});
