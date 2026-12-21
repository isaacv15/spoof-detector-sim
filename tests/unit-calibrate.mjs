// Unit checks for js/calibrate.js (episode-rate, per-mode thresholds) and js/benchmark.js (scoring rules).
// Run: node tests/unit-calibrate.mjs   or   jsc -m tests/unit-calibrate.mjs
//
// What each group shows, and why it can fail:
//  - C1–C3: thresholds are set on alarm EPISODES (rising edges), the unit the benchmark and the board count (TF-27);
//    D5 is calibrated by replaying its capped/reset CUSUM at each candidate threshold, so the in-sample episode
//    count of the live bank matches the target exactly; fused D7 is calibrated as one unit (TF-3).
//  - C4: per-mode thresholds differ (FPV needs higher D3–D5); the flat rule 'worst' is their max.
//  - C5: held-out flights (different seeds): every detector's false-alarm rate per mode stays near or below target.
//  - C6–C8: benchmark scoring: a detector alarming at onset is flagged, not credited (TF-26); medians need
//    minHits hits (TF-33); honest time excludes everything after an attack or glitch starts (TF-31).
import { CFG, DEFAULTS, DETECTORS } from '../js/config.js';
import { genHonestSet, genQuadTraj } from '../js/autopilot3d.js';
import { calibrate, calibrateByMode, poissonCI, hFor, collectHonest, thresholdsFrom, countEpisodes, falseAlarmsByMode, targetEpisodes } from '../js/calibrate.js';
import { runBench } from '../js/benchmark.js';
import { check, info, finish, now } from './lib/harness.mjs';

const T0 = now();
const opts = { ...DEFAULTS };
const f = (x, n = 2) => (Number.isFinite(x) ? x.toFixed(n) : String(x));
const ids = DETECTORS.map(d => d.id);

// C1. countEpisodes counts rising edges, not packets above the threshold.
{
  const s = Float64Array.from([0, 5, 6, 0, 7, 7, 7, 0, 0, 9]);
  check('C1 countEpisodes counts rising edges', countEpisodes(s, 4) === 3 && countEpisodes(s, 6.5) === 2 && countEpisodes(s, 8) === 1 && countEpisodes(s, 10) === 0,
    `h4 ${countEpisodes(s, 4)}, h6.5 ${countEpisodes(s, 6.5)}, h8 ${countEpisodes(s, 8)}, h10 ${countEpisodes(s, 10)}`);
}

// The shipped calibration (config.js calib): each mode on its own, 60 min each, 3 noise passes.
const C = CFG.calib;
const set = genHonestSet(C.seed, C.minutesPerMode);
const { hm, col } = calibrateByMode(set, opts, { seed: C.noiseSeed, passes: C.passes });
const modes = Object.keys(hm);
const h = hm.fpv;   // flat thresholds for the benchmark checks below
info(`calibration: ${Math.round(col.minutes)} min scored; ` + modes.map(m => `${m}: ${ids.map(id => `${id} ${f(hm[m][id])}`).join(' ')}`).join(' | '));

// C2. In-sample: re-collect the same honest set WITH each mode's thresholds (the live bank: D5 capped/reset,
//     D7 fused) and count episodes per mode. Every detector sits at its mode's target, never above it.
{
  const inS = falseAlarmsByMode(collectHonest(set, opts, C.noiseSeed, C.passes, hm), hm);
  const tgt = m => opts.faPerTenMin / 10 * inS[m].minutes;
  const bad = [];
  for (const m of modes) for (const id of ids) {
    const n = inS[m][id].n;
    if (!(n <= tgt(m) + 1e-9 && n >= Math.floor(tgt(m)) - 2)) bad.push(`${m} ${id} ${n}`);
  }
  check('C2 in-sample episodes per mode: ≤ target and within 2 of it, every detector incl. D5 and D7',
    bad.length === 0, modes.map(m => `${m} target ${f(tgt(m), 1)}: ` + ids.map(id => `${id} ${inS[m][id].n}`).join(' ')).join('; ') + (bad.length ? `; bad: ${bad.join(', ')}` : ''));
}

// C3. Episodes vs exceedances (TF-27): D4's alarms last several packets, so at its threshold the number of
//     packets above it is larger than the number of episodes. Calibrating on exceedances would have set it lower.
{
  const fpv = col.groupIdx.fpv.map(i => col.streams[i].D4);
  let exc = 0, ep = 0;
  for (const s of fpv) { for (const v of s) if (v > hm.fpv.D4) exc++; ep += countEpisodes(s, hm.fpv.D4); }
  check('C3 D4 at its threshold: packets above > episodes (episodes are what is calibrated)', exc > ep && ep > 0,
    `FPV: ${exc} packets above, ${ep} episodes (${f(exc / ep)} packets per episode)`);
}

