// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Everyday names for a page, by the last part of its address. A search for one of them puts that page first.
const aliases = new Map(Object.entries({
  'abn-acn-check': ['ABN check', 'ACN check'],
  'age-pension': ['pension', 'Centrelink', 'work bonus'],
  'bas-due-dates': ['BAS', 'when is my BAS due', 'March June September December quarter BAS', 'quarterly BAS', 'lodgment dates', 'lodgement dates', 'tax return deadline', 'FBT due date', 'company tax return due date', 'SMSF annual return due date'],
  'break-even': ['breakeven'],
  'concessional-catch-up': ['carry forward super', 'carried forward super', 'super contribution limit', 'concessional cap'],
  'crypto-cgt': ['bitcoin', 'bitcoin tax', 'crypto tax'],
  'car-limit': ['car cost limit'],
  'cash': ['cash flow', 'cash forecast'],
  'cents-per-kilometre': ['cents per km', 'km rate', 'car expenses', 'mileage'],
  'cgt': ['capital gains tax', 'capital gain', 'sell investment property', 'sell shares', 'selling shares', 'shares held over 12 months'],
  'company-tax': ['company tax rate', 'franking credits', 'franked dividend', 'dividend statement', 'paying a dividend'],
  'contractor-employee': ['employee or contractor', 'employee vs contractor', 'contractor'],
  'depreciation-rates': ['depreciation', 'effective life', 'laptop', 'computer', 'ute', 'solar panels', 'furniture', 'tools and equipment'],
  'div7a': ['Div 7A', 'Division 7A', 'shareholder loan', 'loan from my company', 'director loan'],
  'div7a-benchmark-rate': ['Div 7A interest rate'],
  'ess-discount': ['employee shares', 'ESS', 'share options'],
  'fbt-car': ['FBT', 'fringe benefits tax', 'company car'],
  'fbt-meal-entertainment': ['staff Christmas party'],
  'fbt-property': ['gift to staff', 'staff gifts'],
  'first-home-owner-grant': ['first home buyer', 'FHOG'],
  'ftb-part-b': ['FTB', 'family tax benefit', 'Centrelink'],
  'fuel-tax-credits': ['diesel rebate', 'fuel rebate'],
  'general-interest-charge': ['GIC', 'ATO interest', 'SIC rate', 'shortfall interest charge'],
  'gic-payment-plan': ['ATO payment plan'],
  'gst': ['GST rate', 'charge GST', 'add GST'],
  'help-indexation': ['HECS debt indexation'],
  'hire-purchase': ['car loan'],
  'hourly': ['hourly rate'],
  'income-tax': ['tax', 'tax calculator', 'tax return', 'tax refund', 'Medicare levy', 'how much tax will I pay', 'tax on my salary'],
  'individual-income-tax': ['tax brackets', 'tax rates', 'marginal tax rate', 'tax free threshold'],
  'instant-asset-write-off': ['20000 write off', '20,000 write off', '20k write off', 'instant asset writeoff'],
  'help-to-buy': ['first home buyer scheme'],
  'home-guarantee': ['first home buyer guarantee'],
  'jobseeker-payment': ['dole', 'Centrelink'],
  'land-tax': ['land tax NSW VIC QLD SA WA TAS ACT'],
  'lease': ['AASB 16', 'lease accounting'],
  'loan': ['loan repayment', 'mortgage'],
  'long-service-leave': ['LSL'],
  'luxury-car-tax': ['LCT'],
  'margin': ['profit margin', 'markup'],
  'ato-penalties-interest': ['late lodgement penalty', 'late lodgment penalty', 'late BAS'],
  'casual-overtime': ['overtime', 'penalty rates', 'casual loading', 'public holiday pay'],
  'motor-vehicle-duty': ['car stamp duty', 'car rego duty'],
  'ozzit': ['Excel formulas'],
  'payroll-tax': ['payroll tax NSW VIC QLD SA WA TAS ACT NT'],
  'rd-tax-offset': ['research and development'],
  'rent-assistance': ['Centrelink'],
  'payg-withholding': ['PAYG', 'tax tables'],
  'rental-property': ['investment property', 'negative gearing', 'rental loss', 'rent received', 'rental income'],
  'salary-packaging': ['salary sacrifice'],
  'sgc-payday': ['SGC', 'late super', 'when is super due', 'super due in 7 business days'],
  'smsf-tax': ['SMSF'],
  'sole-trader-company': ['company vs sole trader', 'sole trader vs company'],
  'staff': ['wages', 'staff cost', 'new employee', 'first employee', 'hiring staff'],
  'study-loan': ['HECS', 'HELP debt', 'student loan', 'HECS second job', 'HELP debt two jobs'],
  'study-loan-repayment': ['HECS HELP debt'],
  'super-guarantee': ['super', 'superannuation', 'superanuation', 'super rate'],
  'take-home-pay': ['net pay', 'pay calculator', 'salary after tax', 'second job', 'two jobs', '2 jobs', 'pay rise', 'payslip'],
  'tax-invoice': ['invoice template'],
  'termination-payment': ['redundancy', 'redundency', 'ETP', 'made redundant', 'lost my job'],
  'transfer-duty': ['stamp duty', 'NSW', 'VIC', 'QLD', 'SA', 'WA', 'TAS', 'ACT', 'NT'],
  'trust-distributions': ['trust distribution'],
  'unused-leave': ['annual leave payout', 'holiday pay'],
  'wine-equalisation-tax': ['WET'],
  'work-expenses': ['work from home', 'working from home', 'WFH', 'home office'],
  'workers-compensation': ['WorkCover'],
  'xero-trial-balance': ['Xero'],
}));

