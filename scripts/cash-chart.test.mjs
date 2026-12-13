// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0
/* eslint-disable xss/no-mixed-html, security/detect-object-injection, @typescript-eslint/no-dynamic-delete -- mock DOM: its keys are fixed selectors and global names, and no HTML is parsed */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PLOT_LEFT, PLOT_RIGHT, SCENARIOS, buildDeficitPath, buildNegativeStrokePath, buildStepPath,
  negativeRuns, xPos, yPos,
} from '../assets/cash-chart.mjs';

test('geometry helpers compute step paths, negative runs and edge exits', () => {
  assert.equal(xPos(0), PLOT_LEFT);
  assert.equal(xPos(91), PLOT_RIGHT);
  assert.equal(yPos(0), 182);
  assert.equal(buildStepPath(SCENARIOS['0'].states).endsWith(`H ${PLOT_RIGHT}`), true);
  assert.equal(buildDeficitPath(SCENARIOS['0'].states), '');
  assert.equal(buildNegativeStrokePath(SCENARIOS['0'].states), '');
  assert.ok(buildDeficitPath(SCENARIOS['45'].states).includes('H 158.4 V 219.7'));
  assert.ok(buildNegativeStrokePath(SCENARIOS['45'].states).startsWith('M 121.8 199.9'));
  const split = negativeRuns([[0, 100], [10, -50], [20, 25], [30, -10]]);
  assert.equal(split.length, 2);
  assert.equal(split[1].endX, PLOT_RIGHT);
  assert.ok(buildDeficitPath([[10, -50]]).includes(`H ${PLOT_RIGHT} V 182 Z`));
});

test('every scenario plots a balance on its receipt day', () => {
  for (const [key, scenario] of Object.entries(SCENARIOS)) {
    assert.equal(scenario.delay, key);
    const receipt = scenario.states.find(([day]) => day === scenario.receiptDay);
    assert.ok(receipt, `${key}-day scenario has no state on day ${scenario.receiptDay}`);
    assert.ok(receipt[1] > scenario.lowValue, `${key}-day receipt lifts cash above the low`);
  }
});

class MockNode {
  constructor() {
    this.attributes = new Map();
    this.hidden = false;
    this.textContent = '';
    this.listeners = new Map();
    this.checkedInput = null;
  }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  addEventListener(type, listener) { this.listeners.set(type, listener); }
  querySelector(selector) { return selector === 'input:checked' ? this.checkedInput : null; }
}
class MockHtml extends MockNode {}
class MockInput extends MockHtml { constructor(value = '') { super(); this.value = value; } }
class MockPath extends MockNode {}
class MockLine extends MockNode {}
class MockCircle extends MockNode {}
class MockText extends MockNode {}

async function withDom(run) {
  const keys = ['window', 'document', 'HTMLElement', 'HTMLInputElement', 'SVGPathElement', 'SVGLineElement', 'SVGCircleElement', 'SVGTextElement'];
  const saved = Object.fromEntries(keys.map((key) => [key, globalThis[key]]));
  const restore = () => {
    for (const key of keys) {
      if (saved[key] === undefined) delete globalThis[key];
      else globalThis[key] = saved[key];
    }
  };
  let result;
  try {
    result = await run();
  } catch (error) {
    restore();
    throw error;
  }
  restore();
  return result;
}

function buildChartRoot(initialDelay, { includeOptional = true } = {}) {
  const nodes = {
    '[data-cash-controls]': Object.assign(new MockHtml(), { hidden: true, checkedInput: new MockInput(initialDelay) }),
    '[data-cash-line]': new MockPath(),
    '[data-cash-deficit]': new MockPath(),
    '[data-cash-neg-line]': new MockPath(),
    '[data-cash-receipt-line]': new MockLine(),
    '[data-cash-receipt-dot]': new MockCircle(),
    '[data-cash-receipt-label]': new MockText(),
    '[data-cash-low-dot]': new MockCircle(),
    '[data-cash-low-label]': new MockText(),
    '[data-cash-min-value]': new MockHtml(),
    '[data-cash-min-note]': new MockHtml(),
  };
  if (includeOptional) {
    nodes['[data-cash-static-delay]'] = new MockHtml();
    nodes['[data-cash-receipt-sr]'] = Object.assign(new MockHtml(), { hidden: true });
    nodes['[data-cash-status]'] = new MockHtml();
    nodes['[data-cash-svg-title]'] = new MockNode();
    nodes['[data-cash-svg-desc]'] = new MockNode();
  }
  return {
    nodes,
    root: {
      attrs: new Map(),
      setAttribute(name, value) { this.attrs.set(name, value); },
      querySelector(selector) { return nodes[selector] ?? null; },
    },
  };
}

