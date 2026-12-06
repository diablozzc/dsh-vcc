#!/usr/bin/env node
/**
 * Benchmark runner: `node bench/run.js` prints one line per scenario plus a
 * totals row; `node bench/run.js --json` prints the full machine-readable
 * reports. Deterministic, offline, LLM-free — the same numbers on every run.
 */

import { runBench, SCENARIOS } from './replay.js';
import { formatPercent } from './metrics.js';

const asJson = process.argv.includes('--json');
const results = runBench();

if (asJson) {
  // Drop the per-probe outputs from the JSON report: they are long, and the
  // rates already summarise them. Pass through `--probes` to keep them.
  const includeProbes = process.argv.includes('--probes');
  const slim = results.map((report) => {
    if (report.ok !== true || includeProbes) return report;
    const { probes, ...rest } = report;
    return rest;
  });
  console.log(JSON.stringify(slim, null, 2));
  process.exit(0);
}

const cell = (value, width) => String(value).padEnd(width);
const header = [
  cell('scenario', 12),
  cell('turns', 7),
  cell('compactions', 13),
  cell('tok before', 11),
  cell('tok after', 10),
  cell('compression', 12),
  cell('recall(lineage)', 16),
  cell('recall(all)', 12),
  cell('keepTail', 9),
].join('');
console.log(header);
console.log('-'.repeat(header.length));

let totalsBefore = 0;
let totalsAfter = 0;
let probesTotal = 0;
let probesLineageHits = 0;
let probesAllHits = 0;
let keptTotal = 0;
let keptIntact = 0;

for (const report of results) {
  if (report.ok !== true) {
    console.log(`${cell(report.name, 12)} FAILED: ${report.error}`);
    continue;
  }
  totalsBefore += report.tokensBefore;
  totalsAfter += report.tokensAfter;
  probesTotal += report.recall.all.total;
  probesLineageHits += report.recall.lineage.hits;
  probesAllHits += report.recall.all.hits;
  keptTotal += report.keepTail.expected;
  keptIntact += report.keepTail.intact;

  console.log([
    cell(report.name, 12),
    cell(report.turns, 7),
    cell(report.compactions, 13),
    cell(report.tokensBefore, 11),
    cell(report.tokensAfter, 10),
    cell(formatPercent(report.compression), 12),
    cell(`${report.recall.lineage.hits}/${report.recall.lineage.total}`, 16),
    cell(`${report.recall.all.hits}/${report.recall.all.total}`, 12),
    cell(formatPercent(report.keepTail.fidelity), 9),
  ].join(''));
}

console.log('-'.repeat(header.length));
console.log([
  cell('totals', 12),
  cell('', 7),
  cell('', 13),
  cell(totalsBefore, 11),
  cell(totalsAfter, 10),
  cell(formatPercent(totalsBefore > 0 ? 1 - totalsAfter / totalsBefore : null), 12),
  cell(`${probesLineageHits}/${probesTotal}`, 16),
  cell(`${probesAllHits}/${probesTotal}`, 12),
  cell(formatPercent(keptTotal > 0 ? keptIntact / keptTotal : null), 9),
].join(''));
console.log(`\n${SCENARIOS.length} scenarios · deterministic seeds · LLM-free · offline`);
console.log('tokens/compression: first Compaction · recall/keepTail: final surface state');