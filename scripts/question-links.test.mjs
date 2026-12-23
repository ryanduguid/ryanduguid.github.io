import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const { questions, tools } = JSON.parse(readFileSync(new URL('../_data/accounting_questions.json', import.meta.url), 'utf8'));
const linked = questions.filter(({ tool }) => tool);

test('every answer’s tool is listed, and every listed tool answers a question', () => {
  assert.deepEqual([...new Set(linked.map(({ tool }) => tool))].sort(), Object.keys(tools).sort());
});

test('an answer opens a page of this site, not a source repository', () => {
  for (const [key, { url }] of Object.entries(tools)) {
    assert.match(url, /^\/[a-z0-9/-]+\/(#[a-z0-9-]+)?$/, key);
    assert.ok(existsSync(new URL(`..${url.split('#')[0]}index.html`, import.meta.url)), `${key}: ${url}`);
  }
});

test('an answer shows its tool before its sources', () => {
  const layout = readFileSync(new URL('../_layouts/question-topic.html', import.meta.url), 'utf8');
  assert.match(layout, /<p class="question-links">{% if tool %}<a href="{{ tool\.url \| escape }}">.*?{% endif %}<a href="{{ source\.url/);
});

test('every calculator and rate page offers 1 report link, which names the page and none of its inputs', () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  for (const layout of ['calculator', 'rate']) assert.equal(read(`_layouts/${layout}.html`).split('{% include report-link.html %}').length, 2, layout);
  assert.ok(read('_includes/report-link.html').includes('href="https://github.com/ryanduguid/ryanduguid.github.io/issues/new?template=content_correction.yml&amp;location=https://duguid.com.au{{ page.url }}"'));
  assert.deepEqual(read('_includes/report-link.html').match(/{{.*?}}/g), ['{{ page.url }}']);
});
