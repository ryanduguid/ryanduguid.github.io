// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Page wiring for the Coal LSL levy calculator: branch switching, bonus
// rows, result rendering, the per-employee table and CSV export. The levy
// arithmetic stays in levy.mjs, levy-form.mjs and levy-explanation.mjs.
// Served as an external module so every page can run under a
// script-src 'self' Content Security Policy with no inline script.
import {
  levyCents, LEVY_RATE_AS_AT, LEVY_RATE_FROM_MONTH, LEVY_RATE_NUMERATOR, LEVY_RATE_DENOMINATOR, LEVY_RATE_SOURCE, MAX_WAGES_CENTS,
} from '/assets/levy.mjs';
import { centsText, explainLevyResult, money } from '/assets/levy-explanation.mjs';
import { compute, computeEntry } from '/assets/levy-form.mjs';
import {
  clearFieldError, describedByTokens, ensureControlId, reportFirstInvalid,
} from '/assets/field-errors.mjs';

// Visible label of each casual pay component casualWages() can report as
// ignored, so a discarded figure is named rather than silently dropped.
const CASUAL_FIELD_LABELS = {
  baseRatePay: 'Base rate pay',
  casualLoading: 'Casual loading',
  ordinaryRatePay: 'All-in ordinary rate pay',
};

// The rate date and the unrounded levy read in the same formats as every
// other date and dollar figure on the page and the home page worked proof.
const longDate = new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'long', year: 'numeric' });
const RATE_AS_AT_LABEL = longDate.format(new Date(LEVY_RATE_AS_AT + 'T00:00:00'));
const monthYear = new Intl.DateTimeFormat('en-AU', { month: 'long', year: 'numeric' });
const monthLabel = (reportingMonth) =>
  monthYear.format(new Date(reportingMonth + '-01T00:00:00'));
const exactMoney = (cents) => (cents / 100).toLocaleString('en-AU', {
  style: 'currency', currency: 'AUD', minimumFractionDigits: 4, maximumFractionDigits: 7,
});

function render(result, into, allMonetaryAmountsBlank = false) {
  const cents = result.eligibleWagesCents;
  // Deviation from the brief's literal snippet: the brief hardcodes
  // (cents * 27) / 1000 here, which duplicates the rate levy.mjs already
  // exports. This page sources it from the engine's own constants
  // instead. The numbers are identical either way.
  const exact = (cents * LEVY_RATE_NUMERATOR) / LEVY_RATE_DENOMINATOR;
  const rounded = levyCents(cents);
  into.innerHTML = '';
  const branchLabel = result.branch.startsWith('s ')
    ? 'section ' + result.branch.slice(2)
    : result.branch;
  const rows = [
    {
      kind: 'reporting-month',
      label: 'Reporting month',
      value: monthLabel(result.reportingMonth),
    },
    { kind: 'eligible-wages', label: 'Eligible wages', value: money(cents) },
    {
      kind: 'levy',
      label: 'Levy at 2.7 per cent for ' + monthLabel(result.reportingMonth) + ', as at ' + RATE_AS_AT_LABEL,
      value: money(rounded),
    },
    ...(exact !== rounded
      ? [{
          kind: 'before-rounding',
          label: 'Before rounding',
          value: exactMoney(exact),
        }]
      : []),
    { kind: 'branch', label: 'Branch applied', value: branchLabel },
    ...(result.branch === 's 3B(1)'
      ? [
          { kind: 'formula-a', label: 'Formula A', value: money(result.formulaA) },
          { kind: 'formula-b', label: 'Formula B', value: money(result.formulaB) },
        ]
      : []),
  ];
  for (const { kind, label, value } of rows) {
    const row = document.createElement('div');
    row.className = 'result-row';
    row.dataset.resultKind = kind;
    const labelElement = document.createElement('span');
    const valueElement = document.createElement('strong');
    labelElement.textContent = label;
    valueElement.textContent = value;
    row.append(labelElement, valueElement);
    into.append(row);
  }
  const why = document.createElement('p');
  why.className = 'result-why';
  why.textContent = explainLevyResult(result);
  into.append(why);
  if (cents === 0 && allMonetaryAmountsBlank) {
    const blankPolicy = document.createElement('p');
    blankPolicy.className = 'result-blank-policy';
    blankPolicy.textContent = 'All monetary amounts were blank, so the calculator treated each as $0.00.';
    into.append(blankPolicy);
  }
  if (result.ignored && result.ignored.length) {
    const ignoredPolicy = document.createElement('p');
    ignoredPolicy.className = 'result-blank-policy';
    ignoredPolicy.textContent = 'Not counted on the ' + branchLabel + ' branch: '
      + result.ignored.map((name) => CASUAL_FIELD_LABELS[name]).join(', ')
      + '. The reporting month and the two casual loading answers select which pay fields apply.';
    into.append(ignoredPolicy);
  }
}

