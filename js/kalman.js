// Constant-velocity Kalman filter on the broadcast positions (same structure as AE353 HW5).
// The x and y axes are independent, so each axis carries its own 2-state filter:
//   state  [p, v],   A = [[1, dt], [0, 1]],   C = [1, 0]
//   Q = σa² [[dt⁴/4, dt³/2], [dt³/2, dt²]]   (white-noise acceleration, i.e. the pilot)
//   R = σp²                                   (GPS noise)
// Covariance per axis is stored as [P11, P12, P22].

export class KF2D {
  constructor(sigA, sigP) { this.sigA = sigA; this.R = sigP * sigP; this.ready = false; }

  init(pos) {
    this.x = [[pos[0], 0], [pos[1], 0]];
    this.P = [[this.R, 0, 100], [this.R, 0, 100]];
    this.ready = true;
  }

  // Step 1 — predict: push estimate and uncertainty forward with the motion model.
  predict(dt) {
    const q = this.sigA * this.sigA;
    for (let i = 0; i < 2; i++) {
      const x = this.x[i], P = this.P[i];
      x[0] += dt * x[1];
      const [a, b, d] = P;
      P[0] = a + 2 * dt * b + dt * dt * d + q * dt ** 4 / 4;
      P[1] = b + dt * d + q * dt ** 3 / 2;
      P[2] = d + q * dt * dt;
    }
  }

  // Step 2 — innovation ν = z − C x̂⁻ and its covariance S = C P⁻ Cᵀ + R.
  // NIS ε = νᵀ S⁻¹ ν is χ² with 2 degrees of freedom when the broadcast is honest.
  innov(z) {
    const nu = [], S = [];
    for (let i = 0; i < 2; i++) { nu.push(z[i] - this.x[i][0]); S.push(this.P[i][0] + this.R); }
    return { nu, S, eps: nu[0] ** 2 / S[0] + nu[1] ** 2 / S[1] };
  }

  // Step 3 — correct with gain K = P⁻ Cᵀ S⁻¹.
  update(inn) {
    for (let i = 0; i < 2; i++) {
      const P = this.P[i], x = this.x[i], S = inn.S[i], nu = inn.nu[i];
      const ka = P[0] / S, kb = P[1] / S;
      x[0] += ka * nu;
      x[1] += kb * nu;
      const [a, b, d] = P;
      P[0] = a - a * a / S;
      P[1] = b - a * b / S;
      P[2] = d - b * b / S;
    }
  }

  pos() { return [this.x[0][0], this.x[1][0]]; }
  sigPos() { return [Math.sqrt(this.P[0][0]), Math.sqrt(this.P[1][0])]; }
}

// ---------------------------------------------------------------------------------------------
// KF3D: the same constant-velocity filter in 3-D, tuned loose enough for both flight modes.
// One 2-state filter per axis (x, y, z), each exactly like KF2D above:
//   state [p, v],  A = [[1, dt], [0, 1]],  C = [1, 0],  Q = σa² [[dt⁴/4, dt³/2], [dt³/2, dt²]]
// Why σa = 20 m/s²: the receiver can't see the flight mode, so one filter must stay consistent for
// beginner and acro flight (detection-design.md, E3). Altitude gets its own noise R_z = σz²
// (vertical GPS error is larger than horizontal). NIS ε = Σ ν²/S is χ²(3) when the broadcast is honest.
//   new KF3D({ sigA = 20, sigP = 1.5, sigPz = 2.5, R })   R = [Rx, Ry, Rz] overrides sigP / sigPz
//   init(pos) · predict(dt) · innov(z) → {nu, S, eps, dof} · update(inn) · step(z, dt) → inn
// A 2-vector position works too (z axis dropped, dof = 2).
export class KF3D {
  constructor({ sigA = 20, sigP = 1.5, sigPz = 2.5, R } = {}) {
    this.sigA = sigA;
    this.R = R ? R.slice() : [sigP * sigP, sigP * sigP, sigPz * sigPz];
    this.ready = false;
  }

  init(pos) {
    this.dims = Math.min(3, pos.length);
    this.x = []; this.P = [];
    for (let i = 0; i < this.dims; i++) { this.x.push([pos[i], 0]); this.P.push([this.R[i], 0, 100]); }
    this.ready = true;
  }

