// Runs calibration + a Monte Carlo benchmark without a browser and prints a results table.
// Works under Node and under the JavaScriptCore shell (macOS, no Node needed):
//   node tools/headless-bench.mjs [trials] [spread]
//   /System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc -m tools/headless-bench.mjs -- [trials] [spread]
// The output is plain text and identical in both engines; tests/run.sh compares the 30-trial run
// against tests/baseline/bench-30.txt. `spread` adds the threshold range over 5 calibration seeds (slow).
//
// What it does
//   0. Frames carry azimuth + elevation per receiver (broadcast.js); D6 and D8 use both, D8 inflates bearing noise within 150 m of a receiver.
//   1. Calibration PER FLIGHT MODE: honest 3-D autopilot flights in each mode (beginner, FPV), replayed with
//      fresh noise; each mode gets its own thresholds that give the target alarm-EPISODE rate in that mode.
//   2. Held-out false alarms: different flights and noise, every detector, per mode (episodes per 10 min).
//   3. Benchmark on the held-out flights, per mode: Jump A, Jump B, Drift, GPS glitch.
//      Cells: share caught within Tmax [95% Wilson CI] · hits/scored trials · median delay ('-' with fewer than
//      minHits hits). False-alarm rates carry an exact Poisson 95% CI.
//      Trials where the detector was already alarming at onset are flagged ("fN") and not scored.
import { CFG, DEFAULTS, DETECTORS } from '../js/config.js';
import { genHonestSet } from '../js/autopilot3d.js';
import { calibrateByMode, collectHonest, falseAlarmsByMode, hFor } from '../js/calibrate.js';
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
const C = CFG.calib, TEST_SEED = 201, TEST_MIN = 60, FA_PASSES = 2;
const r2 = v => +v.toFixed(2);

// 1. Calibration, one set of thresholds per flight mode
const { hm, col } = calibrateByMode(genHonestSet(C.seed, C.minutesPerMode), opts, { seed: C.noiseSeed, passes: C.passes });
out(`calibration: autopilot3d genHonestSet(${C.seed}, ${C.minutesPerMode} min per mode) x ${C.passes} noise passes,`,
  `${Math.round(col.minutes)} min scored; target ${opts.faPerTenMin} alarm episode per 10 min, calibrated per mode`);
for (const m of Object.keys(hm)) out(`thresholds ${m.padEnd(8)}`, JSON.stringify(Object.fromEntries(DETECTORS.map(d => [d.id, r2(hm[m][d.id])]))));
if (argv[1] === 'spread') {
  const H = [0, 1, 2, 3, 4].map(s => calibrateByMode(genHonestSet(C.seed + 100 * s, C.minutesPerMode), opts, { seed: C.noiseSeed + s, passes: C.passes }).hm);
  for (const m of Object.keys(hm)) out(`threshold spread over 5 calibration seeds, ${m}`, DETECTORS.map(d => { const v = H.map(x => x[m][d.id]); return `${d.id} ${Math.min(...v).toFixed(2)}-${Math.max(...v).toFixed(2)}`; }).join(' '));
}

// 2. Held-out false alarms per mode, with exact Poisson 95% CI
const test = genHonestSet(TEST_SEED, TEST_MIN);
const fa = falseAlarmsByMode(collectHonest(test, opts, 5, FA_PASSES, hm), hm);
out(`held-out FA/10min [95% CI] (genHonestSet(${TEST_SEED}, ${TEST_MIN} min per mode) x ${FA_PASSES} passes; episodes in brackets):`);
for (const m of Object.keys(fa)) out(`  ${m.padEnd(8)}`, DETECTORS.map(d => `${d.id} ${fa[m][d.id].rate.toFixed(2)} [${fa[m][d.id].ci.map(r2).join('-')}] (${fa[m][d.id].n})`).join(' | '));

// 3. Benchmark per mode (each flight uses its own mode's thresholds)
for (const tr of test) {
  const r = await runBench({ traj: tr, opts, h: hm, prm: opts, trials });
  out(`--- ${tr.mode}: ${trials} trials per attack, ${r.honestMin.toFixed(0)} min honest pre-roll`);
  for (const x of r.rows) {
    const cells = BENCH_TYPES.map(k => {
      const c = x[k];
      return `${k} ${(c.pd * 100).toFixed(0)}% [${(c.ci[0] * 100).toFixed(0)}-${(c.ci[1] * 100).toFixed(0)}] ${c.hits}/${c.n}${c.flagged ? ' f' + c.flagged : ''} ${c.med == null ? '-' : c.med.toFixed(1) + 's'}`;
    });
    out(x.id.padEnd(3), x.name.padEnd(19), cells.join(' | '), `| glitch ${(x.glitch * 100).toFixed(0)}% | FA/10min ${x.fa.toFixed(1)} [${x.faCI.map(r2).join('-')}] (${x.faN})`);
  }
}
