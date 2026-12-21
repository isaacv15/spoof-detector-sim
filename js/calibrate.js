// Fair comparison, step 1: give every detector the SAME false-alarm rate.
// Fly honest flights (no spoof), replay them with fresh GPS and RF noise, and set each threshold so the
// detector raises the target number of alarm EPISODES (rising edges: clear → alarm) per 10 min. Episodes are
// what the benchmark and the live board count, so a detector whose alarms last several packets gets the same
// scored rate as one whose alarms last one packet (TF-27).
//
// Per flight mode: thresholds are calibrated separately for each mode in the honest set (autopilot3d.js
// genHonestSet: beginner + FPV), so the false-alarm target holds in each mode (the mode is known to the sim
// that picks the thresholds, not to the detectors). A flat h ({D2: .., ...}) still works everywhere an h is
// taken (rule 'worst': one threshold, the largest over the modes; used for recorded flights, which have no mode).
//
// How the code is laid out
//   collectHonest(trajs, opts, seed, passes, h?)  replay → per-track statistic streams (+ fused ones if h is given)
//   thresholdsFrom(col, opts, {rule})            episode-rate thresholds for every detector in config.js DETECTORS:
//                                                D5 by replaying its CUSUM at each candidate threshold, each fused
//                                                detector from its members' thresholds; per flight mode, and the
//                                                largest kept (rule 'worst') so the target holds in every mode
//   thresholdsByMode(col, opts)                  { mode: h }: each mode's own thresholds
//   calibrate(trajs, opts, {seed, passes})        both steps → { h, col } (h flat, rule 'worst' by default)
//   calibrateByMode(trajs, opts, {seed, passes})  both steps → { hm, col } (hm = { mode: h })
//   hFor(h, mode)                                the flat h for a mode, from a flat h or a { mode: h } map
//   poissonCI(n, minutes)                        95% interval of an episode rate per 10 min
//   falseAlarms(col, h)                          episodes per 10 min per detector (held-out check)
//   countEpisodes(stream, h)                     rising edges of stream > h
import { CFG, DETECTORS } from './config.js';
import { makeRng } from './rng.js';
import { makeFrame } from './broadcast.js';
import { DetectorBank, BANK_IDS, FUSED, cusumStep, fuse, addFused } from './detectors.js';
import { sampleTraj } from './traj.js';

export { fuse, addFused };

// h is either flat ({ D2: .. }) or a per-mode map ({ beginner: {..}, fpv: {..} }); this picks the flat one.
export const isFlat = h => !!h && typeof h.D2 === 'number';
export function hFor(h, mode) {
  if (!h || isFlat(h)) return h;
  return h[mode] || h[Object.keys(h)[0]];
}

// Exact (Garwood) 95% interval of a Poisson count n over `minutes`, as rates per 10 min.
export function poissonCI(n, minutes) {
  const cdf = (k, m) => { let t = Math.exp(-m), s = t; for (let i = 1; i <= k; i++) { t *= m / i; s += t; } return s; };
  const solve = f => { let lo = 0, hi = 10 + 10 * n + 20; for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; if (f(m)) lo = m; else hi = m; } return lo; };
  const lo = n === 0 ? 0 : solve(m => 1 - cdf(n - 1, m) < 0.025);   // smallest mean with P(X ≥ n) ≥ 0.025
  const hi = solve(m => cdf(n, m) > 0.025);                            // largest mean with P(X ≤ n) ≥ 0.025
  const k = 10 / Math.max(1e-9, minutes);
  return [lo * k, hi * k];
}

