// Fair comparison, step 2: Monte Carlo replay.
// Take a true flight (yours or the autopilot's), cut random windows out of it, start each
// attack at a random time, and record when each detector first alarms.
import { CFG, DETECTORS } from './config.js';
import { makeRng } from './rng.js';
import { makeAttack } from './attacks.js';
import { makeFrame } from './broadcast.js';
import { DetectorBank } from './detectors.js';
import { sampleTraj } from './traj.js';

export const BENCH_TYPES = ['jumpA', 'jumpB', 'drift'];

export async function runBench({ traj, opts, h, prm, trials, onProgress }) {
  const { preRoll, Tmax } = CFG.bench;
  const dtP = 1 / opts.rate, need = preRoll + 10 + Tmax;
  if (!traj || traj.T < need + 1) throw new Error(`Needs at least ${need + 1} s of flight`);
  const types = [...BENCH_TYPES, 'glitch'];
  const delays = {}, fa = {};
  for (const d of DETECTORS) fa[d.id] = 0;
  let honestMin = 0, done = 0;
  const total = types.length * trials;

  for (const [ti, type] of types.entries()) {
    delays[type] = {};
    for (const d of DETECTORS) delays[type][d.id] = [];
    for (let k = 0; k < trials; k++) {
      const rng = makeRng(4242 + k * 7919 + ti * 104729);
      const t0 = rng.uni(0, traj.T - need);
      const tOn = t0 + preRoll + rng.uni(0, 10), tEnd = tOn + Tmax;
      const bank = new DetectorBank(h, opts);
      const first = {}, prev = {};
      let att = null, seq = 0;
      for (let t = t0; t <= tEnd; t += dtP) {
        seq++;
        const tr = sampleTraj(traj, t);
        if (!att && t >= tOn) att = makeAttack(type, prm, rng, tr);
        if (att) att.update(dtP, tr);
        if (!att && bank.n > CFG.det.warmup) honestMin += dtP / 60;
        if (rng() < CFG.dropProb) continue;
        const s = bank.process(makeFrame(rng, t - t0, seq, tr, att, opts));   // detectors see the frame only
        if (!s) continue;
        for (const d of DETECTORS) {
          const al = s[d.id] > h[d.id];
          if (att) { if (al && first[d.id] === undefined) first[d.id] = t - tOn; }
          else if (al && !prev[d.id]) fa[d.id]++;
          prev[d.id] = al;
        }
      }
      for (const d of DETECTORS) delays[type][d.id].push(first[d.id]);
      if (++done % 8 === 0) { onProgress(done / total); await new Promise(r => setTimeout(r, 0)); }
    }
  }

  const rows = DETECTORS.map(d => {
    const r = { id: d.id, name: d.name };
    for (const type of BENCH_TYPES) {
      const arr = delays[type][d.id];
      const hit = arr.filter(x => x !== undefined).sort((a, b) => a - b);
      r[type] = { pd: hit.length / arr.length, med: hit.length ? hit[Math.floor((hit.length - 1) / 2)] : null };
    }
    const g = delays.glitch[d.id];
    r.glitch = g.filter(x => x !== undefined && x < 8).length / g.length;
    r.fa = fa[d.id] / Math.max(1e-9, honestMin) * 10;
    return r;
  });
  onProgress(1);
  return { trials, honestMin, rows };
}
