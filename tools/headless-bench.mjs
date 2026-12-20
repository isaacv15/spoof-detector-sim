// Runs calibration + a Monte Carlo benchmark in Node (no browser) and prints a results table.
// Usage: node tools/headless-bench.mjs [trials]
import { DEFAULTS } from '../js/config.js';
import { genAutoTraj } from '../js/traj.js';
import { collectHonest, thresholdsFrom } from '../js/calibrate.js';
import { runBench, BENCH_TYPES } from '../js/benchmark.js';

const trials = +(process.argv[2] || 60);
const opts = { ...DEFAULTS };
const h = thresholdsFrom(collectHonest(genAutoTraj(7, 30), opts, 11, 4), opts);
console.log('thresholds', Object.fromEntries(Object.entries(h).map(([k, v]) => [k, +v.toFixed(2)])));
const r = await runBench({ traj: genAutoTraj(99, 20), opts, h, prm: opts, trials, onProgress: () => {} });
for (const x of r.rows) {
  const cells = BENCH_TYPES.map(k => `${k} ${(x[k].pd * 100).toFixed(0)}% ${x[k].med == null ? '-' : x[k].med.toFixed(1) + 's'}`);
  console.log(x.id.padEnd(3), x.name.padEnd(19), cells.join(' | '), `| glitch ${(x.glitch * 100).toFixed(0)}% | FA/10min ${x.fa.toFixed(2)}`);
}