// Replays each true trajectory `passes` times with fresh noise; each replay is its own track (fresh bank).
// trajs: one trajectory or an array (e.g. genHonestSet output, or the Recorder's segments: never splice them).
// Returns { streams: [{ id: Float64Array }], streamMinutes, groupIdx: { mode: [stream indices] }, minutes, dof }. minutes = scored honest time: transmitted time after
// the warm-up, counted the same way as the benchmark. With thresholds h, the bank runs D5 with its live cap/reset
// and the fused streams are added, so the streams are exactly what live scoring sees.
export function collectHonest(trajs, opts, seed, passes, h = null) {
  if (!Array.isArray(trajs)) trajs = [trajs];
  const rng = makeRng(seed);
  const dtP = 1 / opts.rate;
  const ids = [...BANK_IDS, ...(h ? FUSED.map(d => d.id) : [])];
  const hAll = h;
  const streams = [], streamMinutes = [], groupIdx = {};
  let minutes = 0, dof = 3;
  for (const traj of trajs) {
    const group = traj.mode || 'all';
    const h = hFor(hAll, traj.mode);   // flat h, or this mode's thresholds
    for (let pass = 0; pass < passes; pass++) {
      const m0 = minutes;
      const bank = new DetectorBank(h, opts);
      const cols = {};
      for (const id of ids) cols[id] = [];
      let seq = 0;
      for (let t = 0; t < traj.T; t += dtP) {
        seq++;
        if (bank.n > CFG.det.warmup) minutes += dtP / 60;
        if (rng() < CFG.dropProb) continue;
        const s = bank.process(makeFrame(rng, t, seq, sampleTraj(traj, t), null, opts));
        if (!s) continue;
        if (h) addFused(s, h);
        for (const id of ids) cols[id].push(s[id]);
      }
      if (bank.kf.ready) dof = bank.kf.dims;
      const st = {};
      for (const id of ids) st[id] = Float64Array.from(cols[id]);
      (groupIdx[group] = groupIdx[group] || []).push(streams.length);
      streams.push(st);
      streamMinutes.push(minutes - m0);
    }
  }
  return {
    streams, streamMinutes, groupIdx, minutes, dof,
    // Pooled per-packet values (all tracks), for histograms and old callers.
    get stats() {
      const o = {};
      for (const id of Object.keys(streams[0] || {})) o[id] = streams.flatMap(s => Array.from(s[id]));
      return o;
    }
  };
}

// Rising edges of `stream > h` (a stream starts clear, like a new track).
export function countEpisodes(stream, h) {
  let n = 0, prev = false;
  for (let k = 0; k < stream.length; k++) { const al = stream[k] > h; if (al && !prev) n++; prev = al; }
  return n;
}

// D5 at threshold h: replay the CUSUM (with its h-dependent cap and reset) on the stored D3 stream.
function d5Episodes(d3, dof, h) {
  const st = { g: 0, al: false };
  let n = 0;
  for (let k = 0; k < d3.length; k++) { const was = st.al; cusumStep(st, d3[k], dof, h); if (st.al && !was) n++; }
  return n;
}

// Smallest threshold whose episode count is at most `target`. count(h) is not strictly monotone (raising h
// can split one episode into two), so this is a bisection on the crossing, to relative precision 1e-6.
function bisect(count, target, hi) {
  let lo = 0;
  if (!(hi > 0)) return 1e-9;
  while (count(hi) > target) hi *= 2;
  for (let it = 0; it < 60 && hi - lo > 1e-6 * hi; it++) {
    const m = (lo + hi) / 2;
    if (count(m) > target) lo = m; else hi = m;
  }
  return hi;
}

const maxOf = streams => { let m = 0; for (const s of streams) for (let k = 0; k < s.length; k++) if (s[k] > m) m = s[k]; return m; };

// Allowed episodes over the honest set: target rate × scored minutes.
export function targetEpisodes(col, opts) { return opts.faPerTenMin / 10 * col.minutes; }

