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