// Wiring beyond the engine call: branch switching, bonus rows, the
// per-employee table and CSV export. None of this touches the formulas
// above; it only reads and displays what compute() and render() return.

const calcForm = document.getElementById('calc-form');
const branchFields = document.getElementById('branch-fields');
const bonusRows = document.getElementById('bonus-rows');
const resultEl = document.getElementById('result');
const resultNotice = document.getElementById('result-notice');
const employeeRows = document.getElementById('employee-rows');
const employeeTableWrap = document.getElementById('employee-table-wrap');
const resultActions = document.getElementById('result-actions');

// Prefill the reporting month with the current month so every branch has a
// supported period before the visitor types anything. The engine still
// refuses anything earlier than July 2023.
const monthInput = calcForm.elements.reportingMonth;
if (monthInput && !monthInput.value) {
  const now = new Date();
  monthInput.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function validateForm() {
  for (const control of calcForm.querySelectorAll('input[type="number"]')) {
    control.max = String(MAX_WAGES_CENTS / 100);
  }
  return reportFirstInvalid(calcForm);
}

let usingExample = false;

function markResultStale() {
  usingExample = false;
  if (!resultActions.hidden && !resultNotice.textContent) {
    resultNotice.textContent = 'Inputs changed. Calculate again.';
  }
}

calcForm.addEventListener('input', (event) => {
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) {
    clearFieldError(event.target);
    markResultStale();
  }
});
calcForm.addEventListener('change', markResultStale);

function showBranch(branch) {
  branchFields.innerHTML = '';
  branchFields.append(document.getElementById(`fields-${branch}`).content.cloneNode(true));
}
calcForm.querySelectorAll('input[name="branch"]').forEach((r) =>
  r.addEventListener('change', (e) => showBranch(e.target.value))
);
showBranch(calcForm.elements.branch.value);

// Fills the form with the fictional figures and September 2026 reporting month of
// the published Coal LSL proof (scripts/coal-lsl-proof-fixture.mjs), so a visitor
// sees a full result before typing anything.
document.getElementById('load-example').addEventListener('click', () => {
  if (monthInput) monthInput.value = '2026-09';
  calcForm.elements.branch.value = 'baseRate';
  showBranch('baseRate');
  bonusRows.innerHTML = '';
  document.getElementById('baseRate').value = '6000';
  document.getElementById('overtime').value = '3000';
  document.getElementById('allowances').value = '500';
  document.getElementById('sacrificed').value = '0';
  usingExample = true;
  // Programmatic assignment fires no input event, so clear any stale
  // validation marks before recalculating.
  [...calcForm.querySelectorAll('input, select')].forEach((field) => clearFieldError(field));
  if (calculate()) revealResult();
});

document.getElementById('add-bonus').addEventListener('click', () => {
  const bonusRow = document.getElementById('bonus-row-template').content.cloneNode(true);
  const amount = bonusRow.querySelector('[data-help-template="bonus-amount"]');
  const help = bonusRow.querySelector('[data-help-template="bonus-amount-note"]');
  const helpId = `${ensureControlId(amount)}-help`;
  help.id = helpId;
  const tokens = describedByTokens(amount);
  tokens.add(helpId);
  amount.setAttribute('aria-describedby', [...tokens].join(' '));
  bonusRows.append(bonusRow);
  relabelBonuses();
  markResultStale();
  amount.focus();
});
function relabelBonuses() {
  bonusRows.querySelectorAll('.bonus-remove').forEach((button, index) => {
    button.setAttribute('aria-label', `Remove bonus ${index + 1}`);
  });
}
bonusRows.addEventListener('click', (e) => {
  if (e.target.classList.contains('bonus-remove')) {
    const row = e.target.closest('.bonus-row');
    const neighbour = row.nextElementSibling || row.previousElementSibling;
    row.remove();
    relabelBonuses();
    markResultStale();
    (neighbour?.querySelector('input') || document.getElementById('add-bonus')).focus();
  }
});