// One detector's threshold on one group of streams.
function thresholdOne(id, streams, minutes, dof, h, opts) {
  const target = opts.faPerTenMin / 10 * minutes;
  const fused = FUSED.find(d => d.id === id);
  if (id === 'D5') {
    const d3 = streams.map(s => s.D3);
    // Without a cap the CUSUM can only be larger, so its maximum bounds the search.
    let hi = 1;
    for (const s of d3) { const st = { g: 0, al: false }; for (const e of s) hi = Math.max(hi, cusumStep(st, e, dof, Infinity)); }
    return bisect(x => d3.reduce((n, s) => n + d5Episodes(s, dof, x), 0), target, hi);
  }
  const ss = !fused ? streams.map(s => s[id]) : streams.map(s => {
    const out = new Float64Array(s[fused.fuse[0]].length), row = {};
    for (let k = 0; k < out.length; k++) { for (const m of fused.fuse) row[m] = s[m][k]; out[k] = fuse(row, h, fused.fuse); }
    return out;
  });
  return bisect(x => ss.reduce((n, s) => n + countEpisodes(s, x), 0), target, maxOf(ss));
}

// Thresholds for every detector in DETECTORS (fused ones after their members).
// The honest set is split into groups by flight mode (trajectory .mode; a recorded flight is one group).
// rule 'worst' (default): each threshold is the largest of the per-group thresholds, so the false-alarm
//   target holds in EVERY mode, the mode the receiver can't see included. The gentler mode then runs below
//   target for detectors that depend on the motion model (D3–D5).
// rule 'pooled': one threshold for all groups together (the target holds on average over the modes).
export function thresholdsFrom(col, opts, { rule = 'worst' } = {}) {
  const groups = rule === 'pooled' || !col.groupIdx ? [col.streams.map((_, i) => i)] : Object.values(col.groupIdx);
  const h = {};
  for (const d of DETECTORS) {
    let best = 0;
    for (const idx of groups) {
      const ss = idx.map(i => col.streams[i]);
      const min = col.streamMinutes ? idx.reduce((a, i) => a + col.streamMinutes[i], 0) : col.minutes;
      best = Math.max(best, thresholdOne(d.id, ss, min, col.dof, h, opts));
    }
    h[d.id] = best;
  }
  return h;
}

// Per-mode thresholds: { mode: h }, each from that mode's flights alone (fused detectors from the mode's own members).
export function thresholdsByMode(col, opts) {
  const out = {};
  for (const [g, idx] of Object.entries(col.groupIdx)) {
    const ss = idx.map(i => col.streams[i]);
    const min = idx.reduce((a, i) => a + col.streamMinutes[i], 0), h = {};
    for (const d of DETECTORS) h[d.id] = thresholdOne(d.id, ss, min, col.dof, h, opts);
    out[g] = h;
  }
  return out;
}

export function calibrateByMode(trajs, opts, { seed = CFG.calib.noiseSeed, passes = CFG.calib.passes } = {}) {
  const col = collectHonest(trajs, opts, seed, passes);
  return { hm: thresholdsByMode(col, opts), col };
}

// Both steps. trajs: the honest set; seed: noise seed; passes: noise replays per trajectory.
export function calibrate(trajs, opts, { seed = CFG.calib.noiseSeed, passes = CFG.calib.passes, rule = 'worst' } = {}) {
  const col = collectHonest(trajs, opts, seed, passes);
  return { h: thresholdsFrom(col, opts, { rule }), col };
}

// Episodes per 10 min for every detector, on streams collected WITH thresholds h (collectHonest(..., h)).
// Returns { id: { rate, n } } plus minutes.
export function falseAlarms(col, h) {
  const out = { minutes: col.minutes };
  for (const d of DETECTORS) {
    const n = col.streams.reduce((a, s) => a + (s[d.id] ? countEpisodes(s[d.id], h[d.id]) : 0), 0);
    out[d.id] = { n, rate: n / Math.max(1e-9, col.minutes) * 10, ci: poissonCI(n, col.minutes) };
  }
  return out;
}

// The same per flight mode: { mode: falseAlarms(...) }.
export function falseAlarmsByMode(col, h) {
  const out = {};
  for (const [g, idx] of Object.entries(col.groupIdx)) {
    out[g] = falseAlarms({ streams: idx.map(i => col.streams[i]), minutes: idx.reduce((a, i) => a + col.streamMinutes[i], 0) }, hFor(h, g));
  }
  return out;
}