  predict(dt) {
    const q = this.sigA * this.sigA;
    for (let i = 0; i < this.dims; i++) {
      const x = this.x[i], P = this.P[i];
      x[0] += dt * x[1];
      const [a, b, d] = P;
      P[0] = a + 2 * dt * b + dt * dt * d + q * dt ** 4 / 4;
      P[1] = b + dt * d + q * dt ** 3 / 2;
      P[2] = d + q * dt * dt;
    }
  }

  innov(z) {
    const nu = [], S = [];
    let eps = 0;
    for (let i = 0; i < this.dims; i++) {
      nu.push(z[i] - this.x[i][0]); S.push(this.P[i][0] + this.R[i]);
      eps += nu[i] * nu[i] / S[i];
    }
    return { nu, S, eps, dof: this.dims };
  }

  update(inn) {
    for (let i = 0; i < this.dims; i++) {
      const P = this.P[i], x = this.x[i], S = inn.S[i], nu = inn.nu[i];
      x[0] += P[0] / S * nu;
      x[1] += P[1] / S * nu;
      const [a, b, d] = P;
      P[0] = a - a * a / S;
      P[1] = b - a * b / S;
      P[2] = d - b * b / S;
    }
  }

  step(z, dt) { this.predict(dt); const inn = this.innov(z); this.update(inn); return inn; }

  pos() { return this.x.map(r => r[0]); }
  vel() { return this.x.map(r => r[1]); }
  sigPos() { return this.P.map(P => Math.sqrt(P[0])); }
}

// ---------------------------------------------------------------------------------------------
// BiasEKF (detector D8): estimate the lie itself.
// State x = [p_x, p_y, p_z, v_x, v_y, v_z, b_x, b_y]  (true position, velocity, broadcast offset).
//   Dynamics:  p' = v,  v' = w_a (σa),  b' = w_b (random walk, q_b m²/s)
//   Broadcast: z = p + b + n   (b_z = 0: azimuth-only bearings can't observe an altitude offset)
//   Bearing from receiver i: θᵢ = atan2(p_y − r_y, p_x − r_x) + n(σθ). The radio wave leaves the
//   REAL drone, so the bearing sees p, not p + b. That is what makes b observable:
//   broadcast alone gives only p + b; two non-parallel bearings pin p, so b = z − p.
//   Linearised: H = [−Δy/ρ², Δx/ρ², 0, 0, 0, 0, 0, 0]; innovation wrapped to (−π, π].
// Scalar sequential updates in Joseph form (keeps P symmetric positive definite).
// Statistic T = b̂ᵀ P_bb⁻¹ b̂, ≈ χ²(2) when the broadcast is honest.
// Truth firewall: it reads only frame.{t, pos, bearings} and the fixed receiver sites.
//   new BiasEKF({ receivers, sigA = 20, qb = 2, sigP = 1.5, sigPz = 2.5, bearingSigDeg = 1.5,
//                 Pb0 = 400, Pv0 = 100, rhoMin = 20 })
//   step(frame) → { T, b, Pbb, p, v, nisPos, nisBrg, nBrg } (null for a frame that is not newer)
const wrapPi = a => Math.atan2(Math.sin(a), Math.cos(a));
const NX = 8;

export class BiasEKF {
  constructor({ receivers, sigA = 20, qb = 2, sigP = 1.5, sigPz = 2.5, bearingSigDeg = 1.5,
                Pb0 = 400, Pv0 = 100, rhoMin = 20 } = {}) {
    if (!Array.isArray(receivers)) throw new Error('BiasEKF needs the receiver sites');
    this.rx = new Map(receivers.map(r => [r.id, { x: r.x, y: r.y }]));
    this.sigA = sigA; this.qb = qb; this.Pb0 = Pb0; this.Pv0 = Pv0; this.rhoMin = rhoMin;
    this.Rp = [sigP * sigP, sigP * sigP, sigPz * sigPz];
    this.Rth = (bearingSigDeg * Math.PI / 180) ** 2;
    this.ready = false; this.t = null;
  }

  // First frame: p = z − b with b ~ N(0, Pb0), so P_pp = σp² + Pb0 and P_pb = −Pb0.
  // The strong correlation lets an offset present from the first packet still be estimated.
  init(pos) {
    this.x = [pos[0], pos[1], pos.length > 2 ? pos[2] : 0, 0, 0, 0, 0, 0];
    const P = Array.from({ length: NX }, () => new Array(NX).fill(0));
    P[0][0] = this.Rp[0] + this.Pb0; P[1][1] = this.Rp[1] + this.Pb0; P[2][2] = this.Rp[2];
    P[3][3] = P[4][4] = P[5][5] = this.Pv0;
    P[6][6] = P[7][7] = this.Pb0;
    P[0][6] = P[6][0] = -this.Pb0; P[1][7] = P[7][1] = -this.Pb0;
    this.P = P; this.ready = true;
  }

