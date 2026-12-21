// Unit checks for js/kalman.js (constant-velocity Kalman filter, one 2-state filter per axis).
// Run: node tests/unit-kalman.mjs   or   jsc -m tests/unit-kalman.mjs
//
// Why two kinds of truth:
//  - A straight line (no acceleration) shows the estimate converges and stays unbiased.
//  - NIS is χ²(2) with mean 2 only when the truth follows the filter's own model, i.e. white
//    acceleration with σa = sigA held over each interval (that is exactly what Q assumes).
//    On a straight line the filter expects manoeuvres that never come, so NIS runs below 2
//    (printed as info; not a bug, thresholds are calibrated empirically).
import { KF2D } from '../js/kalman.js';
import { makeRng } from '../js/rng.js';
import { CFG } from '../js/config.js';
import { check, info, finish } from './lib/harness.mjs';

const f = (x, n = 3) => x.toFixed(n);
// KF2D is the original 2-D filter, kept as the reference KF3D is checked against (tests/unit-kf3d.mjs K1).
// The detectors now run KF3D with config kf.sigA = 20; these checks keep KF2D's original tuning (σa = 4)
// because K1a/K6 are statements about a tight filter (a loose one barely smooths a straight line).
const sigA = 4, sigP = CFG.gps.sigP;
const CHI2_2_95 = 5.991, CHI2_2_999 = 13.816;

// Simulate one run. truthAccel: σ of the white acceleration in the truth (0 = straight line).
// drop: probability a packet is missed (the gap then doubles dt, as in the sim).
function simulate({ seed, N, dt, filterSigA, truthAccel, drop = 0, skip = 20 }) {
  const rng = makeRng(seed);
  const kf = new KF2D(filterSigA, sigP);
  const p = [100, 200], v = [6, -3];
  let nis = 0, over = 0, n = 0, ep = 0, ev = 0, evx = 0, evy = 0, zerr = 0, gap = 0, psd = true;
  for (let k = 0; k < N; k++) {
    for (let i = 0; i < 2 && k > 0; i++) {
      const a = truthAccel * rng.gauss();                      // held over dt, so the truth matches Q
      p[i] += v[i] * dt + 0.5 * a * dt * dt; v[i] += a * dt;
    }
    gap += dt;
    if (k > 0 && rng() < drop) continue;
    const z = [p[0] + sigP * rng.gauss(), p[1] + sigP * rng.gauss()];
    if (!kf.ready) { kf.init(z); gap = 0; continue; }
    kf.predict(gap); gap = 0;
    const inn = kf.innov(z); kf.update(inn);
    for (const P of kf.P) if (!(P[0] > 0 && P[2] > 0 && P[0] * P[2] - P[1] * P[1] > 0)) psd = false;
    if (k < skip) continue;
    n++; nis += inn.eps; if (inn.eps > CHI2_2_95) over++;
    ep += (kf.x[0][0] - p[0]) ** 2 + (kf.x[1][0] - p[1]) ** 2;
    ev += (kf.x[0][1] - v[0]) ** 2 + (kf.x[1][1] - v[1]) ** 2;
    evx += kf.x[0][1] - v[0]; evy += kf.x[1][1] - v[1];
    zerr += (z[0] - p[0]) ** 2 + (z[1] - p[1]) ** 2;
  }
  return {
    kf, psd, n, nisMean: nis / n, pOver: over / n,
    posRms: Math.sqrt(ep / n / 2), velRms: Math.sqrt(ev / n / 2), measRms: Math.sqrt(zerr / n / 2),
    velBias: Math.hypot(evx / n, evy / n), finalVelErr: Math.hypot(kf.x[0][1] - v[0], kf.x[1][1] - v[1]),
    finalPosErr: Math.hypot(kf.x[0][0] - p[0], kf.x[1][0] - p[1])
  };
}