// C4. The flat rule 'worst' is the max of the per-mode thresholds (fused D7 excluded: it is re-calibrated from the worst members), and the motion-model detectors (D3–D5)
//     need a higher threshold in FPV than in beginner flight (that is why per-mode thresholds exist).
{
  const hw = thresholdsFrom(col, opts, { rule: 'worst' });
  const bad = ids.filter(id => !DETECTORS.find(d => d.id === id).fuse).filter(id => Math.abs(hw[id] - Math.max(...modes.map(m => hm[m][id]))) > 1e-9 * Math.max(1, hw[id]));
  const gap = ['D3', 'D4', 'D5'].every(id => hm.fpv[id] > hm.beginner[id]);
  check('C4 worst = max over modes; FPV thresholds of D3–D5 above beginner', bad.length === 0 && gap,
    modes.map(m => `${m} ${ids.map(id => `${id} ${f(hm[m][id])}`).join(' ')}`).join(' | ') + (bad.length ? `; bad ${bad}` : ''));
}

// C5. Held-out flights and noise: per mode, every detector's FA/10 min not significantly outside [0.3, 2.5] × target (~10–20 events
//     per cell, so the Poisson noise is ±30%; the bounds are wide on purpose). The CI is reported.
{
  const fa = falseAlarmsByMode(collectHonest(genHonestSet(201, 60), opts, 5, 2, hm), hm);
  const tgt = opts.faPerTenMin;
  const bad = [];
  for (const m of Object.keys(fa)) for (const id of ids) {
    const { rate: r, ci } = fa[m][id];
    // fail only when the rate is SIGNIFICANTLY outside the band: its 95% CI lies wholly above 2.5x or below 0.3x target
    if (ci[0] > 2.5 * tgt || ci[1] < 0.3 * tgt) bad.push(`${m} ${id} ${f(r)} [${ci.map(x => f(x)).join('-')}]`);
  }
  for (const m of Object.keys(fa)) info(`held-out ${m.padEnd(8)} ${ids.map(id => `${id} ${f(fa[m][id].rate)} [${fa[m][id].ci.map(x => f(x)).join('-')}] (${fa[m][id].n})`).join(' ')}`);
  check('C5 held-out FA per mode within [0.3, 2.5]× target for every detector', bad.length === 0, bad.length ? bad.join(', ') : `${Math.round(fa.fpv.minutes)} min per mode`);
}

// C5b. Interval helpers: Poisson CI brackets the count and matches known values (n=0 over 10 min: [0, 3.69]).
{
  const [l0, u0] = poissonCI(0, 10), [l, u] = poissonCI(10, 10);
  check('C5b poissonCI', l0 === 0 && Math.abs(u0 - 3.689) < 0.01 && l < 10 && u > 10 && Math.abs(l - 4.795) < 0.02 && Math.abs(u - 18.39) < 0.05,
    `n=0 [${f(l0)}, ${f(u0)}]; n=10 [${f(l)}, ${f(u)}]; hFor ${hFor(hm, 'fpv') === hm.fpv && hFor(hm.fpv, 'x') === hm.fpv}`);
}

// Benchmark scoring on a short FPV flight.
const tr = genQuadTraj(321, 4, 'fpv');

// C6. Clear at onset: with D3's threshold at 0 it alarms on every packet, so every trial is flagged and none
//     is credited as a catch.
{
  const hz = { ...h, D3: 0 };
  const r = await runBench({ traj: tr, opts, h: hz, prm: opts, trials: 4 });
  const row = r.rows.find(x => x.id === 'D3');
  const ok = ['jumpA', 'jumpB', 'drift'].every(k => row[k].flagged === 4 && row[k].n === 0 && row[k].hits === 0 && row[k].med === null);
  check('C6 detector alarming at onset → trial flagged, not credited', ok,
    ['jumpA', 'jumpB', 'drift'].map(k => `${k} flagged ${row[k].flagged} n ${row[k].n} hits ${row[k].hits}`).join(', '));
}

// C7. Medians need at least minHits hits; with 3 trials no median is shown even though every jump is caught.
{
  const r = await runBench({ traj: tr, opts, h, prm: opts, trials: 3 });
  const row = r.rows.find(x => x.id === 'D3');
  check(`C7 median hidden with fewer than ${CFG.bench.minHits} hits`, row.jumpA.hits === 3 && row.jumpA.med === null && row.jumpA.pd === 1,
    `jumpA hits ${row.jumpA.hits}/${row.jumpA.n}, median ${row.jumpA.med}`);
}

// C8. Honest time = pre-roll only (after warm-up, before onset): never more than (preRoll + 10) s per trial,
//     so glitch and attack time can't be counted as honest flight.
{
  const trials = 5, r = await runBench({ traj: tr, opts, h, prm: opts, trials });
  const max = 4 * trials * (CFG.bench.preRoll + 10) / 60, min = 4 * trials * (CFG.bench.preRoll - 3) / 60;
  check('C8 honest minutes come from the pre-roll only', r.honestMin <= max && r.honestMin >= min,
    `${f(r.honestMin)} min over ${4 * trials} trials (bounds ${f(min)}–${f(max)})`);
}

info(`target episodes on the calibration set: ${f(targetEpisodes(col, opts), 1)}; runtime ${f((now() - T0) / 1000)} s`);
finish('unit-calibrate');