  predict(dt) {
    const x = this.x, P = this.P, q = this.sigA * this.sigA;
    for (let i = 0; i < 3; i++) x[i] += dt * x[i + 3];
    // P ← F P Fᵀ with F = I + dt·(p ← v): rows first, then columns
    for (let i = 0; i < 3; i++) for (let c = 0; c < NX; c++) P[i][c] += dt * P[i + 3][c];
    for (let i = 0; i < 3; i++) for (let r = 0; r < NX; r++) P[r][i] += dt * P[r][i + 3];
    for (let i = 0; i < 3; i++) {
      const j = i + 3;
      P[i][i] += q * dt ** 4 / 4; P[i][j] += q * dt ** 3 / 2; P[j][i] += q * dt ** 3 / 2; P[j][j] += q * dt * dt;
    }
    P[6][6] += this.qb * dt; P[7][7] += this.qb * dt;
  }

  // Scalar update with measurement row H, innovation nu, noise variance r. Returns ν²/S.
  upd(H, nu, r) {
    const P = this.P, x = this.x;
    const PH = P.map(row => row.reduce((s, v, k) => s + v * H[k], 0));
    const S = H.reduce((s, v, k) => s + v * PH[k], 0) + r;
    const K = PH.map(v => v / S);
    for (let i = 0; i < NX; i++) x[i] += K[i] * nu;
    // Joseph form: P ← (I − K H) P (I − K H)ᵀ + K r Kᵀ
    const A = Array.from({ length: NX }, (_, i) => H.map((h, j) => (i === j ? 1 : 0) - K[i] * h));
    const AP = A.map(row => P[0].map((_, j) => row.reduce((s, v, k) => s + v * P[k][j], 0)));
    for (let i = 0; i < NX; i++) for (let j = i; j < NX; j++) {
      let s = r * K[i] * K[j];
      for (let k = 0; k < NX; k++) s += AP[i][k] * A[j][k];
      P[i][j] = P[j][i] = s;
    }
    return nu * nu / S;
  }

  // Bearing updates: linearised at the current (already corrected) estimate of the TRUE position.
  bearings(list) {
    let nis = 0, n = 0;
    for (const b of list || []) {
      const r = this.rx.get(b.rid);
      if (!r || !Number.isFinite(b.theta)) continue;
      const dx = this.x[0] - r.x, dy = this.x[1] - r.y;
      const rho2 = Math.max(this.rhoMin * this.rhoMin, dx * dx + dy * dy);
      nis += this.upd([-dy / rho2, dx / rho2, 0, 0, 0, 0, 0, 0], wrapPi(b.theta - Math.atan2(dy, dx)), this.Rth);
      n++;
    }
    return { nis, n };
  }

  step(frame) {
    const pos = frame.pos;
    let nisPos = 0;
    if (!this.ready) {
      this.init(pos);
    } else {
      const dt = frame.t - this.t;
      if (!(dt > 0)) return null;
      this.predict(dt);
      nisPos += this.upd([1, 0, 0, 0, 0, 0, 1, 0], pos[0] - this.x[0] - this.x[6], this.Rp[0]);
      nisPos += this.upd([0, 1, 0, 0, 0, 0, 0, 1], pos[1] - this.x[1] - this.x[7], this.Rp[1]);
      if (pos.length > 2) nisPos += this.upd([0, 0, 1, 0, 0, 0, 0, 0], pos[2] - this.x[2], this.Rp[2]);
    }
    this.t = frame.t;
    const brg = this.bearings(frame.bearings);
    return { T: this.stat(), b: this.bias(), Pbb: this.Pbb(), p: this.x.slice(0, 3), v: this.x.slice(3, 6),
             nisPos, nisBrg: brg.nis, nBrg: brg.n };
  }

  bias() { return [this.x[6], this.x[7]]; }
  Pbb() { return [[this.P[6][6], this.P[6][7]], [this.P[7][6], this.P[7][7]]]; }
  // T = b̂ᵀ P_bb⁻¹ b̂ (2×2 inverse written out)
  stat() {
    const a = this.P[6][6], c = this.P[6][7], d = this.P[7][7], det = a * d - c * c;
    const bx = this.x[6], by = this.x[7];
    return (d * bx * bx - 2 * c * bx * by + a * by * by) / det;
  }
}