function calculate() {
  if (!validateForm()) {
    // A refused recalculation must not leave the previous figures on screen.
    resultEl.replaceChildren();
    resultActions.hidden = true;
    return false;
  }
  const allMonetaryAmountsBlank = [...calcForm.querySelectorAll('input[type="number"]')]
    .every((input) => input.value.trim() === '');
  try {
    render(compute(calcForm), resultEl, allMonetaryAmountsBlank);
  } catch (issue) {
    if (!(issue instanceof RangeError)) throw issue;
    resultEl.replaceChildren();
    resultActions.hidden = true;
    resultNotice.textContent = issue.message;
    return false;
  }
  resultNotice.textContent = '';
  if (usingExample) {
    const label = document.createElement('p');
    label.className = 'field-note';
    label.textContent = 'Fictional example for September 2026.';
    resultEl.prepend(label);
  }
  resultActions.hidden = false;
  return true;
}

function revealResult() {
  // Focus the result heading. Stacked layouts keep Calculate fully below the
  // sticky header with the result after it; on wide layouts the sticky result
  // can sit above the viewport, so its heading scrolls into view.
  const title = document.getElementById('result-title');
  title.focus({ preventScroll: true });
  if (matchMedia('(max-width: 56rem)').matches) {
    calcForm.querySelector('button[type="submit"]').scrollIntoView({ block: 'start', behavior: 'instant' });
  } else {
    title.scrollIntoView({ block: 'start', behavior: 'instant' });
  }
}

calcForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (calculate()) revealResult();
});
// Enable the inline field errors only once the submit handler is installed.
calcForm.noValidate = true;

// Recalculate from the current inputs before printing, so the printed
// working can never pair edited figures with a stale result.
document.getElementById('print-working').addEventListener('click', () => {
  if (calculate()) window.print();
});

let employees = [];
const tableStatus = document.getElementById('table-status');

// The table is never stored, so the page asks before unloading while it holds
// changes not yet downloaded. The listener is attached only while needed,
// because a beforeunload listener can keep the page out of the back/forward cache.
let undownloaded = false;
function warnBeforeLeaving(event) {
  event.preventDefault();
  event.returnValue = '';
}
function setUndownloaded(value) {
  if (value === undownloaded) return;
  undownloaded = value;
  if (value) window.addEventListener('beforeunload', warnBeforeLeaving);
  else window.removeEventListener('beforeunload', warnBeforeLeaving);
}

function rowCount() {
  return `${employees.length} ${employees.length === 1 ? 'row' : 'rows'}`;
}

