import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(path, 'utf8'); // eslint-disable-line security/detect-non-literal-fs-filename -- a page or layout of this repository
const { questions, tools } = JSON.parse(read('_data/accounting_questions.json'));
const linked = questions.filter(({ tool }) => tool);

test('every answer’s tool is listed, and every listed tool answers a question', () => {
  assert.deepEqual([...new Set(linked.map(({ tool }) => tool))].sort(), Object.keys(tools).sort());
});

test('an answer opens a page of this site, not a source repository', () => {
  for (const [key, { url }] of Object.entries(tools)) {
    const [page] = url.split('#');
    assert.match(page, /^\/[a-z0-9/-]+\/$/, key);
    assert.ok(read(`.${page}index.html`), `${key}: ${url}`);
  }
});

test('an answer shows its tool before its sources', () => {
  assert.match(read('_layouts/question-topic.html'), /<p class="question-links">{% if tool %}<a href="{{ tool\.url \| escape }}">.*?{% endif %}<a href="{{ source\.url/);
});

test('every calculator and rate page offers 1 report link, which names the page and none of its inputs', () => {
  for (const layout of ['calculator', 'rate']) assert.equal(read(`_layouts/${layout}.html`).split('{% include report-link.html %}').length, 2, layout);
  assert.ok(read('_includes/report-link.html').includes('href="https://github.com/ryanduguid/ryanduguid.github.io/issues/new?template=content_correction.yml&amp;location=https://duguid.com.au{{ page.url }}"'));
  assert.deepEqual(read('_includes/report-link.html').match(/{{.*?}}/g), ['{{ page.url }}']);
});