// K1. Straight line, the project's tuning (sigA = 4 m/s², σp = 1.5 m, 2 packets/s).
{
  const r = simulate({ seed: 101, N: 20000, dt: 0.5, filterSigA: sigA, truthAccel: 0 });
  check('K1a straight line: filtered position beats the raw packets', r.posRms < 0.9 * r.measRms && r.posRms < sigP,
    `position RMS ${f(r.posRms)} m vs raw ${f(r.measRms)} m`);
  check('K1b straight line: velocity estimate is unbiased (mean error < 0.05 m/s)', r.velBias < 0.05,
    `mean velocity error ${f(r.velBias)} m/s, RMS ${f(r.velRms)} m/s`);
  const sp = r.kf.sigPos()[0], sv = Math.sqrt(r.kf.P[0][2]);
  check('K1c straight line: actual errors are no bigger than the filter claims', r.posRms <= 1.05 * sp && r.velRms <= 1.05 * sv,
    `pos RMS ${f(r.posRms)} ≤ σ ${f(sp)}, vel RMS ${f(r.velRms)} ≤ σ ${f(sv)}`);
  check('K1d covariance stays positive definite', r.psd);
  info(`straight-line NIS mean ${f(r.nisMean)} (below 2 because Q assumes ${sigA} m/s² manoeuvres)`);
}

// K2. Straight line with very little process noise: the estimate converges onto the truth.
{
  const r = simulate({ seed: 202, N: 2000, dt: 0.5, filterSigA: 0.01, truthAccel: 0 });
  check('K2 low process noise: velocity and position converge to the truth', r.finalVelErr < 0.05 && r.finalPosErr < 0.5,
    `after 2000 packets: velocity error ${f(r.finalVelErr)} m/s, position error ${f(r.finalPosErr)} m`);
}

// K3. Covariance reaches a steady state (Riccati recursion converges).
{
  const kf = new KF2D(sigA, sigP); kf.init([0, 0]);
  const snap = () => kf.P.map(P => [...P]);
  let a;
  for (let k = 0; k < 400; k++) { kf.predict(0.5); kf.update(kf.innov([0, 0])); if (k === 199) a = snap(); }
  const b = snap(); let d = 0;
  for (let i = 0; i < 2; i++) for (let j = 0; j < 3; j++) d = Math.max(d, Math.abs(a[i][j] - b[i][j]));
  check('K3 covariance converges to a steady state', d < 1e-9, `max change between packet 200 and 400: ${d.toExponential(2)}`);
}

// K4. Honest noise, truth follows the filter's model: NIS ~ χ²(2).
{
  const r = simulate({ seed: 303, N: 20000, dt: 0.5, filterSigA: sigA, truthAccel: sigA });
  check('K4a matched model: NIS mean ≈ 2 (±0.3)', Math.abs(r.nisMean - 2) < 0.3, `mean ${f(r.nisMean)} over ${r.n} packets`);
  check('K4b matched model: NIS exceeds the χ²(2) 95 % point about 5 % of the time', Math.abs(r.pOver - 0.05) < 0.015,
    `${f(r.pOver * 100, 2)} %`);
}

// K5. Same with 5 % dropped packets (variable dt, as in the sim).
{
  const r = simulate({ seed: 404, N: 20000, dt: 0.5, filterSigA: sigA, truthAccel: sigA, drop: CFG.dropProb });
  check('K5 matched model with dropped packets: NIS mean ≈ 2 (±0.3)', Math.abs(r.nisMean - 2) < 0.3 && r.psd,
    `mean ${f(r.nisMean)} over ${r.n} packets`);
}

// K6. A sudden 30 m position jump stands far outside the honest NIS distribution.
{
  const kf = new KF2D(sigA, sigP); const rng = makeRng(505);
  let p = 0; kf.init([p, 0]);
  for (let k = 0; k < 100; k++) { p += 5 * 0.5; kf.predict(0.5); kf.update(kf.innov([p + sigP * rng.gauss(), sigP * rng.gauss()])); }
  kf.predict(0.5); p += 2.5;
  const eps = kf.innov([p + 30, 0]).eps;
  check('K6 a 30 m jump gives NIS far above the χ²(2) 99.9 % point', eps > 3 * CHI2_2_999, `NIS ${f(eps, 1)}`);
}

finish('unit-kalman');
