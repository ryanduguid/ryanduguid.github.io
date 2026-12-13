import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Account for every result before selecting the named subset for the badge.
const [log, exitCode, output] = process.argv.slice(2);
const table = JSON.parse(readFileSync('scripts/src/mutation_check/table.json', 'utf8'));
const lines = readFileSync(log, 'utf8').trimEnd().split(/\r?\n/);
const total = table.mutations.length;
const revision = process.env.GITHUB_SHA;
if (!/^[0-9a-f]{40}$/.test(revision) || !table.controls.length ||
    new Set(table.mutations.map(m => m.name)).size !== total ||
    lines.length !== table.controls.length + total + 1) {
  throw new Error('Incomplete mutation run or ambiguous plan');
}
for (const [i, control] of table.controls.entries()) {
  if (lines[i] !== 'control   ' + control.name + ': invalid') {
    throw new Error('The invalid control was not recognised');
  }
}
const selected = [];
let missed = 0;
for (const [i, mutation] of table.mutations.entries()) {
  const line = lines[table.controls.length + i];
  const caught = line === 'caught    ' + mutation.name;
  if (!caught) {
    if (line !== 'SURVIVED ' + mutation.name) throw new Error('Invalid, stale or missing result');
    missed++;
  }
  if (mutation.file === 'assets/abn-acn-check.mjs') {
    selected.push({ name: mutation.name, caught });
  }
}
const expected = missed ? missed + ' of ' + total + ' need attention' : total + ' mutations accounted for';
if (!selected.length || lines.at(-1) !== 'mutation check: ' + expected || exitCode !== (missed ? '1' : '0')) {
  throw new Error('Empty scope or inconsistent calculator results');
}
const date = new Date().toISOString().slice(0, 10);
const caught = selected.filter(item => item.caught).length;
const count = caught + '/' + selected.length;
const badge = {
  schemaVersion: 1, label: 'Calculator mutations (ABN and ACN)', message: count + ' · ' + date,
  color: '23297A', labelColor: '000000', style: 'flat',
};
const report = [
  '# ABN and ACN calculator mutations', '',
  date + ' UTC · [Commit ' + revision + '](https://github.com/ryanduguid/ryanduguid.github.io/commit/' + revision + ')', '',
  '**' + count + '** named changes caught in assets/abn-acn-check.mjs.',
  'The calculator suite checked ' + total + ' changes. Only the ABN and ACN cases count here.', '',
  ...selected.map(item => '- ' + item.name + (item.caught ? ' · caught' : ' · missed')),
];
mkdirSync(output);
writeFileSync(join(output, 'badge.json'), JSON.stringify(badge) + '\n');
writeFileSync(join(output, 'report.md'), report.join('\n') + '\n');
