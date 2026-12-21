// Fair comparison, step 2: Monte Carlo replay.
// Take a true flight (yours or an autopilot's), cut random windows out of it, start each attack at a random
// time, and record when each detector first alarms. Thresholds come from calibrate.js, so every detector has
// the same false-alarm rate before speeds are compared.
//
// Scoring rules
//   - Clear at onset (TF-26): a detector already alarming on the last packet before the attack starts can't be
//     credited with a catch. That trial is FLAGGED for that detector and left out of its detection rate.
//   - Detection rate pd = hits / (trials − flagged); the median delay is over the hits and is shown only with
//     at least CFG.bench.minHits hits (TF-33). The hit count travels with every cell.
//   - False alarms are rising edges during honest flight (after warm-up, before onset) per 10 min; time during
//     and after a GPS glitch is not honest flight and is excluded (TF-31). The event count is returned too.
//   - GPS glitch column: share of (unflagged) glitch trials alarmed within 8 s of its start.
import { CFG, DETECTORS } from './config.js';
import { makeRng } from './rng.js';
import { makeAttack } from './attacks.js';
import { makeFrame } from './broadcast.js';
import { DetectorBank, addFused } from './detectors.js';
import { sampleTraj } from './traj.js';
import { hFor, poissonCI } from './calibrate.js';

export const BENCH_TYPES = ['jumpA', 'jumpB', 'drift'];
export const GLITCH_WINDOW = 8;   // s: an alarm this soon after a glitch starts counts as "alarmed on glitch"

// 95% Wilson interval of a share k/n.
export function wilson(k, n) {
  if (!n) return [0, 1];
  const z = 1.96, p = k / n, d = 1 + z * z / n, c = p + z * z / (2 * n), w = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
  return [Math.max(0, (c - w) / d), Math.min(1, (c + w) / d)];
}

// Row cell: { pd, med, hits, n, flagged }.  n = trials − flagged (the denominator of pd).
function cell(arr, flagged, minHits) {
  const hit = arr.filter((x, i) => !flagged[i] && x !== undefined).sort((a, b) => a - b);
  const nf = flagged.filter(Boolean).length, n = arr.length - nf;
  return {
    pd: n ? hit.length / n : 0,
    ci: wilson(hit.length, n),
    med: hit.length >= minHits ? hit[Math.floor((hit.length - 1) / 2)] : null,
    hits: hit.length, n, flagged: nf
  };
}

export async function runBench({ traj, opts, h: hIn, prm, trials, onProgress = () => {} }) {
  const { preRoll, Tmax, minHits } = CFG.bench;
  const dtP = 1 / opts.rate, need = preRoll + 10 + Tmax;
  if (!traj || traj.T < need + 1) throw new Error(`Needs at least ${need + 1} s of flight`);
  const h = hFor(hIn, traj.mode);   // flat h, or the thresholds of this flight's mode
  const types = [...BENCH_TYPES, 'glitch'];
  const delays = {}, flags = {}, fa = {};
  for (const d of DETECTORS) fa[d.id] = 0;
  let honestMin = 0, done = 0;
  const total = types.length * trials;
  const rx = { bearingSigDeg: opts.bearingSigDeg, rate: opts.rate };   // all the receiver side knows (TF-32)

  for (const [ti, type] of types.entries()) {
    delays[type] = {}; flags[type] = {};
    for (const d of DETECTORS) { delays[type][d.id] = []; flags[type][d.id] = []; }
    for (let k = 0; k < trials; k++) {
      const rng = makeRng(4242 + k * 7919 + ti * 104729);
      const t0 = rng.uni(0, traj.T - need);
      const tOn = t0 + preRoll + rng.uni(0, 10), tEnd = tOn + Tmax;
      const bank = new DetectorBank(h, rx);
      const first = {}, prev = {};
      let att = null, seq = 0, onset = null;
      for (let t = t0; t <= tEnd; t += dtP) {
        seq++;
        const tr = sampleTraj(traj, t);
        if (!att && t >= tOn) { att = makeAttack(type, prm, rng, tr); onset = { ...prev }; }
        if (att) att.update(dtP, tr);
        if (!att && bank.n > CFG.det.warmup) honestMin += dtP / 60;
        if (rng() < CFG.dropProb) continue;
        const s = addFused(bank.process(makeFrame(rng, t - t0, seq, tr, att, opts)), h);   // frame only
        if (!s) continue;
        for (const d of DETECTORS) {
          const al = s[d.id] > h[d.id];
          if (att) { if (al && first[d.id] === undefined) first[d.id] = t - tOn; }
          else if (al && !prev[d.id]) fa[d.id]++;
          prev[d.id] = al;
        }
      }
      for (const d of DETECTORS) {
        delays[type][d.id].push(first[d.id]);
        flags[type][d.id].push(!!(onset && onset[d.id]));
      }
      if (++done % 8 === 0) { onProgress(done / total); await new Promise(r => setTimeout(r, 0)); }
    }
  }

  const rows = DETECTORS.map(d => {
    const r = { id: d.id, name: d.name };
    for (const type of BENCH_TYPES) r[type] = cell(delays[type][d.id], flags[type][d.id], minHits);
    const g = delays.glitch[d.id], gf = flags.glitch[d.id];
    const gn = gf.filter(x => !x).length;
    r.glitch = gn ? g.filter((x, i) => !gf[i] && x !== undefined && x < GLITCH_WINDOW).length / gn : 0;
    r.glitchN = gn;
    r.faN = fa[d.id];
    r.faCI = poissonCI(fa[d.id], honestMin);
    r.fa = fa[d.id] / Math.max(1e-9, honestMin) * 10;
    return r;
  });
  onProgress(1);
  return { trials, honestMin, rows };
}
