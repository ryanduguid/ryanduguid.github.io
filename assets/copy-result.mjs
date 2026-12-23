// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

/**
 * A button that copies text and says whether it did. It shows that it is copying and takes no
 * second press until the clipboard answers, as the site's other copy controls do.
 * @param {string} label @param {() => string} text @param {HTMLElement} status
 * @param {{done: string, failed: string}} messages
 */
export function copyButton(label, text, status, { done, failed }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'button button--secondary';
  button.textContent = label;
  let pending = false;
  button.addEventListener('click', async () => {
    if (pending) return;
    pending = true;
    button.setAttribute('aria-disabled', 'true');
    status.textContent = 'Copying...';
    try {
      await navigator.clipboard.writeText(text());
      status.textContent = done;
    } catch {
      status.textContent = failed;
    } finally {
      pending = false;
      button.removeAttribute('aria-disabled');
    }
  });
  return button;
}

/**
 * A calculator's result as plain text: its name, its inputs with their year or period, its rows and
 * notes, any tables with tabs between cells, its sources and its address.
 * @param {{ name: string, result: { inputs: string, rows: string[][], callout?: string, note?: string },
 *   examples: string[], tables: string[][][], sources: string[], address: string }} parts
 */
export function resultText({ name, result, examples, tables, sources, address }) {
  return [
    name,
    `Inputs: ${result.inputs}.`,
    result.rows.map(([label, value]) => `${label}: ${value}`).join('\n'),
    result.callout && `${result.callout}.`,
    result.note && `${result.note}.`,
    examples.length > 0 && `Example values still in the form: ${examples.join(', ')}.`,
    ...tables.map(rows => rows.map(cells => cells.join('\t')).join('\n')),
    sources.length > 0 && `Sources:\n${sources.join('\n')}`,
    address,
  ].filter(Boolean).join('\n\n');
}
