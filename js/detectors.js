// DETECTION SIDE — this module must never see the truth.
// Its only input is a frame from broadcast.js: { t, seq, pos, vel, bearings }.
// Every detector turns the stream into one test statistic; an alarm is statistic > threshold.
import { CFG } from './config.js';
import { KF2D } from './kalman.js';

const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

export class DetectorBank {
  constructor(h, opts) {
    this.h = h;            // thresholds { D1..D7 }, set by calibration
    this.opts = opts;
    this.kf = new KF2D(CFG.kf.sigA, CFG.gps.sigP);
    this.n = 0;
    this.win = [];
    this.g5 = 0;           // CUSUM state on innovations
    this.g6 = 0;           // CUSUM state on bearing residuals
    this.last = null;
  }

  process(f) {
    this.n++;
    if (!this.last) { this.kf.init(f.pos); this.last = f; return null; }
    const dt = f.t - this.last.t;
    if (dt <= 0) return null;
    const s = {};

    // D1 — physics bound: how fast would the drone have had to fly between these two packets?
    const dp = [f.pos[0] - this.last.pos[0], f.pos[1] - this.last.pos[1]];
    s.D1 = Math.hypot(dp[0], dp[1]) / dt;

    // D2 — packet consistency: does the reported velocity match the change in reported position?
    s.D2 = Math.hypot(dp[0] / dt - (f.vel[0] + this.last.vel[0]) / 2,
                      dp[1] / dt - (f.vel[1] + this.last.vel[1]) / 2);

    // Kalman filter: predict, then compare the new packet with the prediction.
    this.kf.predict(dt);
    const inn = this.kf.innov(f.pos);

    // D3 — single-packet NIS
    s.D3 = inn.eps;
    // D4 — NIS summed over the last W packets (χ² with 2W dof when honest)
    this.win.push(inn.eps);
    if (this.win.length > CFG.det.W) this.win.shift();
    s.D4 = this.win.reduce((a, b) => a + b, 0);
    // D5 — CUSUM: g = max(0, g + ε − E[ε] − k). Honest ε averages 2, so g hovers near 0;
    // a persistent offset makes ε run above 2 + k and g climbs.
    this.g5 = Math.max(0, this.g5 + inn.eps - 2 - CFG.det.k5);
    s.D5 = this.g5;

    this.kf.update(inn);

    // D6 — RF bearing: the bearing points at the real emitter. Compare it with the bearing
    // the tracked (reported) position implies. Normalised residual² is χ² per receiver.
    const xh = this.kf.pos(), sp = this.kf.sigPos();
    const sig = this.opts.bearingSigDeg * Math.PI / 180;
    let chi = 0, m = 0;
    for (const b of f.bearings) {
      const r = CFG.receivers.find(q => q.id === b.rid);
      const pred = Math.atan2(xh[1] - r.y, xh[0] - r.x);
      const rho = Math.max(20, Math.hypot(xh[0] - r.x, xh[1] - r.y));
      const v = sig * sig + (sp[0] ** 2 + sp[1] ** 2) / 2 / (rho * rho);
      const e = wrap(b.theta - pred);
      chi += e * e / v;
      m++;
    }
    if (m) this.g6 = Math.max(0, this.g6 + chi - m - CFG.det.k6 * m / 2);
    s.D6 = this.g6;

    // D7 — fused: the worse of D5 and D6, each scaled by its own threshold.
    // It gets its OWN calibrated threshold, because OR-ing two detectors raises false alarms.
    s.D7 = Math.max(s.D5 / this.h.D5, s.D6 / this.h.D6);

    this.last = f;
    if (this.n <= CFG.det.warmup) { this.win.length = 0; this.g5 = 0; this.g6 = 0; return null; }
    return s;
  }
}
