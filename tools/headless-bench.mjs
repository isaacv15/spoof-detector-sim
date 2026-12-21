// Runs calibration + a Monte Carlo benchmark without a browser and prints a results table.
// Works under Node and under the JavaScriptCore shell (macOS, no Node needed):
//   node tools/headless-bench.mjs [trials]
//   /System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc -m tools/headless-bench.mjs -- [trials]
// The output is plain text and identical in both engines; tests/run.sh compares the 30-trial run
// against tests/baseline/bench-30.txt.
import { DEFAULTS } from '../js/config.js';
import { genAutoTraj } from '../js/traj.js';
import { collectHonest, thresholdsFrom } from '../js/calibrate.js';
import { runBench, BENCH_TYPES } from '../js/benchmark.js';

// Environment: Node/Bun have `process`, Deno has `Deno`, the JSC shell has `print` and `arguments`.
const g = globalThis;
const isNode = !!(g.process && g.process.versions && g.process.versions.node);
const argv = isNode ? g.process.argv.slice(2)
  : g.Deno ? g.Deno.args
  : g.scriptArgs ? Array.from(g.scriptArgs)
  : g.arguments ? Array.from(g.arguments) : [];
const out = (!isNode && typeof g.print === 'function' && typeof g.window === 'undefined')
  ? (...a) => g.print(a.join(' '))
  : (...a) => g.console.log(a.join(' '));

const trials = +(argv[0] || 60);
const opts = { ...DEFAULTS };
const h = thresholdsFrom(collectHonest(genAutoTraj(7, 30), opts, 11, 4), opts);
out('thresholds', JSON.stringify(Object.fromEntries(Object.entries(h).map(([k, v]) => [k, +v.toFixed(2)]))));
const r = await runBench({ traj: genAutoTraj(99, 20), opts, h, prm: opts, trials, onProgress: () => {} });
for (const x of r.rows) {
  const cells = BENCH_TYPES.map(k => `${k} ${(x[k].pd * 100).toFixed(0)}% ${x[k].med == null ? '-' : x[k].med.toFixed(1) + 's'}`);
  out(x.id.padEnd(3), x.name.padEnd(19), cells.join(' | '), `| glitch ${(x.glitch * 100).toFixed(0)}% | FA/10min ${x.fa.toFixed(2)}`);
}