test('initCashChart handles missing nodes, initial delay restore, scenario changes and ignores unknown values', async () => {
  await withDom(async () => {
    const restore = [];
    globalThis.window = { addEventListener(name, fn) {
      assert.ok(['pageshow', 'popstate'].includes(name));
      restore.push(fn);
    } };
    globalThis.HTMLElement = MockHtml;
    globalThis.HTMLInputElement = MockInput;
    globalThis.SVGPathElement = MockPath;
    globalThis.SVGLineElement = MockLine;
    globalThis.SVGCircleElement = MockCircle;
    globalThis.SVGTextElement = MockText;

    const broken = buildChartRoot('45');
    delete broken.nodes['[data-cash-controls]'];
    const first = buildChartRoot('60');
    const second = buildChartRoot('0', { includeOptional: false });

    globalThis.document = { querySelectorAll: () => [broken.root, first.root, second.root] };
    await import('../assets/cash-chart.mjs?init=1');

    assert.equal(first.nodes['[data-cash-controls]'].hidden, false);
    assert.equal(first.nodes['[data-cash-static-delay]'].hidden, true);
    assert.equal(first.nodes['[data-cash-receipt-sr]'].hidden, false);
    assert.equal(first.nodes['[data-cash-receipt-sr]'].textContent, 'OPEN-V receipt: 13 Dec.');
    assert.match(first.nodes['[data-cash-svg-title]'].textContent, /60-day OPEN-V receipt delay \(13 Dec receipt\)/);
    assert.match(first.nodes['[data-cash-svg-desc]'].textContent, /across 2 separate periods/);
    assert.equal(first.nodes['[data-cash-status]'].textContent, '');
    assert.equal(first.nodes['[data-cash-receipt-label]'].getAttribute('text-anchor'), 'end');
    assert.equal(second.nodes['[data-cash-receipt-label]'].getAttribute('text-anchor'), 'start');
    assert.equal(second.nodes['[data-cash-low-label]'].textContent, 'Low $16,800');

    const change = first.nodes['[data-cash-controls]'].listeners.get('change');
    change({ target: new MockInput('60') });
    assert.match(first.nodes['[data-cash-status]'].textContent, /across 2 separate periods/);
    change({ target: new MockInput('15') });
    assert.match(first.nodes['[data-cash-status]'].textContent, /15 days \(29 Oct receipt\): lowest daily cash \(\$11,960\)/);
    assert.match(first.nodes['[data-cash-svg-title]'].textContent, /15-day OPEN-V receipt delay \(29 Oct receipt\)/);
    assert.match(first.nodes['[data-cash-svg-desc]'].textContent, /lowest daily cash is \(\$11,960\) on 28 Oct, 1 day below \$0/);
    change({ target: new MockInput('invalid') });
    change({ target: {} });
    assert.match(first.nodes['[data-cash-receipt-sr]'].textContent, /29 Oct/);

    // Browsers can restore the form after dispatching pageshow.
    for (const [delay, scenario] of Object.entries(SCENARIOS)) {
      restore[delay === '30' ? 1 : 0]();
      first.nodes['[data-cash-controls]'].checkedInput = new MockInput(delay);
      await new Promise(resolve => setTimeout(resolve, 0));
      assert.equal(first.nodes['[data-cash-min-value]'].textContent, scenario.lowDisplay);
      assert.equal(first.nodes['[data-cash-status]'].textContent, '');
      assert.ok(first.nodes['[data-cash-svg-desc]'].textContent.includes(scenario.lowDisplay));
    }

    const secondChange = second.nodes['[data-cash-controls]'].listeners.get('change');
    secondChange({ target: new MockInput('45') });
    assert.equal(second.nodes['[data-cash-receipt-label]'].getAttribute('text-anchor'), 'middle');
  });
});