export const words = text => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

export function searchable(key, text) {
  return words(`${key} ${(aliases.get(key) ?? []).join(' ')} ${text}`);
}

// A year such as 2026-27, or an amount such as 90000 or 90k, names no page, so it only counts when nothing else is asked.
const topic = query => {
  const year = word => /^(?:\d{4,}|\d+k)$/.test(word);
  const rest = query.filter((word, index) => !year(word) && !(/^\d\d$/.test(word) && year(query[index - 1])));
  return rest.length ? rest : query;
};

export const matches = (terms, query) => topic(query).every(word =>
  terms.some(term => term === word
    || (word.length > 2 && word !== 'bas' && term.startsWith(word.length > 3 ? word.replace(/s$/, '') : word))));

// The type a visitor most likely wants comes first; a question or an Excel function comes last.
const LATER = new Map([['Directory', 1], ['Question', 2], ['Excel workbook', 3]]);

/** Best matches first: a page's own or everyday name, then every word in one of those, then its description. */
export function ranked(rows, query, asked = () => query) {
  const score = row => {
    const wanted = asked(row);
    const found = row.names.filter(name => matches(name, wanted));
    // On a tie the shorter name is the closer one.
    return [found.some(name => name.join(' ') === topic(wanted).join(' ')) ? 0 : found.length ? 1 : 2, LATER.get(row.type) ?? 0, Math.min(...found.map(name => name.length), 99)];
  };
  return rows.filter(row => matches(row.terms, asked(row))).map(row => [score(row), row])
    .sort(([a], [b]) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]).map(([, row]) => row);
}

const SMALL = new Set('a an and are be can do does for from how i in is it my of on or the to vs what when with'.split(' '));

/** When no page has every word, the pages with the most of them, and at least 2 of several. */
function closest(rows, query) {
  const asked = topic(query.filter(word => !SMALL.has(word)));
  const has = new Map(rows.map(row => [row, asked.filter(word => matches(row.terms, [word]))]));
  const most = Math.max(0, ...[...has.values()].map(found => found.length));
  if (!most || (most < 2 && asked.length > 1)) return [];
  return ranked(rows.filter(row => has.get(row).length === most), query, row => has.get(row));
}

let catalogue;
async function loadDirectory() {
  const response = await fetch('/assets/directory.json');
  if (!response.ok) throw new Error('Directory unavailable');
  return directoryRows(await response.json());
}

export function directoryRows(rows) {
  return rows.map(([href, title, type, keywords]) => {
    if (!href.startsWith('/') || new URL(href, 'https://duguid.com.au').origin !== 'https://duguid.com.au') {
      throw new Error('Unexpected directory destination');
    }
    const key = href.split('/').at(-2);
    return {
      href, title, type,
      // A question or an Excel function has its page's address, which is not its own name.
      names: [title, title.replace(/ calculator$/, ''), ...(LATER.has(type) ? [] : [key, ...(aliases.get(key) ?? [])])].map(words),
      terms: searchable(key, `${title} ${type} ${keywords || ''}`),
    };
  });
}

// Only the public index is requested. The query stays in this page.
export function directoryResults(list, status) {
  // Cached pages from before the directory was added still have their local filters.
  if (!list || !status) return () => undefined;
  let revision = 0;
  return async (query, types = [], exclude = '') => {
    const current = ++revision;
    list.replaceChildren();
    status.textContent = '';
    if (!query.length && !types.length) return;
    try {
      catalogue ??= loadDirectory();
      const rows = await catalogue;
      if (current !== revision) return;
      const allowed = rows.filter(item => !types.length || types.includes(item.type));
      const exact = ranked(allowed.filter(item => !exclude || !item.href.startsWith(exclude)), query);
      // The closest pages can include the excluded ones, because the list on this page now shows none of them.
      const results = exact.length || query.length < 2 ? exact : closest(allowed, query);
      status.textContent = results.length
        ? `${results.every(item => matches(item.terms, query)) ? '' : 'No page has every word. Closest: '}${results.length} ${results.length === 1 ? 'result' : 'results'}.`
        : 'No matches. Try fewer words or browse a collection.';
      let target = list;
      for (const [index, item] of results.entries()) {
        if (index === 8) {
          const rest = document.createElement('li');
          const details = document.createElement('details');
          const summary = document.createElement('summary');
          summary.textContent = `Show ${results.length - index} more`;
          target = document.createElement('ul');
          target.className = 'directory-results';
          details.append(summary, target);
          rest.append(details);
          list.append(rest);
        }
        const link = document.createElement('a');
        link.href = item.href;
        link.textContent = item.title;
        const row = document.createElement('li');
        row.append(link, ` · ${item.type}`);
        target.append(row);
      }
    } catch {
      catalogue = undefined;
      if (current === revision) status.textContent = 'Search is unavailable. Browse the links below.';
    }
  };
}
