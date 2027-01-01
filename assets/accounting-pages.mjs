// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { loadBusinessCalculators, loadIndividualCalculators } from './calculator-registry.mjs';
import { registrar } from './webmcp-register.mjs';

import { BODY_NAMES, kg, vehicleRows } from './vehicle-rows.mjs';
import {
  INCOME_YEAR_STORAGE_KEY,
  MAX_JSON_BYTES,
  applyFormValues,
  buildScenarioJson,
  buildShareFragment,
  extractFormSchema,
  getSafeLocalStorage,
  isEmbeddedContext,
  parseScenarioJson,
  parseShareFragment,
  readFormValues,
  readStoredIncomeYear,
  resolveIncomeYear,
  showsFor,
  typedValue,
  writeStoredIncomeYear,
} from './calculator-state.mjs';
import { copyButton, resultText } from './copy-result.mjs';
import { exampleValues } from './example-values.mjs';

/** Saves text as a file. @param {string} text @param {string} name @param {string} type */
export function download(text, name, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Only question pages load their script, so its failure cannot stop a calculator page's. If it
// fails, the question controls stay disabled and the page reads as plain text.
if (document.querySelector('details.question')) void import('./accounting-questions.mjs');

const currencyFormat = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
// Page copy writes negatives with the minus sign, U+2212; the CSV keeps ASCII.
const minus = text => text.replace(/^-/, '−');
const aud = value => minus(currencyFormat.format(value));
const dateFormat = new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const calendarDate = value => dateFormat.format(new Date(`${value}T00:00:00Z`));
const longDateFormat = new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const weekdayFormat = new Intl.DateTimeFormat('en-AU', { weekday: 'long', timeZone: 'UTC' });
const longDate = value => longDateFormat.format(new Date(`${value}T00:00:00Z`));
const dayAndDate = value => `${weekdayFormat.format(new Date(`${value}T00:00:00Z`))} ${longDate(value)}`;
const percent = value => value === null ? 'undefined (zero base)' : minus(`${value.toFixed(2)}%`);
const count = (text, noun) => `${Number(text).toLocaleString('en-AU', { maximumFractionDigits: 2 })} ${noun}${Number(text) === 1 ? '' : 's'}`;

// A result shows its figures as labelled rows, and its text still reads as one
// sentence ("Inputs: ... Label: value. ...") for the live region and the page's
// text tests. The colon and stop that only the sentence needs stay in the
// accessibility tree, hidden visually.
function renderResult(output, result, exampleNotice) {
  const span = (className, text) => {
    const element = document.createElement('span');
    element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };
  const rows = span('result-rows');
  result.rows.forEach(([label, value], index) => {
    const row = span(index === result.principal ? 'result-row result-row--principal' : 'result-row');
    // Keep long figures and phrases on a line of their own.
    if (/\s/.test(value) || value.length > 12) row.classList.add('result-row--stacked');
    // An answer in words is read, not glanced at, so it does not take the large figures.
    if (value.length > 24) row.classList.add('result-row--long');
    const figure = document.createElement('strong');
    figure.textContent = value;
    row.append(span('result-label', label), span('visually-hidden', ':'), ' ', figure, span('visually-hidden', '.'));
    rows.append(' ', row);
  });
  const parts = [span('result-inputs', `Inputs: ${result.inputs}.`), rows];
  if (result.callout) parts.push(' ', span('result-callout', `${result.callout}.`));
  if (result.note) parts.push(' ', span('result-note', `${result.note}.`));
  // Placed with the result in one step, so a screen reader hears the figures and then this, once.
  if (exampleNotice) parts.push(' ', exampleNotice);
  output.replaceChildren(...parts);
}

// Print shows folded sources and example names in full, from this page's button or the browser's own.
let unfolded = [];
window.addEventListener('beforeprint', () => {
  unfolded = [...document.querySelectorAll(':is(.sources-applied, .example-values) details:not([open])')];
  for (const fold of unfolded) fold.open = true;
});
window.addEventListener('afterprint', () => {
  for (const fold of unfolded) fold.open = false;
});

const today = () => new Intl.DateTimeFormat('en-AU', { dateStyle: 'long' }).format();

/** The sets of fields within a form, such as 1 of several loans. */
const SETS = 'fieldset fieldset, [role="group"]';

/** The answers a result rests on, one a line, without the fields left blank or at 0. @param {HTMLFormElement} form */
function answersGiven(form) {
  const text = node => node?.firstChild?.textContent.replace(/\s+/g, ' ').trim() ?? '';
  const setName = set => set.getAttribute('aria-label') ?? text(set.querySelector('legend'));
  const isChoice = control => /^(?:radio|checkbox)$/.test(control.type);
  // A figure marked data-default counts for nothing whilst the field the marker names is blank or 0.
  const blank = control => /^0*(?:\.0*)?$/.test(control.value.trim()) // eslint-disable-line security/detect-unsafe-regex -- anchored, with no repetition over overlapping characters: linear
    || Boolean(control.dataset.default && !Number(form.elements.namedItem(control.dataset.default).value));
  const untouched = control => {
    if (isChoice(control)) return control.checked === control.defaultChecked;
    if (control.localName !== 'select') return blank(control);
    return control.selectedOptions[0] === ([...control.options].find(option => option.defaultSelected) ?? control.options[0]);
  };
  // An optional or later set left as it opened still holds its lists' first choices, which nobody gave.
  const unused = set => {
    if (!set) return false;
    const controls = [...set.querySelectorAll('input:not([type="file"]), select, textarea')];
    return (/\(optional\)$| [2-9]$/.test(setName(set)) && controls.some(control => !isChoice(control) && control.localName !== 'select') && controls.every(untouched))
      || unused(set.parentElement.closest(SETS));
  };
  return [...form.elements].filter(control => control.name && control.matches('input:not([type="file"]), select, textarea')
    && !control.matches(':disabled') && !control.closest('[hidden]') && !unused(control.closest(SETS))
    && (isChoice(control) ? control.checked : !blank(control)))
    .map(control => {
      const choice = isChoice(control);
      const names = [text(control.closest(choice ? 'fieldset' : 'fieldset fieldset')?.querySelector('legend'))];
      for (let set = control.closest(SETS); set; set = set.parentElement.closest(SETS)) names.unshift(setName(set));
      const group = [...new Set(names)].filter(Boolean).join(': ');
      if (choice) return [group, plain(control.labels[0])].filter(Boolean).join(': ');
      const label = [...control.labels ?? []].map(text).find(Boolean) || control.getAttribute('aria-label') || control.name;
      const name = group && group !== label ? `${group}: ${label}` : label;
      return `${name}: ${control.localName === 'select' ? control.selectedOptions[0].text : control.value.trim()}`;
    });
}

/** Prints one calculator's result and the answers behind it, under the day it printed and the page's address. The browser's own Print still prints the whole page.
 * @param {HTMLFormElement} form */
function printWorking(form) {
  const day = document.createElement('p');
  day.className = 'print-date';
  day.textContent = `Printed ${today()} from ${location.host}${location.pathname}`;
  document.querySelector('.article-header h1').after(day);
  const given = document.createElement('ul');
  given.style.whiteSpace = 'pre-line';
  given.append(...answersGiven(form).map(line => Object.assign(document.createElement('li'), { textContent: line })));
  form.querySelector('.sources-applied').prepend('Entered on the form, apart from blanks and zeros', given);
  document.body.classList.add('print-working');
  form.classList.add('is-printing');
  window.addEventListener('afterprint', () => {
    day.remove();
    given.previousSibling.remove();
    given.remove();
    document.body.classList.remove('print-working');
    form.classList.remove('is-printing');
  }, { once: true });
  window.print();
}

/** The sections below a calculator that limit what its result means, by heading. */
const QUALIFIES = /^(?:What .* (?:does not|leaves) |Who should not rely |Where does the LAFHA go |Estimate the maximum |How the release is taxed)/;

/** Marks what Print working keeps outside the form: its heading and description, any sentence straight after it, and the
 * sections that limit its result.
 * @param {HTMLFormElement} form */
function markPrinted(form) {
  let past = false;
  let keep = true;
  for (const node of form.parentElement.children) {
    if (node === form) past = true;
    else if (past && node.localName === 'h2') keep = QUALIFIES.test(node.textContent);
    node.classList.toggle('print-keep', keep && node !== form);
  }
}

const RESULT_TABLES = '#cash-results, #div7a-schedule-results, table[data-results]';
const plain = node => node.textContent.replace(/\s+/g, ' ').trim();

/** The result on show as text to paste. @param {HTMLFormElement} form */
function workingText(form, { result, examples, address }) {
  const heading = [...form.parentElement.querySelectorAll('h2')].find(node => node.compareDocumentPosition(form) === Node.DOCUMENT_POSITION_FOLLOWING);
  const tables = [...form.querySelectorAll(RESULT_TABLES)].filter(table => !table.parentElement.hidden);
  const links = form.querySelectorAll('.sources-applied li:not([hidden], .not-applied) a[href]');
  const sources = new Map();
  for (const link of links) if (!sources.has(link.href)) sources.set(link.href, `${plain(link)}: ${link.href}`);
  return resultText({ result, examples, address: `Copied ${today()} from ${address}`,
    name: plain(heading ?? document.querySelector('h1')),
    // A spreadsheet reads an amount with the page's minus sign, U+2212, as text and leaves it out of a sum.
    tables: tables.map(table => [...table.rows].map(row => [...row.cells].map(cell => plain(cell).replace(/^\u2212(?=\$?\d)/, '-')))),
    sources: [...sources.values()] });
}

const CHARTED_CALCULATORS = new Set(['cash', 'super-projection', 'div7a-schedule', 'loan', 'tofa-accruals', 'payday-cashflow', 'deferred-revenue']);

const forms = [...document.querySelectorAll('form[data-calculator]')];
// A share link opened over this page, or gone back to, only changes the fragment, and the forms read that as they start.
// The scenario this page already holds needs no reload, which would lose the visitor's own figures.
let heldScenario = location.hash;
window.addEventListener('hashchange', () => { if (/[#&]calc=/.test(location.hash) && location.hash !== heldScenario) location.reload(); });
function inputMessage(error) {
  if (!(error instanceof Error) || error.constructor !== Error) {
    return 'Check the inputs and try again. If the problem continues, reload this page.';
  }
  if (error.message === 'decimal.InvalidOperation') return 'Enter a decimal number such as 1250.50.';
  return error.message.replace(/between (-?\d+) and (-?\d+)\.$/, (_, low, high) =>
    `between ${Number(low).toLocaleString('en-AU')} and ${Number(high).toLocaleString('en-AU')}.`);
}
function initialiseCalculators({
  calculate, fieldErrors, fbtForms, individual: { individualResult, engines },
  fhssMod, workExpensesMod, transferBalanceMod, pensionMinimumMod, governmentSuperMod,
  residencyDaysMod, lodgmentMod, dbIncomeCapMod, foreignPensionMod, scholarshipMod,
  crystallisationMod, helpIndexationMod, essDiscountMod,
}) {
  const { fhssResult } = fhssMod;
  const { workExpensesResult } = workExpensesMod;
  const { transferBalanceResult } = transferBalanceMod;
  const { pensionMinimumResult } = pensionMinimumMod;
  const { governmentSuperResult } = governmentSuperMod;
  const { residencyDaysResult } = residencyDaysMod;
  const { lodgmentRequiredResult } = lodgmentMod;
  const { dbIncomeCapResult } = dbIncomeCapMod;
  const { foreignPensionResult } = foreignPensionMod;
  const { scholarshipResult } = scholarshipMod;
  const { crystallisationResult } = crystallisationMod;
  const { helpIndexationResult } = helpIndexationMod;
  const { essDiscountResult } = essDiscountMod;
  for (const form of forms) {
    const output = form.querySelector('output');
    if (!output.textContent || output.textContent.startsWith('Calculators could not load')) output.textContent = 'Enter the inputs and calculate.';
  }
  const register = registrar(window);
  // A failed import or registration leaves the form itself untouched; the warning keeps the cause.
  if (register) import('./webmcp-core.mjs').then(async ({
    individualTaxTools, fhssTools, workExpensesTools, governmentSuperTools, pensionMinimumTools,
    transferBalanceTools, residencyDaysTools, lodgmentRequiredTools, dbIncomeCapTools, foreignPensionTools, scholarshipTools, crystallisationTools, helpIndexationTools, essDiscountTools,
  }) => {
    // Only the current page's engine is loaded. Keep the other tool getters lazy.
    const individual = engines ? individualTaxTools(engines) : {};
    const tools = new Map(Object.entries({
      ...(fhssMod.fhss ? fhssTools(fhssMod) : {}),
      ...(workExpensesMod.workExpenses ? workExpensesTools(workExpensesMod) : {}),
      ...(transferBalanceMod.transferBalance ? transferBalanceTools(transferBalanceMod) : {}),
      ...(pensionMinimumMod.pensionMinimum ? pensionMinimumTools(pensionMinimumMod) : {}),
      ...(governmentSuperMod.governmentSuperAmounts ? governmentSuperTools(governmentSuperMod) : {}),
      ...(residencyDaysMod.residencyDays ? residencyDaysTools(residencyDaysMod) : {}),
      ...(lodgmentMod.lodgmentRequired ? lodgmentRequiredTools(lodgmentMod) : {}),
      ...(dbIncomeCapMod.definedBenefitIncomeCap ? dbIncomeCapTools(dbIncomeCapMod) : {}),
      ...(foreignPensionMod.foreignPensionUpp ? foreignPensionTools(foreignPensionMod) : {}),
      ...(scholarshipMod.scholarshipExemption ? scholarshipTools(scholarshipMod) : {}),
      ...(crystallisationMod.superCrystallisation ? crystallisationTools(crystallisationMod) : {}),
      ...(helpIndexationMod.helpIndexation ? helpIndexationTools(helpIndexationMod) : {}),
      ...(essDiscountMod.essDiscount ? essDiscountTools(essDiscountMod) : {}),
    }));
    await Promise.all(forms.map(async form => {
      const kind = form.dataset.calculator;
      const tool = Object.hasOwn(individual, kind) ? Reflect.get(individual, kind)
        : tools.get(kind) ?? await (await import('./webmcp-business.mjs')).businessTool(kind, calculate);
      if (tool) await register(tool);
    }));
  }).catch(error => console.warn('WebMCP tool registration failed:', error));
  const embedded = isEmbeddedContext();
  const pageCalculators = new Set(forms.map(f => f.dataset.calculator ?? ''));
  for (const form of forms) {
    for (const fieldset of form.querySelectorAll('fieldset')) fieldset.disabled = false;
    // Submit and Save inputs validate the same way: the first invalid field
    // gets an inline message in the page's words and takes focus, instead of
    // the browser bubble that closes on the next tap.
    form.setAttribute('novalidate', '');
    form.addEventListener('input', event => {
      if (event.target.matches('input, select, textarea')) fieldErrors.clearFieldError(event.target);
      if (event.target.type === 'radio') {
        for (const radio of form.elements) {
          // A new land use can settle the error on the transfer duty buyer option.
          const settled = radio.name === event.target.name
            || (form.dataset.calculator === 'transfer-duty' && event.target.name === 'use' && radio.name === 'buyer');
          if (settled && radio.hasAttribute('aria-invalid')) fieldErrors.clearFieldError(radio);
        }
      }
    });
    fieldErrors.watchPastedNumbers(form);
    fieldErrors.showKeypads(form);
    const output = form.querySelector('output');
    // Announce a new result as a whole, in the order the sentence reads.
    output.setAttribute('aria-atomic', 'true');
    const applied = form.querySelector('.sources-applied');
    const copyStatus = document.createElement('p');
    let shownResult;
    if (applied) {
      // The buttons show and hide with the sources, so an edit that clears the
      // result also removes the ways to copy and print it.
      markPrinted(form);
      const print = document.createElement('button');
      print.type = 'button';
      print.textContent = 'Print working';
      print.addEventListener('click', () => printWorking(form));
      copyStatus.className = 'field-note';
      copyStatus.setAttribute('role', 'status');
      const copy = copyButton('Copy result', () => workingText(form, { result: shownResult,
        examples: examplesLeft().map(({ text }) => text), address: pageAddress() }), copyStatus, {
        done: 'Result copied, with this page’s address and any source links.',
        failed: 'Copying is not available here. Select the result above and copy it.',
      });
      const actions = document.createElement('div');
      actions.className = 'calc-utility-actions';
      actions.append(copy, print);
      applied.append(actions, copyStatus);
    }
    let csv = '';
    const cashDownload = form.querySelector('#download-cash');
    const csvDownload = form.querySelector('button[data-csv]');
    const value = name => typedValue(form.elements.namedItem(name));
    const money = name => aud(Number(value(name)));
    const conditionalFields = form.querySelectorAll('fieldset[data-show-field]');
    const showFields = () => {
      for (const fields of conditionalFields) {
        const visible = showsFor(fields.dataset.showValues, value(fields.dataset.showField));
        fields.hidden = !visible;
        fields.disabled = !visible;
      }
    };
    if (conditionalFields.length) {
      showFields();
      // As a number is typed, so that leaving it to press Calculate does not move the button.
      form.addEventListener('input', showFields);
      form.addEventListener('change', showFields);
    }
    // A finance schedule leaves out the field it works out, so that field cannot block a calculation.
    const solveFields = [...form.querySelectorAll('[data-solve]')];
    const markSolved = () => {
      for (const field of solveFields) field.disabled = field.dataset.solve === value('solve');
    };
    if (solveFields.length) {
      markSolved();
      form.addEventListener('change', event => { if (event.target.name === 'solve') markSolved(); });
    }

    const cashInputs = () => ({ version: 1, currency: 'AUD', startDate: value('start-date'),
      opening: value('opening'), buffer: value('buffer'), week: value('week'), amount: value('amount'), delay: value('delay'),
      weeks: Array.from({ length: 13 }, (_, i) => ({ receipts: value(`receipts-${i + 1}`), payments: value(`payments-${i + 1}`) })) });
    if (cashDownload) {
      const start = form.elements.namedItem('start-date');
      start.defaultValue = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Australia/Sydney' }).format(new Date());
      const fileStatus = form.querySelector('#cash-file-status');
      form.querySelector('#save-cash').addEventListener('click', () => {
        if (!fieldErrors.reportFirstInvalid(form)) return;
        try {
          const data = calculate.parseCashScenario(JSON.stringify(cashInputs()));
          download(JSON.stringify(data, null, 2), 'cash-forecast-inputs.json', 'application/json');
          fileStatus.textContent = 'Inputs saved. Load this file to continue the forecast later.';
        } catch (error) { fileStatus.textContent = inputMessage(error); }
      });
      form.querySelector('#load-cash').addEventListener('change', async event => {
        const file = event.target.files[0];
        if (!file) return;
        // Prevent edits while the file is read; apply only a fully validated scenario.
        // Both fieldsets lock, so a second load or a save cannot run while this file is read.
        const fieldsets = [...form.querySelectorAll('fieldset')];
        for (const fieldset of fieldsets) fieldset.disabled = true;
        fileStatus.textContent = 'Loading saved inputs…';
        try {
          if (file.size > 65536) throw new Error('Choose a scenario file under 64 KB.');
          const data = calculate.parseCashScenario(await file.text());
          for (const name of ['opening', 'buffer', 'week', 'amount', 'delay']) form.elements.namedItem(name).value = data[name]; // eslint-disable-line security/detect-object-injection -- name is one of the 5 field names in this loop
          start.value = data.startDate;
          data.weeks.forEach((row, i) => {
            form.elements.namedItem(`receipts-${i + 1}`).value = row.receipts;
            form.elements.namedItem(`payments-${i + 1}`).value = row.payments;
          });
          example.hidden = true;
          exampleCleared = false;
          invalidate();
          fileStatus.textContent = 'Inputs loaded. Calculate to refresh the results.';
        } catch (error) { fileStatus.textContent = inputMessage(error); }
        finally { for (const fieldset of fieldsets) fieldset.disabled = false; event.target.value = ''; }
      });
    }

    const example = document.createElement('span');
    example.className = 'field-note';
    example.textContent = 'Example inputs';
    example.hidden = form.dataset.edited === 'true';
    let focusResult = true;
    // After Clear all inputs, every figure is the visitor's own, even one that matches the example.
    let exampleCleared = false;
    let yearFromStorage = false;
    let zeroRefused = false;
    const invalidate = (event) => {
      if (event?.target.type === 'file') return;
      if (event) {
        example.hidden = true;
        form.querySelector('.calc-share-fallback')?.remove();
      }
      if (event && form.dataset.calculated === 'true') {
        const notice = document.createElement('strong');
        notice.textContent = 'Previous result. Inputs changed. Calculate again.';
        output.classList.add('is-stale');
        output.prepend(notice);
        delete form.dataset.calculated;
      } else if (!event && output.classList.contains('is-stale')) {
        output.classList.remove('is-stale');
        output.textContent = 'Inputs changed. Calculate again.';
      }
      if (form.dataset.calculated) {
        output.textContent = 'Inputs changed. Calculate again.';
        delete form.dataset.calculated;
      }
      // The first edit replaces the fictional example the page opens with.
      else if (output.hasAttribute('data-example')) output.textContent = 'Enter the inputs and calculate.';
      output.removeAttribute('data-example');
      if (applied) applied.hidden = true;
      copyStatus.textContent = '';
      csv = '';
      if (cashDownload) cashDownload.disabled = true;
      if (csvDownload) csvDownload.disabled = true;
      for (const table of form.querySelectorAll(RESULT_TABLES)) table.parentElement.hidden = true;
      if (CHARTED_CALCULATORS.has(form.dataset.calculator ?? '')) {
        /** @type {HTMLFormElement & { __duguidChartDirty?: boolean }} */ (form).__duguidChartDirty = true;
        form.dispatchEvent(new CustomEvent('duguid:calculator-dirty'));
      }
    };
    const emitChart = (type, detail) => {
      const cachedForm = /** @type {HTMLFormElement & { __duguidLastChartDetail?: unknown, __duguidChartDirty?: boolean }} */ (form);
      cachedForm.__duguidLastChartDetail = detail;
      cachedForm.__duguidChartDirty = false;
      form.dispatchEvent(new CustomEvent(type, { detail }));
    };
    const superProjectionInputs = () => ({ age: value('age'), retire: value('retire'), balance: value('balance'), salary: value('salary'),
      employer: value('employer'), sacrifice: value('sacrifice'), afterTax: value('after-tax'), returnRate: value('return'),
      percentFee: value('percent-fee'), adminFee: value('admin-fee'), insurance: value('insurance'), growth: value('growth'), discount: value('discount') });
    const paydayCashflowInputs = () => ({ quarter: value('quarter'), cycle: value('cycle'), firstPayday: value('first-payday'), earnings: value('earnings') });
    if (CHARTED_CALCULATORS.has(form.dataset.calculator ?? '')) {
      try {
        const calcName = form.dataset.calculator ?? '';
        let previewResult;
        let previewExtra;
        if (calcName === 'cash') {
          const weeks = Array.from({ length: 13 }, (_, i) => ({ receipts: value(`receipts-${i + 1}`), payments: value(`payments-${i + 1}`) }));
          const dates = calculate.cashWeekDates(value('start-date'));
          const r = calculate.cashForecast(value('opening'), weeks, value('buffer'), { week: value('week'), amount: value('amount'), delay: value('delay') });
          previewExtra = { rows: r.rows, dates, buffer: Number(value('buffer')) };
        } else if (calcName === 'payday-cashflow') {
          previewExtra = calculate.paydayCashflow(paydayCashflowInputs());
        } else if (calcName === 'super-projection' && engines?.superProjectionSchedule) {
          previewExtra = engines.superProjectionSchedule(superProjectionInputs());
        } else if (calcName === 'loan') {
          previewResult = calculate.financeResult(financeInput(value), aud, null);
        } else if (calcName === 'div7a-schedule') {
          previewResult = calculate.div7aScheduleResult(div7aScheduleInput(value), aud);
        } else if (calcName === 'tofa-accruals') {
          previewResult = calculate.tofaResult(value, aud);
        } else if (calcName === 'deferred-revenue') {
          previewResult = calculate.deferredRevenueResult(value, aud);
        }
        if (previewResult || previewExtra) emitChart('duguid:calculator-preview', { calculator: calcName, result: previewResult, extra: previewExtra });
      } catch {
        // Default inputs may occasionally omit optional start states; chart stays cleanly ready for submit.
      }
    }
    if (example.hidden) invalidate();
    form.addEventListener('input', invalidate);
    form.addEventListener('change', invalidate);
    if (cashDownload) cashDownload.addEventListener('click', () => {
      if (csv) download(csv, 'cash-forecast.csv', 'text/csv;charset=utf-8');
    });
    if (csvDownload) csvDownload.addEventListener('click', () => {
      if (csv) download(csv, csvDownload.dataset.csv, csvDownload.dataset.type ?? 'text/csv;charset=utf-8');
    });

    // Each table's rows: a label cell, then figures; a table the result has no rows for stays hidden.
    /** @param {Record<string, string[][]>} tables */
    const showTables = (tables) => {
      for (const table of form.querySelectorAll('table[data-results]')) {
        const rows = tables[table.dataset.results];
        if (rows) renderTableRows(table, rows);
      }
    };
    const focusOutput = () => {
      output.tabIndex = -1;
      output.focus({ preventScroll: true });
      output.scrollIntoView({ behavior: 'instant', block: 'nearest' });
      // A result taller than the window ends up aligned to its foot; its answer is at the top.
      output.querySelector('.result-row--principal')?.scrollIntoView({ behavior: 'instant', block: 'nearest' });
    };
    const markProblem = (error, fallback) => { // eslint-disable-line xss/no-mixed-html -- sets field text and focus only, never returns HTML
      const name = error?.field;
      const found = typeof name === 'string' && (form.elements.namedItem(name) || form.elements.namedItem(name.replaceAll('_', '-')));
      const control = found instanceof RadioNodeList ? [...found].find((radio) => radio.checked) ?? found[0] : found;
      if (control instanceof HTMLElement && !control.matches(':disabled')) {
        fieldErrors.showFieldError(control, inputMessage(error), false);
        const drawer = control.closest('details');
        if (drawer) drawer.open = true;
        control.focus({ preventScroll: true });
        ((control.type === 'radio' && control.closest('fieldset')) || (control.labels?.[0] ?? control)).scrollIntoView({ behavior: 'instant', block: 'nearest' });
      } else {
        fallback?.();
      }
    };
    const examplesLeft = () => exampleCleared ? [] : exampleValues(form, schema, { yearFromStorage, aud, calendarDate });
    // Names the example figures still in a form the visitor has made partly their own.
    const exampleNotice = () => {
      const left = examplesLeft();
      if (!left.length) return null;
      const texts = left.map(({ text }) => text);
      // A long list names its first 6 and keeps the rest one press away.
      const rest = texts.length > 8 ? texts.splice(6) : [];
      const notice = document.createElement('span');
      notice.className = 'example-values';
      const heading = document.createElement('strong');
      heading.textContent = 'Example values still in the form:';
      notice.append(heading, ` ${texts.join(', ')}${rest.length ? ` and ${rest.length} more` : ''}.`);
      if (rest.length) {
        const drawer = document.createElement('details');
        // Opening the list must not announce the whole result again.
        drawer.setAttribute('aria-live', 'off');
        const summary = document.createElement('summary');
        summary.textContent = `Show the other ${rest.length}`;
        drawer.append(summary, `${rest.join(', ')}.`);
        notice.append(drawer);
      }
      const zeroable = left.filter(({ canBeZero }) => canBeZero);
      if (zeroable.length && (zeroRefused || zeroable.length < left.length)) {
        const note = document.createElement('span');
        note.textContent = zeroRefused
          ? ' This calculator cannot use 0 for all of the dollar amounts, so none changed.'
          : ' Only dollar amounts that can be 0 will change.';
        notice.append(note);
      }
      if (zeroable.length && !zeroRefused) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'calc-utility-btn';
        button.textContent = 'Set these to 0';
        button.addEventListener('click', () => {
          // Read the form again: a figure edited since this result is no longer an example.
          const amounts = examplesLeft().filter(({ canBeZero }) => canBeZero).map(({ control }) => control);
          for (const control of amounts) control.value = '0';
          // Focus moves from this button, which the new result replaces, to that result.
          if (recalculate()) {
            focusOutput();
            return;
          }
          // Each amount was still its example value, so a refused 0 goes back to that.
          for (const control of amounts) control.value = control.defaultValue;
          zeroRefused = true;
          form.requestSubmit();
          zeroRefused = false;
        });
        notice.append(button);
      }
      return notice;
    };
    const showApplied = () => {
      // The panel names the rule and the figures behind this result; a
      // branch-specific line shows only for the branch that ran.
      const branch = form.elements.namedItem('inclusive')?.checked ? 'inclusive' : 'exclusive';
      for (const line of applied.querySelectorAll('[data-when]')) line.hidden = line.dataset.when !== branch;
      // A line for another year, place or choice stays on the page but out of the copy and the printout.
      for (const line of applied.querySelectorAll('[data-applies-field]')) {
        const { appliesField, appliesValues, appliesExcept } = line.dataset;
        // Two fields join as in 'nsw/construction'.
        const chosen = appliesField.split(' ').map(value).join('/');
        line.classList.toggle('not-applied', appliesExcept ? showsFor(appliesExcept, chosen) : !showsFor(appliesValues, chosen));
      }
      applied.hidden = false;
    };
    form.addEventListener('submit', event => {
      event.preventDefault();
      invalidate();
      if (!fieldErrors.reportFirstInvalid(form)) {
        emitChart('duguid:calculator-invalid', null);
        return;
      }
      try {
        const out = runCalculator(form.dataset.calculator, {
          form, calculate, fbtForms, individualResult, value, money, showTables,
          fhssResult, workExpensesResult, transferBalanceResult, pensionMinimumResult,
          governmentSuperResult, residencyDaysResult, lodgmentRequiredResult,
          dbIncomeCapResult, foreignPensionResult, scholarshipResult, crystallisationResult, helpIndexationResult, essDiscountResult,
        });
        if (out.csv !== undefined) {
          csv = out.csv;
          (out.cashCsv ? cashDownload : csvDownload).disabled = false;
        }
        // Where neither the inputs nor the rows would name the year, the form or the chosen place does.
        const period = form.querySelector('[data-period]:checked')?.dataset.period ?? form.dataset.period;
        if (period) out.result.inputs = `${period}, ${out.result.inputs}`;
        shownResult = out.result;
        renderResult(output, out.result, exampleNotice());
        form.dataset.calculated = 'true';
        if (CHARTED_CALCULATORS.has(form.dataset.calculator ?? '')) {
          const kind = form.dataset.calculator;
          let chartExtra = out.chartExtra;
          if (kind === 'payday-cashflow') chartExtra = calculate.paydayCashflow(paydayCashflowInputs());
          else if (kind === 'super-projection' && engines?.superProjectionSchedule) {
            chartExtra = engines.superProjectionSchedule(superProjectionInputs());
            showTables({ schedule: chartExtra.map((row) => [`Age ${row.age}`, aud(row.balance), aud(row.present)]) });
          }
          emitChart('duguid:calculator-result', { calculator: kind, result: out.result, extra: chartExtra });
        }
        if (applied) showApplied();
      } catch (error) {
        invalidate();
        emitChart('duguid:calculator-invalid', null);
        output.textContent = inputMessage(error);
        form.dataset.calculated = 'error';
        if (focusResult) markProblem(error, focusOutput);
        return;
      }
      if (focusResult) focusOutput();
      // An address that came with a scenario follows the result, so a copy or bookmark of it opens these figures.
      if (addressHoldsScenario()) {
        history.replaceState(history.state, '', location.pathname + location.search + new URL(pageAddress()).hash);
        heldScenario = location.hash;
      }
    });

    const schema = extractFormSchema(form);
    // Name each headed set of fields, so a screen reader can tell benefit 1 from benefit 2.
    for (const heading of form.querySelectorAll('h2')) {
      let group = heading.nextElementSibling;
      while (group?.matches('p')) group = group.nextElementSibling;
      if (group?.matches('.form-grid')) {
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', heading.textContent);
      }
    }
    const shareAddress = () => {
      const address = new URL(window.location.href);
      address.search = '';
      address.hash = buildShareFragment(schema, readFormValues(form, schema)).fragment;
      return address.toString();
    };
    const pageAddress = () => {
      if (!embedded && !cashDownload) {
        try { return shareAddress(); } catch { /* These inputs do not fit a share link, so the page's own address stands alone. */ }
      }
      return window.location.origin + window.location.pathname;
    };
    const addressHoldsScenario = () => {
      const fragment = new URLSearchParams(location.hash.slice(1));
      return !embedded && fragment.has('v') && fragment.get('calc') === schema.calculator;
    };
    const recalculate = () => {
      if (!form.checkValidity()) return false;
      focusResult = false;
      try { form.requestSubmit(); } finally { focusResult = true; }
      return form.dataset.calculated === 'true';
    };
    const restoreScenario = staged => {
      applyFormValues(form, schema, staged);
      for (const control of form.querySelectorAll('[aria-invalid]')) fieldErrors.clearFieldError(control);
      showFields();
      markSolved();
      invalidate();
      example.hidden = true;
      exampleCleared = false;
      yearFromStorage = false;
      // A field in use that the link or file does not hold needs the visitor's answer first.
      return [...readFormValues(form, schema).keys()].every(name => staged.has(name)
        || form.querySelector(`[name="${CSS.escape(name)}"]`).matches(':disabled')) && recalculate();
    };
    const sampleActions = document.createElement('div');
    sampleActions.className = 'calc-utility-actions calc-example-actions';
    sampleActions.append(example);
    for (const clear of [true, false]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'calc-utility-btn';
      button.textContent = clear ? 'Clear all inputs' : 'Reload the example';
      button.addEventListener('click', () => {
        if (addressHoldsScenario()) {
          history.replaceState(history.state, '', location.pathname + location.search);
          heldScenario = location.hash;
        }
        delete form.dataset.scenarioYearLocked;
        form.reset();
        for (const control of form.elements) {
          if (control.hasAttribute('aria-invalid')) fieldErrors.clearFieldError(control);
          if (!clear || !schema.fields.has(control.name)) continue;
          if (control.type === 'checkbox') control.checked = false;
          else if (control.type !== 'radio' && control.type !== 'select-one') {
            // A rate the page sets itself is not the visitor's to look up again.
            if (control.dataset.clearKeeps === undefined) control.value = '';
          }
          else if (form.dataset.clearKeeps && !form.dataset.clearKeeps.split(' ').includes(control.name)) {
            // These answers are facts, so the example's must not decide the result.
            control.required = true;
            if (control.type === 'radio') control.checked = false;
            else control.selectedIndex = -1;
          }
        }
        showFields();
        markSolved();
        invalidate();
        output.textContent = 'Enter the inputs and calculate.';
        example.hidden = clear;
        exampleCleared = clear;
        for (const status of form.querySelectorAll('.calc-utility-status, #cash-file-status')) status.textContent = '';
        form.querySelector('.calc-share-fallback')?.remove();
      });
      sampleActions.append(button);
    }
    form.querySelector('fieldset').append(sampleActions);
    if (!embedded) {
      const utilityBar = document.createElement('div');
      utilityBar.className = 'calc-utility-bar';
      const actionsRow = document.createElement('div');
      actionsRow.className = 'calc-utility-actions';
      const statusEl = document.createElement('p');
      statusEl.className = 'field-note calc-utility-status';
      statusEl.setAttribute('role', 'status');
      statusEl.setAttribute('aria-live', 'polite');

      if (schema.yearField) {
        // A form can hold this note already, so that adding it does not move the fields below.
        if (!form.querySelector('.calc-year-note')) {
          const yearNote = document.createElement('p');
          yearNote.className = 'field-note calc-year-note';
          yearNote.textContent = `A choice of ${schema.supportedGlobalYears.join(' or ')} carries across calculators on this device.`;
          const yearControl = form.querySelector(`[name="${CSS.escape(schema.yearField)}"]`);
          yearControl.closest(yearControl.type === 'radio' ? 'fieldset' : '.field').after(yearNote);
        }

        form.addEventListener('change', event => {
          if (event.target?.name !== schema.yearField) return;
          yearFromStorage = false;
          statusEl.textContent = '';
          const chosen = String(readFormValues(form, schema).get(schema.yearField) ?? '');
          if (schema.supportedGlobalYears.includes(chosen)) {
            delete form.dataset.scenarioYearLocked;
            writeStoredIncomeYear(getSafeLocalStorage(), chosen);
          }
        });

        window.addEventListener('storage', event => {
          if (event.key !== INCOME_YEAR_STORAGE_KEY || !event.newValue) return;
          if (!schema.supportedGlobalYears.includes(event.newValue)) return;
          // An explicitly loaded historical scenario must not silently change on cross-tab events.
          if (form.dataset.scenarioYearLocked === 'true') return;
          if (value(schema.yearField) === event.newValue) return;
          applyFormValues(form, schema, new Map([[schema.yearField, event.newValue]]));
          yearFromStorage = true;
          if (conditionalFields.length) showFields();
          example.hidden = true;
          if (form.dataset.calculated === 'true' && form.checkValidity()) recalculate();
          else invalidate();
          statusEl.textContent = `Income year updated to ${event.newValue} from another tab.`;
        });
      }

      /** @type {HTMLInputElement | null} */
      let shareFallbackInput = null;
      const showShareFallback = (urlText, note) => {
        if (!shareFallbackInput?.isConnected) {
          shareFallbackInput = document.createElement('input');
          shareFallbackInput.type = 'text';
          shareFallbackInput.readOnly = true;
          shareFallbackInput.className = 'calc-share-fallback';
          shareFallbackInput.setAttribute('aria-label', 'Share link');
          shareFallbackInput.addEventListener('focus', () => shareFallbackInput?.select());
          statusEl.after(shareFallbackInput);
        }
        shareFallbackInput.value = urlText;
        shareFallbackInput.hidden = false;
        statusEl.textContent = `Clipboard unavailable. Copy the share link below.${note}`;
        shareFallbackInput.focus();
        shareFallbackInput.select();
      };

      const excluded = new Set([...schema.fields.values()].filter(spec => !spec.shareable).map(spec => spec.label || spec.name));
      const note = excluded.size ? ` Links and files omit ${[...excluded].join(', ')}. Check these inputs before calculating.` : '';
      if (!cashDownload) {
        const showProblem = error => {
          statusEl.textContent = inputMessage(error);
          markProblem(error);
        };
        const shareBtn = document.createElement('button');
        shareBtn.type = 'button';
        shareBtn.className = 'calc-utility-btn';
        shareBtn.textContent = 'Copy share link';
        shareBtn.addEventListener('click', async () => {
          if (!fieldErrors.reportFirstInvalid(form)) return;
          try {
            const urlText = shareAddress();
            if (navigator.clipboard?.writeText) {
              try {
                await navigator.clipboard.writeText(urlText);
                if (shareFallbackInput) shareFallbackInput.hidden = true;
                statusEl.textContent = `Share link copied. Client inputs stay in the link fragment and are not sent to a server.${note}`;
              } catch {
                showShareFallback(urlText, note);
              }
            } else {
              showShareFallback(urlText, note);
            }
          } catch (error) {
            showProblem(error);
          }
        });

        const exportBtn = document.createElement('button');
        exportBtn.type = 'button';
        exportBtn.className = 'calc-utility-btn';
        exportBtn.textContent = 'Export JSON';
        exportBtn.addEventListener('click', () => {
          if (!fieldErrors.reportFirstInvalid(form)) return;
          try {
            const { json } = buildScenarioJson(schema, readFormValues(form, schema));
            download(json, `${schema.calculator}-scenario.json`, 'application/json');
            statusEl.textContent = `Scenario exported as JSON.${note}`;
          } catch (error) {
            showProblem(error);
          }
        });

        const importLabel = document.createElement('label');
        importLabel.className = 'calc-utility-btn calc-utility-file';
        importLabel.textContent = 'Import JSON';
        const importInput = document.createElement('input');
        importInput.type = 'file';
        importInput.accept = '.json,application/json';
        importInput.className = 'visually-hidden';
        importInput.addEventListener('change', async event => {
          const file = event.target.files?.[0];
          if (!file) return;
          try {
            if (file.size > MAX_JSON_BYTES) throw new Error('Choose a scenario file under 64 KB.');
            const staged = parseScenarioJson(schema, await file.text());
            // A field the file leaves out, such as one added since it was saved, goes back to how the page opens.
            form.reset();
            form.querySelector('.calc-share-fallback')?.remove();
            delete form.dataset.scenarioYearLocked;
            const calculated = restoreScenario(staged);
            if (schema.yearField && staged.has(schema.yearField)) form.dataset.scenarioYearLocked = 'true';
            statusEl.textContent = calculated ? 'Scenario loaded and calculated.' : `Scenario loaded. Check the inputs and calculate.${note}`;
          } catch (error) {
            statusEl.textContent = inputMessage(error);
          } finally {
            event.target.value = '';
          }
        });
        importLabel.append(importInput);
        actionsRow.append(shareBtn, exportBtn, importLabel);
      }

      if (actionsRow.childElementCount > 0) {
        utilityBar.append(actionsRow, statusEl);
        // The style sheet holds the bar's space at the foot of the form, below a download button.
        (csvDownload ?? output).after(utilityBar);
      }

      // Deterministic initialisation precedence:
      // 1. Valid explicit fragment share year (if supplied)
      // 2. Supported persisted localStorage income year (when multi-year)
      // 3. Calculator default
      let yearLoadedFromFragment = false;
      if (!cashDownload && window.location.hash) {
        const hashParams = new URLSearchParams(window.location.hash.slice(1));
        const targetCalc = hashParams.get('calc');
        const forThisForm = targetCalc === schema.calculator
          || (targetCalc !== null && !pageCalculators.has(targetCalc) && form === forms[0]);
        if (forThisForm) {
          try {
            const staged = parseShareFragment(schema, window.location.hash, readFormValues(form, schema));
            if (staged) {
              const calculated = restoreScenario(staged);
              if (schema.yearField && staged.has(schema.yearField)) {
                form.dataset.scenarioYearLocked = 'true';
                yearLoadedFromFragment = true;
              }
              statusEl.textContent = calculated ? 'Shared scenario loaded and calculated.' : `Shared scenario loaded. Check the inputs and calculate.${note}`;
            }
          } catch (error) {
            // The example's result must not pass for the figures the link was to bring.
            invalidate();
            output.textContent = `This shared link could not be opened. ${inputMessage(error)}`;
            statusEl.textContent = inputMessage(error);
          }
        }
      }

      if (schema.yearField && !yearLoadedFromFragment) {
        const defaultYear = String(schema.fields.get(schema.yearField)?.defaultValue ?? '');
        const storedYear = form.dataset.edited === 'true' ? value(schema.yearField) : readStoredIncomeYear(getSafeLocalStorage());
        const resolved = resolveIncomeYear({
          supportedYears: schema.supportedGlobalYears,
          storedYear,
          defaultYear,
          embedded,
        });
        if (resolved.source === 'storage' && resolved.year !== defaultYear) {
          if (!statusEl.textContent) statusEl.textContent = `Using the income year saved on this device (${resolved.year}).`;
          yearFromStorage = form.dataset.edited !== 'true';
          applyFormValues(form, schema, new Map([[schema.yearField, resolved.year]]));
          if (conditionalFields.length) showFields();
          invalidate();
        }
      }
    }
  }
}

function renderTableRows(table, rows, hideWhenEmpty = false) {
  table.tBodies[0].replaceChildren(...rows.map(cells => {
    const tr = document.createElement('tr');
    tr.append(...cells.map((text, i) => Object.assign(document.createElement(i ? 'td' : 'th'), { textContent: text }, i ? {} : { scope: 'row' })));
    return tr;
  }));
  table.parentElement.hidden = hideWhenEmpty ? !rows.length : false;
}

const DUTY_RULES = new Map([
  ['excess-rounded-up-to-100', (plus, rate, over) => `${plus}$${Number(rate).toFixed(2)} for every $100, or part of $100, over ${over}`],
  ['excess', (plus, rate, over) => `${plus}${rate}% of the value over ${over}`],
  ['whole-value', (_plus, rate) => `${rate}% of the whole value`],
  ['nt-formula', () => '(0.06571441 × V × V) + 15V, where V is the value ÷ 1,000'],
]);

const PCG_ZONES = new Map([
  ['green', 'Green: low risk'],
  ['amber', 'Amber: moderate risk'],
  ['red', 'Red: high risk'],
]);

const OBJECTION_KINDS = new Map([
  ['assessment', 'income tax assessment'],
  ['amended', 'amended income tax assessment'],
  ['fbt', 'FBT assessment'],
  ['amended-fbt', 'amended FBT assessment'],
  ['other', 'other decision'],
]);

const BODY_NAME_MAP = new Map(Object.entries(BODY_NAMES));

function transferDutyHandler({ form, calculate, value, money, showTables }) {
  // The chosen jurisdiction's radio carries its rows of the site's rate table:
  // over,to,base,rate,rule for each bracket, separated by semicolons.
  const place = form.querySelector('input[name="jurisdiction"]:checked');
  const scale = place.dataset.scale.split(';').map(row => row.split(','));
  const use = value('use');
  const home = value('buyer');
  const r = calculate.landTransferDuty(value('value'), scale, place.value, use, home);
  const [over, , base, rate, named] = r.scale.at(r.bracket);
  const toDollar = named.endsWith('-to-dollar');
  const rule = toDollar ? named.slice(0, -'-to-dollar'.length) : named;
  const whole = text => `$${Number(text).toLocaleString('en-AU')}`;
  const plus = Number(base) ? `${whole(base)} plus ` : '';
  let ruleText = DUTY_RULES.get(rule)(plus, rate, whole(over));
  if (rule !== 'nt-formula' && Number(rate) === 0) ruleText = Number(base) ? `a fixed ${whole(base)}` : 'nil';
  if (toDollar) ruleText += ', to the nearest whole dollar (50 cents down)';
  const result = { inputs: `${place.dataset.name}, dutiable value ${money('value')}`, principal: 0,
    rows: [[r.label, aud(r.duty)], ['Rate applied', ruleText]], note: r.note };
  let individual = r.duty;
  if (home !== 'general') {
    const f = calculate.firstHomeDuty(value('value'), scale, place.value, home);
    individual = f.duty;
    result.inputs += `, eligible first home buyer, ${home} home`;
    result.rows.unshift(['Duty for an eligible first home buyer',
      f.concession ? aud(f.duty) : 'none for this home, so general duty applies']);
  }
  showTables({ buyers: calculate.buyerDutyRows({ place: place.value, value: value('value'), use, general: r.duty, individual },
    name => form.elements.namedItem(name).checked, aud) });
  return { result };
}

function fbtCarHandler({ form, calculate, fbtForms, value, money, showTables }) {
  // The gross-up type comes from the checked option and the year's days and FBT rate from
  // the form; the Node tests bind them to the site's FBT rate table.
  const type = form.querySelector('input[name="type"]:checked');
  const operating = value('method') === 'operating';
  const reduced = value('reduced') === 'yes';
  const year = { days: form.dataset.yearDays, type: type.value, fbtRate: form.dataset.fbtRate };
  // A nil cost price makes the statutory value nil, so it would always seem to win the comparison.
  if (operating && Number(value('cost')) === 0) throw Object.assign(new Error('Enter the car’s cost price to compare both methods.'), { field: 'cost' });
  const r = calculate.fbtCar({ method: value('method'), cost: value('cost'), accessories: value('accessories'), reduced,
    days: value('days'), costs: value('costs'), businessUse: value('business-use'), contribution: value('contribution') }, year);
  // An exempt electric car's taxable value is nil (s 8A); its value before the exemption is still reportable.
  const ev = fbtForms.fbtEvResult(form, calculate, { aud, value, money });
  const exempt = ev?.exempt === true;
  const compared = operating ? calculate.fbtCarComparison(r, year, exempt, aud) : null;
  if (compared) showTables({ methods: compared.rows });
  const result = { inputs: `${operating ? 'both methods compared' : 'statutory formula'}, cost price ${money('cost')}, later non-business accessories ${money('accessories')}, `
    + `first held ${reduced ? 'before' : 'on or after'} 1 April 2022, ${count(value('days'), 'day')} of ${form.dataset.yearDays} available for private use, `
    + `${operating ? `operating costs ${money('costs')} at ${value('business-use')}% business use, ` : ''}employee contributions ${money('contribution')}, Type ${type.value} gross-up`
    + `${ev ? `, ${ev.inputs}` : ''}`,
  rows: [...(ev?.rows ?? []), ['Base value', aud(r.baseValue)], ['Statutory formula taxable value', aud(r.statutory)],
    ...(compared ? [['Operating cost taxable value', aud(r.operating)],
      ...compared.rows.map(([name, , fbt]) => [`${name} FBT`, fbt]), ['Method that applies', compared.applies]] : []),
    ...(exempt ? [['Taxable value before the exemption, for reporting', aud(r.taxableValue)]] : []),
    ['Taxable value', aud(exempt ? 0 : r.taxableValue)], ['Grossed-up taxable value', aud(exempt ? 0 : r.grossedUp)],
    [`FBT at ${form.dataset.fbtRate}%`, aud(exempt ? 0 : r.fbt)]],
  note: [exempt && fbtForms.EV_EXEMPT_NOTE, compared && (r.statutory < r.operating
    ? 'The statutory formula value is lower, so it applies under subsection 10(5)'
    : 'The operating cost value applies only if the employer elects that method, and without log book and odometer '
      + 'records the business use percentage is nil')].filter(Boolean).join('. ') || undefined };
  result.principal = result.rows.length - 1;
  return { result };
}

function pcgRiskHandler({ calculate, value, money }) {
  const all = value('factor3') === 'yes';
  const r = calculate.pcgRisk({ gateway1: value('gateway1') === 'yes', gateway2: value('gateway2') === 'yes',
    entitlement: value('entitlement'), returned: value('returned'), tax: value('tax'), factor3: all,
    remuneration: value('remuneration'), benchmark: value('benchmark') });
  const zone = PCG_ZONES.get(r.zone);
  const scored = (share, score) => `${percent(share)}, score ${score}`;
  const factor3Text = all ? `remuneration ${money('remuneration')} against a commercial benchmark of ${money('benchmark')}, all 3 factors` : 'factors 1 and 2';
  const result = { inputs: `gateways 1 and 2 passed, profit entitlement ${money('entitlement')}, returned by the IPP ${money('returned')}, `
    + `${r.total === null ? 'the whole entitlement' : `tax on that firm income ${money('tax')}, ${factor3Text}`}`,
  rows: r.total === null ? [['Factor 1: profit entitlement returned by the IPP', scored(r.returned, r.factor1)], ['Risk zone', zone]] : [
    ['Factor 1: profit entitlement returned by the IPP', scored(r.returned, r.factor1)],
    ['Factor 2: total effective tax rate', scored(r.taxRate, r.factor2)],
    ...(all ? [['Factor 3: remuneration as a share of the benchmark', scored(r.benchmarkShare, r.factor3)]] : []),
    ['Aggregate score', String(r.total)], ['Risk zone', zone]],
  note: r.total === null ? 'The IPP returns the whole entitlement, so paragraph 81 makes the arrangement low risk with no other factor scored' : undefined };
  result.principal = result.rows.length - 1;
  return { result };
}

function vehicleClassHandler({ form, calculate, value, money }) {
  // The year's car limit and LCT thresholds come from the checked option; the Node
  // tests bind them to the car limit table and the ATO's LCT thresholds.
  const year = form.querySelector('input[name="year"]:checked').dataset;
  const f = Object.fromEntries(['body', 'seats', 'gvm', 'kerb', 'payload', 'accessories', 'modified', 'cost', 'credit', 'fuel', 'use']
    .map(name => [name, value(name)]));
  const r = calculate.vehicleClass(f, { carLimit: year.carLimit, fuelEfficientThreshold: year.fuelEfficient,
    otherThreshold: year.other });
  const notes = [
    ...(f.modified === 'plated' ? ['A modification after manufacture does not change the designed load, but a permanent one can change '
      + 'the design purpose (MT 2033), which this page does not judge'] : []),
    ...(r.luxury === 'commercial' && f.body !== 'van' ? ['LCTD 2023/1’s simplified method assumes the ute is a goods vehicle '
      + 'under the Australian Design Rules (paragraph 57)'] : []),
    ...(r.exempt && r.belowThreshold ? ['PCG 2018/3 can also apply, as the price is below the luxury car tax threshold '
      + '(paragraph 6(c)); its other conditions are yours to check'] : [])];
  const weights = [
    Number(f.kerb) ? `kerb weight ${kg(f.kerb)}, ` : '',
    Number(f.payload) ? `payload ${kg(f.payload)}, ` : '',
    Number(f.accessories) ? `accessories at supply ${kg(f.accessories)}, ` : '',
  ].join('');
  return { result: { inputs: `${BODY_NAME_MAP.get(f.body)}, ${count(f.seats, 'seat')}, gross vehicle mass ${kg(f.gvm)}, ${weights}`
    + `${f.modified === 'no' ? 'not modified' : 'modified, manufacturer’s figures'}, ${value('year')}, price ${money('cost')}, `
    + `${f.credit === 'full' ? 'full GST credit' : 'no GST credit'}, `
    + `${f.fuel === 'efficient' ? '3.5 litres per 100 km or less' : 'more than 3.5 litres per 100 km'}, `
    + `private use ${f.use === 'limited' ? 'limited as you state' : 'more than limited'}`,
  principal: 1, rows: vehicleRows(r, f, year, aud), note: notes.length ? notes.join('. ') : undefined } };
}

function landTaxRuleText([, base, rate, over, rule], fixed) {
  const dollars = text => `$${Number(text).toLocaleString('en-AU', { minimumFractionDigits: Number(text) % 1 ? 2 : 0 })}`;
  const plus = Number(base) ? `${dollars(base)} plus ` : '';
  const overPart = Number(over) ? ` over ${dollars(over)}` : '';
  let ruleText = rule === 'excess' ? `${plus}${rate}% of the value${overPart}`
    : `${plus}$${Number(rate).toFixed(2)} for every $100, or part of $100, over ${dollars(over)}`;
  if (Number(rate) === 0) ruleText = Number(base) ? `a fixed ${dollars(base)}` : 'nil';
  return Number(fixed) ? `the ${dollars(fixed)} fixed charge plus ${ruleText}` : ruleText;
}

function landTaxHandler({ form, calculate, value, money }) {
  // The chosen jurisdiction's radio carries its scales, from,base,rate,over,rule for each
  // band separated by semicolons, and the ACT's radio its fixed charge.
  const place = form.querySelector('input[name="jurisdiction"]:checked');
  const trust = form.querySelector('input[name="owner"]:checked').value === 'trust';
  const foreign = form.querySelector('input[name="foreign"]:checked').value === 'yes';
  const metro = form.elements.namedItem('metro').checked;
  const fixed = place.dataset.fixed ?? '0';
  const r = calculate.landTaxYear(value('value'), place.dataset,
    { trust, foreign, surchargeValue: value('surcharge-value'), metro });
  const rows = [['Land tax for the year', aud(r.tax)], ['Rate applied', landTaxRuleText(r.band, fixed)]];
  if (foreign) rows.push(['Foreign or absentee owner surcharge', aud(r.surcharge)]);
  if (metro) rows.push(['Metropolitan region improvement tax', aud(r.mrit)]);
  if (foreign || metro) rows.push(['Total for the year', aud(r.total)]);
  const separate = foreign && place.dataset.surchargeBase === 'separate';
  const result = { inputs: `${place.dataset.name}${trust ? ', trust rates' : ''}${foreign ? ', foreign or absentee owner' : ''}, `
    + `total taxable land value ${money('value')}${separate ? `, surcharge value ${money('surcharge-value')}` : ''}`
    + `${metro ? ', all in the Perth metropolitan region' : ''}`, principal: rows.length > 2 ? rows.length - 1 : 0, rows };
  if (place.value === 'AU-SA' && r.tax > 0 && r.tax < 20) {
    result.note = 'RevenueSA issues no land tax assessment where the calculated land tax is under $20';
  }
  return { result };
}

function cashHandler({ form, calculate, value, money }) {
  const weeks = Array.from({ length: 13 }, (_, i) => ({ receipts: value(`receipts-${i + 1}`), payments: value(`payments-${i + 1}`) }));
  const dates = calculate.cashWeekDates(value('start-date'));
  const r = calculate.cashForecast(value('opening'), weeks, value('buffer'), { week: value('week'), amount: value('amount'), delay: value('delay') });
  const result = { inputs: `week 1 from ${calendarDate(value('start-date'))}, opening cash ${money('opening')}, buffer ${money('buffer')}, receipt of ${money('amount')} in week ${value('week')} delayed ${count(value('delay'), 'week')}`,
    rows: [['Closing cash', aud(r.closing)], ['Lowest opening or weekly closing balance', aud(r.minimum)], ['Funding gap to the buffer', aud(r.funding)], ['Receipts deferred beyond week 13', aud(r.deferred)]] };
  const tableRows = r.rows.map(row => {
    const span = dates.at(row.week - 1);
    return [String(row.week), `${calendarDate(span.start)} to ${calendarDate(span.end)}`, aud(row.opening), aud(row.receipts), aud(row.payments), aud(row.closing)];
  });
  renderTableRows(form.querySelector('#cash-results'), tableRows);
  const csv = ['Currency,AUD', 'Planning estimate; weekly totals may hide daily shortages',
    `First day of week 1,${value('start-date')}`,
    `Opening cash,${value('opening')}`, `Minimum cash buffer,${value('buffer')}`,
    `Original receipt week,${value('week')}`, `Receipt delayed,${value('amount')}`,
    `Delay in weeks,${value('delay')}`, `Deferred beyond week 13,${r.deferred.toFixed(2)}`,
    `Funding gap,${r.funding.toFixed(2)}`, '', 'Week,Start date,End date,Opening,Receipts,Payments,Closing',
    ...r.rows.map(row => {
      const span = dates.at(row.week - 1);
      return [row.week, span.start, span.end, row.opening.toFixed(2), row.receipts.toFixed(2), row.payments.toFixed(2), row.closing.toFixed(2)].join(',');
    })].join('\r\n');
  return { result, csv, cashCsv: true, chartExtra: { rows: r.rows, dates, buffer: Number(value('buffer')) } };
}

function objectionDeadlineHandler({ calculate, value }) {
  const decision = value('decision');
  const income = decision === 'assessment' || decision === 'amended';
  const amended = decision === 'amended' || decision === 'amended-fbt';
  const years = income && value('group') === '2' ? 2 : 4;
  const r = calculate.objectionDeadline(decision, value('group'), value('notice'), value('first'), value('amended'));
  const kind = OBJECTION_KINDS.get(decision);
  const groupText = years === 2 ? 'item 1, 2, 3 or 3A applies (2 years)' : 'no item 1, 2, 3 or 3A (4 years)';
  const amendedLabel = years === 2 ? 'notice of the assessment amended' : 'the first assessment’s notice';
  const result = { inputs: `${kind}, ${income ? `${groupText}, ` : ''}`
    + `notice given ${longDate(value('notice'))}${amended ? `, notice of the assessment amended given ${longDate(value('amended'))}, `
      + `first assessment’s notice given ${longDate(value('first'))}` : ''}`,
  rows: [...(amended ? [['60 days after the amended notice', dayAndDate(r.amendedEnds)],
    [`${years} years after ${amendedLabel}`, dayAndDate(r.originalEnds)]] : []),
    [`Period ends, ${r.rule}`, dayAndDate(r.periodEnds)],
    ['Last day to lodge, under subsection 36(2) of the Acts Interpretation Act 1901', dayAndDate(r.lastDay)]],
  note: 'If that day is a public holiday where the objection is lodged, or the office is closed all day, it may be lodged on the next day that is not a Saturday, Sunday or holiday. '
    + 'After the last day, an objection needs a written request under subsection 14ZW(2), which the Commissioner decides under section 14ZX' };
  result.principal = result.rows.length - 1;
  return { result };
}

function paygInstalmentsHandler({ calculate, value, money }) {
  const method = value('method');
  const r = calculate.paygInstalment({ method, notified: value('notified'), instalment: value('instalment'),
    estimatedTax: value('estimated-tax'), earlier: value('earlier'), credits: value('credits'), income: value('income'),
    rate: value('rate'), estimatedIncome: value('estimated-income'), earlierIncome: value('earlier-income'),
    previousRate: value('previous-rate') });
  const earlier = `earlier instalments ${money('earlier')} less ${method === 'varied-amount' ? 'earlier credits' : 'credits claimed'} ${money('credits')}`;
  const credit = ['Credit to claim at 5B, whole dollars', aud(r.credit)];
  if (method === 'amount') {
    return { result: { inputs: `instalment amount (option 1), ${money('notified')} at T7`, principal: 0,
      rows: [['Instalment at 5A, whole dollars', aud(r.instalment)]],
      note: 'For 2026-27 the amount the ATO notifies includes its GDP adjustment of 5%' } };
  }
  if (method === 'varied-amount') {
    return { result: { inputs: `varied instalment amount (option 1), instalment ${value('instalment')} of the income year, `
      + `estimated tax ${money('estimated-tax')} at T8, ${earlier}`, principal: 2,
    rows: [[`${Number(value('instalment')) * 25}% of estimated tax`, aud(r.due)], ['Varied amount', aud(r.amount)],
      ['Varied amount at T9 and 5A, whole dollars', aud(r.instalment)], credit] } };
  }
  if (method === 'rate') {
    return { result: { inputs: `instalment rate (option 2), instalment income ${money('income')} at T1, instalment rate ${value('rate')}% at T2`,
      principal: 1, rows: [['T1 × T2', aud(r.amount)], ['Instalment at T11 and 5A, whole dollars', aud(r.instalment)]] } };
  }
  return { result: { inputs: `varied instalment rate (option 2), estimated tax ${money('estimated-tax')} on estimated instalment income `
    + `${money('estimated-income')} for the year, instalment income ${money('income')} at T1, previous quarter’s rate ${value('previous-rate')}%, `
    + `${earlier}, on earlier instalment income ${money('earlier-income')}`, principal: 2,
  rows: [['Varied rate at T3', `${r.instalmentRate.toFixed(2)}%`], ['T1 × T3', aud(r.amount)],
    ['Instalment at T11 and 5A, whole dollars', aud(r.instalment)], credit],
  note: 'A credit applies only when the varied rate is lower than the rate used for the previous quarter' } };
}

function foreignSurchargeHandler({ form, calculate, value }) {
  // Each jurisdiction's radio carries its general transfer duty scale, as the transfer duty page's does.
  const place = form.querySelector('input[name="jurisdiction"]:checked');
  const use = value('use');
  const generals = Object.fromEntries([...form.querySelectorAll('input[name="jurisdiction"]')].map(radio => [radio.value,
    use === 'residential' ? calculate.transferDuty(value('value'), radio.dataset.scale.split(';').map(row => row.split(','))).duty : null]));
  const yes = name => value(name) === 'yes';
  const ownership = value('firb-ownership');
  const result = calculate.foreignSurchargeResult({ type: value('buyer'), status: value('status'), daysBefore: value('days-before'),
    daysDecember: value('days-december'), nzResident: yes('nz-resident'), resides: yes('resides'), absent: yes('absent'), home: yes('home'),
    overseas: yes('overseas'), largest: value('largest'), combined: value('combined'), absentee: value('absentee'), capital: value('capital'), amendable: yes('amendable'),
    control: yes('control'), named: yes('named'), defaults: value('defaults'), exemption: yes('exemption') },
  { place: place.value, use, value: value('value'), share: value('share'), land: value('land') }, generals,
  { kind: value('firb'), consideration: value('firb-consideration'), ownership,
    interest: ownership === 'tenant-in-common' ? value('firb-interest') : undefined }, aud);
  // The comparison table: a label cell, then figures; it stays hidden when the result leaves it out.
  const table = form.querySelector('table[data-results="places"]');
  if (result.tables.places) renderTableRows(table, result.tables.places);
  return { result };
}

const SIMPLE_VALUE_AUD = new Map([
  ['cgt-concessions', (c, v, a) => c.cgtConcessionsResult(v, a)],
  ['sgc-payday', (c, v, a) => c.sgcPaydayResult(v, a)],
  ['payday-cashflow', (c, v, a) => c.paydayCashflowResult(v, a)],
  ['long-service-leave', (c, v, a) => c.longServiceLeaveResult(v, a)],
  ['depreciation-pools', (c, v, a) => c.depreciationPoolsResult(v, a)],
  ['casual-overtime', (c, v, a) => c.casualOvertimeResult(v, a)],
  ['leave-provisions', (c, v, a) => c.leaveProvisionsResult(v, a)],
  ['instant-asset-write-off', (c, v, a) => c.instantAssetWriteOffResult(v, a)],
  ['rd-tax-offset', (c, v, a) => c.rdTaxOffsetResult(v, a)],
  ['blackhole-expenditure', (c, v, a) => c.blackholeResult(v, a)],
  ['fbt-return', (c, v, a) => c.fbtReturnResult(v, a)],
  ['fbt-instalment', (c, v, a) => c.fbtInstalmentResult(v, a)],
  ['contractor-employee', (c, v, a) => c.contractorEmployeeResult(v, a)],
  ['fuel-tax-credits', (c, v, a) => c.fuelTaxCreditsResult(v, a)],
  ['super-benefit-tax', (c, v, a) => c.superBenefitTaxResult(v, a)],
  ['luxury-car-tax', (c, v, a) => c.luxuryCarTaxResult(v, a)],
  ['unused-leave', (c, v, a) => c.unusedLeaveResult(v, a)],
  ['workers-compensation', (c, v, a) => c.workersCompensationResult(v, a)],
  ['smsf-tax', (c, v, a) => c.smsfTaxResult(v, a)],
  ['trading-stock', (c, v, a) => c.tradingStockResult(v, a)],
  ['prepayments', (c, v, a) => c.prepaymentsResult(v, a)],
  ['alcohol-excise', (c, v, a) => c.alcoholExciseResult(v, a)],
  ['asic-fees', (c, v, a) => c.asicFeesResult(v, a)],
  ['payroll-tax-group', (c, v, a) => c.payrollGroupResult(v, a)],
  ['payroll-tax-monthly', (c, v, a) => c.payrollMonthlyResult(v, a)],
  ['payroll-tax-reconcile', (c, v, a) => c.payrollTaxReconcileResult(v, a)],
  ['crypto-cgt', (c, v, a) => c.cryptoCgtResult(v, a)],
  ['book-to-tax', (c, v, a) => c.bookToTaxResult(v, a)],
  ['foreign-resident-withholding', (c, v, a) => c.frcgwResult(v, a)],
  ['partnership-net-income', (c, v, a) => c.partnershipResult(v, a)],
  ['non-resident-withholding', (c, v, a) => c.nrwResult(v, a)],
  ['motor-vehicle-duty', (c, v, a) => c.motorVehicleDutyResult(v, a)],
  ['insurance-duty', (c, v, a) => c.insuranceDutyResult(v, a)],
  ['vic-property-taxes', (c, v, a) => c.vicPropertyResult(v, a)],
  ['portable-lsl-levy', (c, v, a) => c.plslResult(v, a)],
  ['esic', (c, v, a) => c.esicResult(v, a)],
  ['residential-vacancy-fee', (c, v, a) => c.rvfResult(v, a)],
  ['cgt-parcels', (c, v, a) => c.cgtParcelsResult(v, a)],
]);

const TABLE_VALUE_AUD = new Map([
  ['borrowing-expenses', (c, v, a) => c.borrowingResult(v, a)],
  ['rental-property', (c, v, a) => c.rentalPropertyResult(v, a)],
  ['wine-equalisation-tax', (c, v, a) => c.wineEqualisationTaxResult(v, a)],
  ['gst-adjustments', (c, v, a) => c.gstAdjustmentsResult(v, a)],
  ['deferred-tax', (c, v, a) => c.deferredTaxResult(v, a)],
  ['trust-streaming', (c, v, a) => c.trustStreamingResult(v, a)],
  ['ato-penalties-interest', (c, v, a) => c.atoPenaltiesInterestResult(v, a)],
  ['consolidation-eliminations', (c, v, a) => c.consolidationResult(v, a)],
  ['gst-food-retailer', (c, v, a) => c.gstFoodResult(v, a)],
  ['thin-capitalisation', (c, v, a) => c.thinCapitalisationResult(v, a)],
  ['thin-capitalisation-financial-adi', (c, v, a) => c.thinCapitalisationFinancialAdiResult(v, a)],
  ['debt-forgiveness', (c, v, a) => c.debtForgivenessResult(v, a)],
  ['tourist-refund', (c, v, a) => c.touristRefundResult(v, a)],
  ['age-pension', (c, v, a) => c.agePensionResult(v, a)],
  ['jobseeker-payment', (c, v, a) => c.jobseekerResult(v, a)],
  ['rent-assistance', (c, v, a) => c.rentAssistanceResult(v, a)],
  ['ftb-part-b', (c, v, a) => c.ftbPartBResult(v, a)],
  ['help-to-buy', (c, v, a) => c.helpToBuyResult(v, a)],
  ['home-guarantee', (c, v, a) => c.homeGuaranteeResult(v, a)],
  ['gst-corrections', (c, v, a) => c.gstCorrectionsResult(v, a)],
  ['smsf-member-allocation', (c, v, a) => c.smsfMemberAllocationResult(v, a)],
  ['tofa-accruals', (c, v, a) => c.tofaResult(v, a)],
  ['deferred-revenue', (c, v, a) => c.deferredRevenueResult(v, a)],
  ['impairment-test', (c, v, a) => c.impairmentTestResult(v, a)],
]);

/** The loan and lease engine's input from the form. @param {(name: string) => string} value */
function financeInput(value) {
  return { solve: value('solve'), amount: value('amount'), rate: value('rate'), payments: value('payments'),
    payment: value('payment'), balloon: value('balloon'), balloonKind: value('balloon-kind'), frequency: value('frequency'),
    timing: value('timing'), start: value('start') };
}

/** The Division 7A schedule engine's input from the form. @param {(name: string) => string} value */
function div7aScheduleInput(value) {
  const yes = (/** @type {string} */ name) => value(name) === 'yes';
  return { made: value('made'), amount: value('amount'), term: value('term'),
    assumedRate: value('assumed-rate'), repayments: value('repayments'), marginalRate: value('marginal-rate'),
    franking: value('franking'), lodgment: yes('lodgment'), refinanced: yes('refinanced'), interposed: yes('interposed') };
}

function financeHandler({ form, calculate, value, showTables }) {
  const kind = form.dataset.calculator;
  const result = kind === 'lease' ? calculate.leaseResult(value, aud)
    : calculate.financeResult(financeInput(value), aud, kind === 'loan' ? null : value('agreement'));
  showTables(result.tables);
  return { result, csv: result.csv };
}

const CUSTOM_HANDLERS = new Map([
  ['gst', ({ form, calculate, value, money }) => {
    const inclusive = form.elements.namedItem('inclusive').checked;
    const r = calculate.gst(value('amount'), inclusive);
    return { result: { inputs: `amount ${money('amount')}, ${inclusive ? 'includes' : 'excludes'} GST`, principal: 1,
      rows: [['Excluding GST', aud(r.net)], ['GST', aud(r.gst)], ['Including GST', aud(r.gross)]] } };
  }],
  ['business-use', ({ calculate, value, money }) => ({ result: { inputs: `eligible cost ${money('cost')}, business use ${value('percent')}%`, principal: 0,
    rows: [['Business-use share', aud(calculate.businessUse(value('cost'), value('percent')).share)]] } })],
  ['margin', ({ calculate, value, money }) => {
    const r = calculate.margin(value('sales'), value('cost'));
    return { result: { inputs: `sales ${money('sales')}, direct cost ${money('cost')}`,
      rows: [['Gross profit', aud(r.profit)], ['Margin', percent(r.margin)], ['Markup', percent(r.markup)]] } };
  }],
  ['break-even', ({ calculate, value, money }) => {
    const r = calculate.breakEven(value('fixed'), value('price'), value('variable'));
    return { result: { inputs: `fixed costs ${money('fixed')}, selling price ${money('price')} per unit, variable cost ${money('variable')} per unit`, principal: 1,
      rows: [['Contribution per unit', aud(r.contribution)], ['Break-even', `${r.units.toLocaleString('en-AU')} whole units, or ${aud(r.sales)} in sales`]] } };
  }],
  ['hourly', ({ calculate, value, money }) => ({ result: { inputs: `annual costs ${money('cost')}, target profit ${money('profit')}, ${count(value('hours'), 'billable hour')}`, principal: 0,
    rows: [['Required hourly rate before GST', aud(calculate.hourlyRate(value('cost'), value('profit'), value('hours')).rate)]] } })],
  ['fixed-fee', ({ form, calculate, value, money }) => {
    const addGst = form.elements.namedItem('gst').checked;
    const step = value('round');
    const months = Number(value('instalments'));
    const complexity = (value('complexity') || '1').trim();
    const buffer = (value('buffer') || '0').trim();
    const occurrences = (value('occurrences') || '1').trim();
    const extraLines = [];
    for (let i = 2; i <= 8; i += 1) {
      const h = (value(`line-${i}-hours`) || '').trim();
      if (h) {
        extraLines.push({
          entity: (value(`line-${i}-entity`) || '').trim(),
          service: (value(`line-${i}-service`) || '').trim(),
          hours: h,
          complexity: (value(`line-${i}-complexity`) || '1').trim(),
          occurrences: (value(`line-${i}-occurrences`) || '1').trim(),
        });
      }
    }
    const line1Entity = (value('line-1-entity') || '').trim();
    const line1Service = (value('line-1-service') || '').trim();
    const defaultLine1 = (line1Entity === '' || line1Entity === 'Primary entity')
      && (line1Service === '' || line1Service === 'Service 1');
    if (extraLines.length === 0 && defaultLine1
      && Number(complexity) === 1 && Number(buffer) === 0 && Number(occurrences) === 1 && step !== '5') {
      const r = calculate.fixedFee(value('hours'), value('rate'), value('margin'), step, addGst, value('instalments'));
      return { result: { inputs: `${count(value('hours'), 'hour')} at ${money('rate')} an hour, ${value('margin')}% margin, fee rounded up to ${step === '0.01' ? 'the cent' : `the next $${step}`}, ${addGst ? 'GST added' : 'no GST'}, ${count(value('instalments'), 'monthly instalment')}`, principal: 2,
        rows: [['Fee before GST', aud(r.fee)], ['GST', aud(r.gst)], ['Fee including GST', aud(r.total)],
          [months === 1 ? 'Paid at once' : 'First instalment', aud(r.first)],
          ...(months === 1 ? [] : [[`Instalments 2 to ${months}, each`, aud(r.instalment)]]),
          ['Effective hourly rate before GST', aud(r.effectiveRate)]] } };
    }
    const primaryLine = {
      entity: line1Entity || 'Primary entity',
      service: line1Service || 'Service 1',
      hours: value('hours'),
      complexity,
      occurrences,
    };
    const r = calculate.fixedFeeQuote({
      rate: value('rate'),
      marginPercent: value('margin'),
      scopeBufferPercent: buffer,
      roundTo: step,
      addGst,
      instalments: value('instalments'),
      lines: [primaryLine, ...extraLines],
    });
    const entityRows = r.entities.length > 1
      ? r.entities.map((e) => [`${e.entity} (${e.hours} hours, before GST)`, aud(e.fee)])
      : [];
    const lineSummary = r.lines
      .map((l) => `${l.entity} (${l.service}): ${aud(l.feePerOccurrence)} × ${l.occurrences} = ${aud(l.annualFee)}`)
      .join('; ');
    return {
      result: {
        inputs: `${r.lines.length} service ${r.lines.length === 1 ? 'line' : 'lines'} (${r.totalHours} estimated hours) at ${money('rate')} an hour, ${value('margin')}% margin, ${buffer}% scope buffer, rounded up to ${step === '0.01' ? 'the cent' : `the next $${step}`}, ${addGst ? 'GST added' : 'no GST'}, ${count(value('instalments'), 'monthly instalment')}`,
        principal: entityRows.length + 2,
        rows: [
          ...entityRows,
          ['Annual fee before GST', aud(r.fee)],
          ['GST', aud(r.gst)],
          ['Annual fee including GST', aud(r.total)],
          [months === 1 ? 'Paid at once' : 'First instalment', aud(r.first)],
          ...(months === 1 ? [] : [[`Instalments 2 to ${months}, each`, aud(r.instalment)]]),
          ['Effective hourly rate before GST', aud(r.effectiveRate)],
        ],
        note: lineSummary,
      },
    };
  }],
  ['variance', ({ calculate, value, money }) => {
    const r = calculate.variance(value('actual'), value('budget'), value('kind'));
    return { result: { inputs: `actual ${money('actual')}, budget ${money('budget')}, figure type ${value('kind')}`, principal: 0,
      rows: [['Actual minus budget', aud(r.difference)], ['Difference as a share of absolute budget', percent(r.percent)]], note: r.effect } };
  }],
  ['loan', financeHandler],
  ['hire-purchase', financeHandler],
  ['lease', financeHandler],
  ['div7a', ({ form, calculate, value, money }) => {
    // The year's benchmark rate comes from the option, which lists only years the site's rate table holds.
    const year = form.elements.namedItem('year').selectedOptions[0];
    const r = calculate.div7aMinimumRepayment(value('balance'), year.dataset.rate, value('term'));
    return { result: { inputs: `${year.value} income year at the ${year.dataset.rate}% benchmark rate, ${money('balance')} not repaid at 30 June ${year.value.slice(0, 4)}, ${count(value('term'), 'year')} remaining`, principal: 0,
      rows: [['Minimum yearly repayment', aud(r.repayment)], ['Interest for the year, if repaid on 30 June', aud(r.interest)], ['Principal, if repaid on 30 June', aud(r.principal)]] } };
  }],
  ['div7a-schedule', ({ form, calculate, value }) => {
    const result = calculate.div7aScheduleResult(div7aScheduleInput(value), aud);
    renderTableRows(form.querySelector('#div7a-schedule-results'), result.table);
    return { result };
  }],
  ['transfer-duty', transferDutyHandler],
  ['fbt-car', fbtCarHandler],
  ['pcg-2021-4', pcgRiskHandler],
  ['pcg-2021-4-allocation', ({ form, calculate, value }) => {
    const year = form.querySelector('input[name="year"]:checked');
    return { result: calculate.pcgAllocationResult(value, { name: year.value, ...year.dataset }, aud, percent) };
  }],
  ['vehicle-class', vehicleClassHandler],
  ['gic-payment-plan', ({ calculate, value, money }) => {
    const plan = { debt: value('debt'), start: value('start'), count: value('count'), frequency: value('frequency'),
      assumedRate: value('assumedRate') };
    const r = calculate.gicPaymentPlan(plan);
    const result = { inputs: `debt ${money('debt')}, first instalment ${calendarDate(plan.start)}, ${count(plan.count, `${plan.frequency} instalment`)}`
      + `${r.assumedDays ? `, ${plan.assumedRate}% a year assumed after March 2027` : ''}`,
    rows: [['Paid in full now', money('debt')],
      ...(Number(plan.count) === 1 ? [] : [['Each instalment but the last', aud(r.instalment)]]),
      [`Final instalment, ${calendarDate(r.lastDate)}`, aud(r.final)], ['Total paid on the plan', aud(r.totalPaid)],
      ['GIC on the plan, over paying now', aud(r.gic)]],
    note: r.assumedDays ? `${count(String(r.assumedDays), 'day')} after March 2027 use the assumed rate` : undefined };
    result.principal = result.rows.length - 1;
    return { result };
  }],
  ['land-tax', landTaxHandler],
  ['psi-determination', ({ form, calculate, value }) => ({ result: calculate.psiDeterminationResult(value, (name) => form.elements.namedItem(name).checked, aud) })],
  ['staff', ({ calculate, value, money }) => {
    const r = calculate.staffCost(value('wages'), value('super'), value('other'));
    return { result: { inputs: `wages ${money('wages')}, super ${money('super')}, other costs ${money('other')}`, principal: 0,
      rows: [['Annual staff cost', aud(r.annual)], ['Monthly average', aud(r.monthly)]] } };
  }],
  ['cash', cashHandler],
  ['objection-deadline', objectionDeadlineHandler],
  ['payg-instalments', paygInstalmentsHandler],
  ['termination-payment', ({ form, calculate, value, money }) => {
    // The year's last day, caps, amounts and Table A rates come from the form; the Node
    // tests bind them to Schedule 11.
    const year = form.dataset;
    const r = calculate.terminationPayment({ redundancy: value('redundancy'), years: value('years'), excluded: value('excluded'),
      nonExcluded: value('non-excluded'), other: value('other'), born: value('born') }, year);
    return { result: { inputs: `genuine redundancy or early retirement scheme payment ${money('redundancy')} after ${count(value('years'), 'completed year')} of service, `
      + `other code R taxable component ${money('excluded')}, code O taxable component ${money('non-excluded')}, `
      + `other taxable payments in 2026-27 ${money('other')}, born ${calendarDate(value('born'))}`, principal: 7,
    rows: [['Tax-free limit', aud(r.taxFreeLimit)], ['Tax-free part of the redundancy payment', aud(r.taxFree)],
      ['Code R taxable component', aud(r.excluded)], ['Withhold from the code R part', aud(r.excludedWithholding)],
      ['Whole-of-income cap left', aud(r.wholeOfIncomeCap)], ['Cap for the code O part', aud(r.cap)],
      ['Withhold from the code O part', aud(r.nonExcludedWithholding)], ['Total to withhold', aud(r.withholding)]],
    callout: r.turns67 && `Tax-free only if the employee is dismissed, or retires under the scheme, before ${longDate(r.turns67)}, the day they turn 67. `
      + 'Otherwise enter a redundancy payment as other code R, or an early retirement scheme payment as code O',
    note: `${r.reached ? 'Preservation age or older' : 'Under preservation age'} on 30 June 2027: ${r.rate}% within each cap and ${year.rateAbove}% above it` } };
  }],
  ['division-296', ({ form, calculate, value }) => {
    // The thresholds and rates come from the form; the Node tests bind them to the Acts.
    const yes = name => value(name) === 'yes';
    return { result: calculate.division296Result({ balance: value('balance'), earnings: value('earnings'), child: yes('child'),
      settlement: yes('settlement'), died: yes('died') }, form.dataset, aud) };
  }],
  ['cgt', ({ form, calculate, value }) => ({ result: calculate.cgtResult(value, (name) => form.elements.namedItem(name).checked, aud) })],
  ['tax-invoice', ({ calculate, value, showTables }) => {
    const result = calculate.taxInvoiceResult(value, aud);
    showTables(result.tables);
    // The download is the invoice itself, a page to print or save as PDF.
    return { result, csv: result.html }; // eslint-disable-line xss/no-mixed-html -- the invoice file is downloaded, never inserted into this page
  }],
  ['first-home-owner-grant', ({ form, calculate, value }) => {
    // The chosen jurisdiction's radio carries its transfer duty scale, as on the transfer duty page.
    const place = form.querySelector('input[name="jurisdiction"]:checked');
    return { result: calculate.firstHomeOwnerGrantResult(value, (name) => form.elements.namedItem(name).checked,
      place.dataset.scale.split(';').map(row => row.split(',')), calculate.firstHomeDuty, aud) };
  }],
  ['payroll-tax', ({ calculate, value, showTables }) => {
    const result = calculate.payrollTaxResult(value('wages'), value('australian'), value('jurisdiction'), aud);
    showTables(result.tables);
    return { result };
  }],
  ['franking-account', ({ form, calculate, value }) => {
    const result = calculate.frankingAccountResult(value, aud);
    const tables = new Map(Object.entries(result.tables));
    // The ledger and the distributions, each a label cell, then figures.
    for (const table of form.querySelectorAll('table[data-results]')) {
      renderTableRows(table, tables.get(table.dataset.results), true);
    }
    return { result };
  }],
  ['salary-dividend', ({ calculate, value }) => ({ result: calculate.salaryDividendResult({ year: value('year'), profit: value('profit'), baseRate: value('base-rate') === 'yes',
    salary: value('salary'), other: value('other') }, aud) })],
  ['sole-trader-company', ({ calculate, value }) => ({ result: calculate.soleTraderCompanyResult({ year: value('year'), profit: value('profit'), takenOut: value('taken-out'),
    salary: value('salary'), baseRate: value('base-rate') === 'yes', offset: value('offset') === 'yes' }, aud) })],
  ['company-tax', ({ calculate, value }) => {
    const year = (prefix) => ({ turnover: value(`${prefix}turnover`), assessable: value(`${prefix}assessable`), passive: value(`${prefix}passive`) });
    // The optional calculation statement appends its rows (company-tax-statement.mjs).
    return { result: calculate.companyTaxPageResult({ ...year(''), taxable: value('taxable'), existed: value('existed') === 'yes', prior: year('prior-'),
      dividend: value('dividend'), franking: value('franking'), marginal: value('marginal') }, value, aud, calculate.companyTaxResult) };
  }],
  ['gst-margin-scheme', ({ calculate, value }) => {
    const yes = name => value(name) === 'yes';
    return { result: calculate.gstMarginSchemeResult({ interest: value('interest'), taxable: yes('taxable'), agreed: yes('agreed'),
      acquired: value('acquired'), associate: yes('associate'), method: value('method'), price: value('price'), basis: value('basis'),
      cost: value('cost'), part: value('part'), whole: value('whole'),
      valuationDay: value('valuation-day'), registrationAtTransition: value('registration-at-transition'),
      valuationProperty: value('valuation-property'),
      registrationEffectiveDay: value('registration-effective-day'), registrationApplicationDay: value('registration-application-day') }, aud) };
  }],
  ['foreign-surcharge', foreignSurchargeHandler],
  ['business-days', ({ form, calculate, value }) => ({ result: calculate.businessDaysResult({ mode: value('mode'), place: value('place'), start: value('start'), end: value('end'),
    count: value('count') }, calculate.parseHolidays(form.dataset.holidays)) })],
  ['fhss', ({ value, showTables, fhssResult }) => { const result = fhssResult(value, aud); showTables(result.tables); return { result }; }],
  ['work-expenses', ({ value, workExpensesResult }) => ({ result: workExpensesResult(value, aud) })],
  ['government-super', ({ value, governmentSuperResult }) => ({ result: governmentSuperResult(value, aud) })],
  ['transfer-balance', ({ value, showTables, transferBalanceResult }) => { const result = transferBalanceResult(value, aud); showTables(result.tables); return { result }; }],
  ['pension-minimum', ({ value, pensionMinimumResult }) => ({ result: pensionMinimumResult(value, aud) })],
  ['residency-days', ({ value, residencyDaysResult }) => ({ result: residencyDaysResult(value) })],
  ['lodgment-required', ({ form, value, lodgmentRequiredResult }) => ({ result: lodgmentRequiredResult(value, (name) => form.elements.namedItem(name).checked) })],
  ['defined-benefit-income-cap', ({ value, dbIncomeCapResult }) => ({ result: dbIncomeCapResult(value) })],
  ['foreign-pension-upp', ({ value, foreignPensionResult }) => ({ result: foreignPensionResult(value) })],
  ['scholarship-exemption', ({ value, scholarshipResult }) => ({ result: scholarshipResult(value) })],
  ['super-crystallisation', ({ value, crystallisationResult }) => ({ result: crystallisationResult(value) })],
  ['help-indexation', ({ value, helpIndexationResult }) => ({ result: helpIndexationResult(value, aud) })],
  ['ess-discount', ({ value, essDiscountResult }) => ({ result: essDiscountResult(value, aud) })],
  ['cgt-rollover', ({ calculate, value, showTables }) => { const result = calculate.cgtRolloverResult(value, aud); if (result.tables) showTables(result.tables); return { result }; }],
  ['trust-loss-tests', ({ calculate, value }) => ({ result: calculate.trustLossResult(value) })],
  ['endorsement-review', ({ calculate, value }) => ({ result: calculate.endorsementReviewResult(value) })],
  ['abn-acn-check', ({ calculate, value }) => ({ result: calculate.identifierCheckResult(value) })],
]);

function runCalculator(kind, ctx) {
  const simple = SIMPLE_VALUE_AUD.get(kind);
  if (simple) return { result: simple(ctx.calculate, ctx.value, aud) };
  const withTables = TABLE_VALUE_AUD.get(kind);
  if (withTables) {
    const result = withTables(ctx.calculate, ctx.value, aud);
    ctx.showTables(result.tables);
    return { result };
  }
  const custom = CUSTOM_HANDLERS.get(kind);
  if (custom) return custom(ctx);
  return {
    result: ctx.individualResult(kind, ctx.value, aud)
      ?? ctx.fbtForms.fbtBenefitResult(ctx.form, ctx.calculate, { aud, value: ctx.value, money: ctx.money }),
  };
}

function markEarlyEdit(event) {
  const form = event.currentTarget;
  form.dataset.edited = 'true';
  const output = form.querySelector('output[data-example]');
  if (output) {
    output.removeAttribute('data-example');
    output.replaceChildren(output.querySelector('[data-loading]'), 'Enter the inputs and calculate.');
  }
}

function finishLoading() {
  for (const form of forms) {
    form.removeEventListener('input', markEarlyEdit);
    form.querySelector('output [data-loading]')?.remove();
    for (const control of form.querySelectorAll('button[data-loading], input[data-loading]')) {
      control.disabled = false;
      delete control.dataset.loading;
    }
  }
}

// WebKit keeps a failed dependency, even under a fresh engine URL, until a script imports it by its own URL.
async function refetchDependencies() {
  const loaded = new Set(performance.getEntriesByType('resource').map(({ name }) => name).filter(name => /\.mjs(?:\?|$)/.test(name)));
  const dependencies = await Promise.all(Array.from(loaded, async url => {
    const source = await fetch(url).then(response => response.text()).catch(() => '');
    return Array.from(source.matchAll(/\bfrom\s*["'](\.\/[\w-]+\.mjs)["']/g), ([, path]) => new URL(path, url).href);
  }));
  await Promise.allSettled([...new Set(dependencies.flat())].map(url => import(url))); // eslint-disable-line no-unsanitized/method -- only modules that this page's own modules already import
}

function loadCalculators(retryForm) {
  // A failed module import can remain cached, so a manual retry uses fresh URLs.
  const suffix = retryForm ? `?retry=${Date.now()}` : '';
  for (const form of forms) {
    const output = form.querySelector('output');
    const status = document.createElement('span');
    status.textContent = 'Loading calculator…';
    status.dataset.loading = '';
    output.prepend(status);
    // A share link must finish restoring its values before edits are safe.
    if (!window.location.hash) {
      for (const control of form.querySelectorAll('button, input[type="file"], input[type="submit"]')) {
        if (control.disabled) continue;
        control.disabled = true;
        control.dataset.loading = '';
      }
      form.addEventListener('input', markEarlyEdit, { once: true });
      for (const fieldset of form.querySelectorAll('fieldset')) fieldset.disabled = false;
    }
  }
  const kinds = forms.map(form => form.dataset.calculator);
  const has = kind => kinds.includes(kind);
  const pending = {
    calculate: loadBusinessCalculators(kinds, suffix),
    fieldErrors: import(`./field-errors.mjs${suffix}`), // eslint-disable-line no-unsanitized/method -- a fixed same-origin module path with this page's cache suffix
    fbtForms: kinds.some((kind) => (kind ?? '').startsWith('fbt-')) ? import(`./fbt-benefit-forms.mjs${suffix}`) : {}, // eslint-disable-line no-unsanitized/method -- a fixed same-origin module path with this page's cache suffix
    individual: loadIndividualCalculators(kinds, suffix),
    fhssMod: has('fhss') ? import(`./fhss-result.mjs${suffix}`) : {}, // eslint-disable-line no-unsanitized/method -- a fixed same-origin module path with this page's cache suffix
    workExpensesMod: has('work-expenses') ? import(`./work-expenses-result.mjs${suffix}`) : {}, // eslint-disable-line no-unsanitized/method -- a fixed same-origin module path with this page's cache suffix
    transferBalanceMod: has('transfer-balance') ? import(`./transfer-balance-result.mjs${suffix}`) : {}, // eslint-disable-line no-unsanitized/method -- a fixed same-origin module path with this page's cache suffix
    pensionMinimumMod: has('pension-minimum') ? import(`./pension-minimum.mjs${suffix}`) : {}, // eslint-disable-line no-unsanitized/method -- a fixed same-origin module path with this page's cache suffix
    governmentSuperMod: has('government-super') ? import(`./government-super-result.mjs${suffix}`) : {}, // eslint-disable-line no-unsanitized/method -- a fixed same-origin module path with this page's cache suffix
    residencyDaysMod: has('residency-days') ? import(`./residency-days.mjs${suffix}`) : {}, // eslint-disable-line no-unsanitized/method -- a fixed same-origin module path with this page's cache suffix
    lodgmentMod: has('lodgment-required') ? import(`./lodgment-required.mjs${suffix}`) : {}, // eslint-disable-line no-unsanitized/method -- a fixed same-origin module path with this page's cache suffix
    dbIncomeCapMod: has('defined-benefit-income-cap') ? import(`./defined-benefit-income-cap.mjs${suffix}`) : {}, // eslint-disable-line no-unsanitized/method -- a fixed same-origin module path with this page's cache suffix
    foreignPensionMod: has('foreign-pension-upp') ? import(`./foreign-pension-upp.mjs${suffix}`) : {}, // eslint-disable-line no-unsanitized/method -- a fixed same-origin module path with this page's cache suffix
    scholarshipMod: has('scholarship-exemption') ? import(`./scholarship-exemption.mjs${suffix}`) : {}, // eslint-disable-line no-unsanitized/method -- a fixed same-origin module path with this page's cache suffix
    crystallisationMod: has('super-crystallisation') ? import(`./super-crystallisation.mjs${suffix}`) : {}, // eslint-disable-line no-unsanitized/method -- a fixed same-origin module path with this page's cache suffix
    helpIndexationMod: has('help-indexation') ? import(`./help-indexation.mjs${suffix}`) : {}, // eslint-disable-line no-unsanitized/method -- a fixed same-origin module path with this page's cache suffix
    essDiscountMod: has('ess-discount') ? import(`./ess-discount.mjs${suffix}`) : {}, // eslint-disable-line no-unsanitized/method -- a fixed same-origin module path with this page's cache suffix
  };
  Promise.all(Object.entries(pending).map(async ([key, mod]) => [key, await mod]))
    .then(Object.fromEntries)
    .finally(finishLoading)
    .then(initialiseCalculators)
    .then(() => { if (retryForm) retryForm.querySelector('input, select').focus(); })
    .catch(() => {
      for (const form of forms) {
        form.querySelector('fieldset').disabled = true;
        const output = form.querySelector('output');
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.textContent = 'Retry loading calculators';
        retry.addEventListener('click', () => {
          retry.disabled = true;
          const load = () => loadCalculators(form);
          refetchDependencies().then(load, load);
        });
        output.replaceChildren('Calculators could not load. ', retry);
      }
      if (retryForm) retryForm.querySelector('output button').focus();
    });
}
if (forms.length) loadCalculators();
