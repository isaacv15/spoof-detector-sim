// Fair comparison, step 1: give every detector the SAME false-alarm rate.
// Fly honest flights (no spoof), collect each detector's statistic on every packet,
// and set each threshold at the quantile that is exceeded about α times per minute.
import { CFG } from './config.js';
import { makeRng } from './rng.js';
import { makeFrame } from './broadcast.js';
import { DetectorBank } from './detectors.js';
import { sampleTraj } from './traj.js';

const quant = (arr, q) => {
  const a = Float64Array.from(arr).sort();
  return a[Math.min(a.length - 1, Math.floor(q * a.length))];
};

// Replays one true trajectory `passes` times, each with fresh GPS and RF noise.
export function collectHonest(traj, opts, seed, passes) {
  const rng = makeRng(seed);
  const stats = { D1: [], D2: [], D3: [], D4: [], D5: [], D6: [] };
  const dtP = 1 / opts.rate;
  for (let pass = 0; pass < passes; pass++) {
    const bank = new DetectorBank({ D5: Infinity, D6: Infinity }, opts);
    let seq = 0;
    for (let t = 0; t < traj.T; t += dtP) {
      seq++;
      if (rng() < CFG.dropProb) continue;
      const s = bank.process(makeFrame(rng, t, seq, sampleTraj(traj, t), null, opts));
      if (!s) continue;
      for (const k in stats) stats[k].push(s[k]);
    }
  }
  return { stats, minutes: passes * traj.T / 60 };
}

export function thresholdsFrom(col, opts) {
  const pktPerMin = 60 * opts.rate * (1 - CFG.dropProb);
  const p = Math.min(0.5, (opts.faPerTenMin / 10) / pktPerMin);   // allowed exceedance per packet
  const h = {};
  for (const k in col.stats) h[k] = quant(col.stats[k], 1 - p);
  h.D5 = Math.max(h.D5, 1);
  h.D6 = Math.max(h.D6, 1);
  const d7 = col.stats.D5.map((v, i) => Math.max(v / h.D5, col.stats.D6[i] / h.D6));
  h.D7 = Math.max(quant(d7, 1 - p), 0.5);
  return h;
}
