// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Everyday names for a page, by the last part of its address. A search for one of them puts that page first.
const aliases = new Map(Object.entries({
  'abn-acn-check': ['ABN check', 'ACN check'],
  'age-pension': ['pension', 'Centrelink'],
  'bas-due-dates': ['BAS', 'when is my BAS due'],
  'concessional-catch-up': ['carry forward super', 'carried forward super'],
  'crypto-cgt': ['bitcoin'],
  'car-limit': ['car cost limit'],
  'cash': ['cash flow', 'cash forecast'],
  'cents-per-kilometre': ['cents per km', 'km rate', 'car expenses', 'mileage'],
  'cgt': ['capital gains tax', 'capital gain', 'sell investment property', 'sell shares'],
  'company-tax': ['company tax rate', 'franking credits'],
  'contractor-employee': ['employee or contractor', 'contractor'],
  'depreciation-rates': ['depreciation', 'effective life', 'laptop', 'ute', 'tools and equipment'],
  'div7a': ['Div 7A', 'Division 7A'],
  'div7a-benchmark-rate': ['Div 7A interest rate'],
  'ess-discount': ['employee shares', 'ESS', 'share options'],
  'fbt-car': ['FBT', 'fringe benefits tax', 'company car'],
  'first-home-owner-grant': ['first home buyer', 'FHOG'],
  'ftb-part-b': ['FTB', 'family tax benefit', 'Centrelink'],
  'general-interest-charge': ['GIC', 'ATO interest'],
  'gic-payment-plan': ['ATO payment plan'],
  'gst': ['GST rate'],
  'help-indexation': ['HECS debt indexation'],
  'hire-purchase': ['car loan'],
  'hourly': ['hourly rate'],
  'income-tax': ['tax', 'tax calculator', 'tax return', 'tax refund', 'Medicare levy', 'how much tax will I pay'],
  'individual-income-tax': ['tax brackets', 'tax rates', 'marginal tax rate', 'tax free threshold'],
  'instant-asset-write-off': ['20000 write off', '20,000 write off'],
  'help-to-buy': ['first home buyer scheme'],
  'home-guarantee': ['first home buyer guarantee'],
  'jobseeker-payment': ['dole', 'Centrelink'],
  'land-tax': ['land tax NSW VIC QLD SA WA TAS ACT'],
  'lease': ['AASB 16', 'lease accounting'],
  'loan': ['loan repayment', 'mortgage'],
  'long-service-leave': ['LSL'],
  'luxury-car-tax': ['LCT'],
  'margin': ['profit margin', 'markup'],
  'ato-penalties-interest': ['late lodgement penalty', 'late lodgment penalty'],
  'casual-overtime': ['overtime', 'penalty rates'],
  'motor-vehicle-duty': ['car stamp duty', 'car rego duty'],
  'payroll-tax': ['payroll tax NSW VIC QLD SA WA TAS ACT NT'],
  'rent-assistance': ['Centrelink'],
  'payg-withholding': ['PAYG', 'tax tables'],
  'rental-property': ['investment property', 'negative gearing'],
  'salary-packaging': ['salary sacrifice'],
  'sgc-payday': ['SGC', 'late super'],
  'smsf-tax': ['SMSF'],
  'staff': ['wages', 'staff cost'],
  'study-loan': ['HECS', 'HELP debt', 'student loan'],
  'study-loan-repayment': ['HECS HELP debt'],
  'super-guarantee': ['super', 'superannuation', 'super rate'],
  'take-home-pay': ['net pay', 'pay calculator', 'salary after tax'],
  'termination-payment': ['redundancy', 'ETP'],
  'transfer-duty': ['stamp duty', 'NSW', 'VIC', 'QLD', 'SA', 'WA', 'TAS', 'ACT', 'NT'],
  'trust-distributions': ['trust distribution'],
  'unused-leave': ['annual leave payout'],
  'wine-equalisation-tax': ['WET'],
  'work-expenses': ['work from home', 'working from home', 'WFH', 'home office'],
  'workers-compensation': ['WorkCover'],
  'xero-trial-balance': ['Xero'],
}));

export const words = text => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

export function searchable(key, text) {
  return words(`${key} ${(aliases.get(key) ?? []).join(' ')} ${text}`);
}

// A year such as 2026-27 is in many descriptions but names no page, so it only counts when nothing else is asked.
const topic = query => {
  const year = word => /^20\d\d$/.test(word);
  const rest = query.filter((word, index) => !year(word) && !(/^\d\d$/.test(word) && year(query[index - 1])));
  return rest.length ? rest : query;
};

export const matches = (terms, query) => topic(query).every(word =>
  terms.some(term => term === word
    || (word.length > 2 && word !== 'bas' && term.startsWith(word.length > 3 ? word.replace(/s$/, '') : word))));

// The type a visitor most likely wants comes first; a question or an Excel function comes last.
const LATER = new Map([['Directory', 1], ['Question', 2], ['Excel workbook', 3]]);

/** Best matches first: a page's own or everyday name, then every word in one of those, then its description. */
export function ranked(rows, query) {
  const wanted = topic(query).join(' ');
  const score = ({ names, type }) => {
    const found = names.filter(name => matches(name, query));
    // On a tie the shorter name is the closer one.
    return [found.some(name => name.join(' ') === wanted) ? 0 : found.length ? 1 : 2, LATER.get(type) ?? 0, Math.min(...found.map(name => name.length), 99)];
  };
  return rows.filter(row => matches(row.terms, query)).map(row => [score(row), row])
    .sort(([a], [b]) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]).map(([, row]) => row);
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
      const results = ranked(rows.filter(item => (!exclude || !item.href.startsWith(exclude))
        && (!types.length || types.includes(item.type))), query);
      status.textContent = results.length
        ? `${results.length} ${results.length === 1 ? 'result' : 'results'}.`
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