function escapeHtml(s) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function renderEmployees() {
  employeeRows.innerHTML = '';
  let totalWages = 0;
  employees.forEach((emp, i) => {
    totalWages += emp.eligibleWagesCents;
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${escapeHtml(emp.label)}</td><td>${emp.branch}</td>` +
      `<td>${emp.reportingMonth}</td>` +
      `<td>${money(emp.eligibleWagesCents)}</td><td>${money(emp.levyCents)}</td>` +
      `<td><button type="button" class="link-button" data-remove="${i}" aria-label="Remove ${escapeHtml(emp.label)}">Remove</button></td>`;
    employeeRows.append(tr);
  });
  document.getElementById('employee-total-wages').textContent = money(totalWages);
  // Round once on the summed eligible wages, not the sum of already
  // rounded per-employee levies (the levy is imposed on the employer's
  // aggregate, and rounding happens once, at the final step only).
  document.getElementById('employee-total-levy').textContent = money(levyCents(totalWages));
  employeeTableWrap.hidden = employees.length === 0;
  setUndownloaded(employees.length > 0);
}

document.getElementById('add-employee').addEventListener('click', () => {
  // calculate() re-renders the result so the row added below always
  // matches the figures shown beside it.
  if (!calculate()) return;
  const result = compute(calcForm);
  // The employer aggregate is per reporting month, so rows for different
  // months cannot sit in one table: the summed total would price a mixed
  // period at one rate.
  if (employees.length && employees[0].reportingMonth !== result.reportingMonth) {
    tableStatus.textContent = `The monthly table holds rows for ${monthLabel(employees[0].reportingMonth)}. Calculate ${monthLabel(result.reportingMonth)} in a separate table.`;
    return;
  }
  try {
    levyCents(employees.reduce((total, emp) => total + emp.eligibleWagesCents, result.eligibleWagesCents));
  } catch (issue) {
    if (!(issue instanceof RangeError)) throw issue;
    tableStatus.textContent = `${issue.message} No row was added.`;
    return;
  }
  const labelInput = document.getElementById('employeeLabel');
  // References compare case-insensitively, so EMP-001 and emp-001 are one row.
  const rowLabelled = (text) => employees.find((emp) => emp.label.toLowerCase() === text.toLowerCase());
  let label = labelInput.value.trim();
  if (!label) {
    let reference = employees.length + 1;
    while (rowLabelled(`Reference ${reference}`)) reference += 1;
    label = `Reference ${reference}`;
  }
  // Each row is one employee's month, so a repeated reference is almost
  // always the same person entered twice, which would double their wages in
  // the employer total. Refuse it and name the row already there.
  const existing = rowLabelled(label);
  if (existing) {
    tableStatus.textContent = `${existing.label} is already in the monthly table. Remove that row to replace it, or enter a different reference. No row was added.`;
    labelInput.focus();
    return;
  }
  employees.push({
    label,
    branch: result.branch,
    reportingMonth: result.reportingMonth,
    eligibleWagesCents: result.eligibleWagesCents,
    levyCents: levyCents(result.eligibleWagesCents),
  });
  labelInput.value = '';
  renderEmployees();
  tableStatus.textContent = `${label} added to the monthly table, ${rowCount()}.`;
});

employeeRows.addEventListener('click', (e) => {
  const idx = e.target.dataset.remove;
  if (idx !== undefined) {
    const [removed] = employees.splice(Number(idx), 1);
    renderEmployees();
    tableStatus.textContent = `${removed.label} removed from the monthly table, ${rowCount()}.`;
    const remaining = employeeRows.querySelectorAll('button[data-remove]');
    (remaining[Math.min(Number(idx), remaining.length - 1)] || document.getElementById('employeeLabel')).focus();
  }
});

function csvField(s) {
  // A field starting with =, +, - or @ is read as a formula by Excel.
  // A leading apostrophe forces it back to text, same as Excel's own
  // "format as text" convention, before the usual quoting for commas,
  // quotes and newlines.
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

document.getElementById('export-csv').addEventListener('click', () => {
  const lines = [
    'Estimate only, not advice.',
    'Currency,AUD',
    `Levy rate,${(LEVY_RATE_NUMERATOR * 100) / LEVY_RATE_DENOMINATOR}%`,
    `Rate applies from,${LEVY_RATE_FROM_MONTH}`,
    `Rate reviewed,${LEVY_RATE_AS_AT}`,
    `Rate source,${csvField(LEVY_RATE_SOURCE)}`,
    `Rounding,${csvField(document.getElementById('employee-rounding-note').textContent.trim())}`,
    'Eligible wages (exact) is the calculation basis to four decimal places; the displayed two-decimal column is not.',
    'Label,Branch,Reporting month,Eligible wages,Eligible wages (exact),Levy',
  ];
  let totalWages = 0;
  for (const emp of employees) {
    totalWages += emp.eligibleWagesCents;
    lines.push([csvField(emp.label), emp.branch, emp.reportingMonth,
      centsText(emp.eligibleWagesCents), (emp.eligibleWagesCents / 100).toFixed(4),
      (emp.levyCents / 100).toFixed(2)].join(','));
  }
  // Same rounding rule as the on-page total: round once on the summed
  // eligible wages, not the sum of already rounded per-employee levies.
  lines.push(['Total', '', employees.length ? employees[0].reportingMonth : '',
    centsText(totalWages), (totalWages / 100).toFixed(4),
    (levyCents(totalWages) / 100).toFixed(2)].join(','));
  const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'coal-lsl-levy.csv';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  setUndownloaded(false);
});

// WebMCP: offer this calculator to the browser's agent, as the business calculators do.
// The draft spec puts modelContext on document; early Chrome builds used navigator.
// Other browsers skip the import, and a failure leaves the page untouched.
const modelContext = document.modelContext ?? navigator.modelContext;
if (modelContext?.registerTool) {
  import('/assets/webmcp-tools.mjs').then(async ({ levyTools }) => {
    await modelContext.registerTool(levyTools({ computeEntry, levyCents }).levy);
  }).catch((error) => console.warn('WebMCP tool registration failed:', error));
}
