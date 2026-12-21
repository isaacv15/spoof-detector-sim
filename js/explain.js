// Plain-language and worked-math explanations of each detector, for the "How it works" / Learn panels.
// Plain strings only. Numbers match js/config.js and js/detectors.js (sigma_a 20, window 5, k5 2, cap5 2,
// glrWin 30 s, d8Warmup 10 s, qb 2, nearR 150 m). Detection side only: nothing here refers to the true state.

export const EXPLAIN = {
  D2: {
    eli5:
      'Every packet carries a position and a speed, and the two should tell the same story. D2 is like checking that the distance a car actually travelled matches what its speedometer said. If a spoofer moves the position but forgets to fake the speed, the story does not add up.',
    math:
`Given
  Two consecutive packets k-1 and k, with positions p, velocities v and time gap dt = t_k - t_(k-1).
  Honest GPS noise: sigma_p (1.5 m horizontal, 2.5 m vertical) and sigma_v (0.3 m/s).

Step 1. Per axis i (x, y, z), compare the position change with the average reported velocity.
  r_i = (p_i,k - p_i,k-1)/dt - (v_i,k + v_i,k-1)/2
  Why: if the drone moved at roughly the speeds it reported, the trapezoid average of the two velocities equals the average speed over the gap, so r_i is near 0.

Step 2. Work out how big r_i is when everything is honest.
  The position difference contains two position errors: variance 2 sigma_p^2 / dt^2 after dividing by dt.
  The averaged velocity contains two velocity errors halved: variance sigma_v^2 / 2.
  var(r_i) = 2 sigma_p,i^2 / dt^2 + sigma_v,i^2 / 2
  Why: independent errors add in variance, and each axis uses its own noise so the larger altitude noise does not swamp x and y.

Step 3. Normalise each axis by its own variance and add up.
  D2 = sum over i of r_i^2 / var(r_i)
  Why: a sum of three squared unit-variance values is chi-squared with 3 degrees of freedom when honest (mean 3).

Meaning
  A large D2 says the packet disagrees with itself. It needs no track history, so it reacts at once, but a smart spoofer who also fakes the velocity (reports v_true + b-dot) keeps D2 small.`
  },

  D3: {
    eli5:
      'A Kalman filter keeps a running guess of where the drone should be next. D3 asks how surprised that guess is by each new packet, like a goalkeeper who has learned where the ball usually goes and notices when a shot comes from somewhere impossible. A big surprise in one packet is an alarm.',
    math:
`Given
  A 3-D constant-velocity Kalman filter, one 2-state filter [p, v] per axis (x, y, z), process noise sigma_a = 20 m/s^2 for both flight modes,
  measurement noise R = sigma_p^2 (sigma_pz^2 for altitude). Start: p = first packet, v = 0, P = [[R, 0], [0, 100]].

Step 1. Predict with the motion model over dt.
  x_pred = A x,  A = [[1, dt], [0, 1]]
  P_pred = A P A^T + Q,  Q = sigma_a^2 [[dt^4/4, dt^3/2], [dt^3/2, dt^2]]
  Why: the drone keeps its velocity, and the unknown pilot acceleration (sigma_a) widens the uncertainty.

Step 2. Innovation: the part of the packet the filter did not expect.
  nu_i = z_i - p_pred,i  and  S_i = P_pred,11,i + R_i
  Why: S is the honest spread of nu, prediction uncertainty plus GPS noise.

Step 3. Normalised innovation squared (NIS).
  D3 = eps = sum over x, y, z of nu_i^2 / S_i
  Why: three unit-variance squares, so eps is chi-squared with 3 degrees of freedom when honest (mean 3).

Step 4. Correct the filter: K = P_pred C^T / S, x = x_pred + K nu, P = (I - K C) P_pred. The NIS is taken before this correction.

Meaning
  A sudden jump gives a large single-packet NIS. sigma_a = 20 is loose on purpose, because the receiver cannot see the flight mode and one filter must stay consistent for beginner and acro flying. The price is that a slow drift looks like a manoeuvre and passes.`
  },

  D4: {
    eli5:
      'D3 judges one packet at a time, which is jumpy. D4 adds up the surprise over the last five packets, like judging a student by five quiz scores instead of one. It is steadier but slower to react.',
    math:
`Given
  The D3 values eps_k (each chi-squared with 3 degrees of freedom when honest) and window length W = 5 packets.

Step 1. Keep the newest W values of eps (older ones drop out).

Step 2. Add them.
  D4 = eps_k + eps_(k-1) + ... + eps_(k-W+1)
  Why: a sum of W independent chi-squared(3) values is chi-squared(3W) = chi-squared(15) when honest, mean 15 and a smaller relative spread than one packet.

Step 3. The window is emptied during the first packets of a track (warm-up, 4 packets are ignored).

Meaning
  A small error that persists for several packets adds up to something a single packet would not show, so D4 sees moderate steps that D3 misses. A one-packet spike is diluted by four ordinary values, so D4 can be slower on sudden jumps.`
  },

  D5: {
    eli5:
      'D5 keeps a running tally of how much more surprised the filter is than it should be, like a savings account that only grows when you keep overspending a little. One small overspend does nothing, but months of them add up to an alarm.',
    math:
`Given
  The D3 value eps and its degrees of freedom dof (3 in 3-D), allowance k = 2, cap factor 2, and the alarm threshold h.

Step 1. Add the excess evidence.
  g = g_prev + eps - dof - k
  Why: an honest eps averages dof, so subtracting dof and the allowance k makes honest drift of g negative, and only a persistent error pushes g up.

Step 2. Clip to a floor and a ceiling.
  g = max(g, 0), then g = min(g, 2 h)
  Why: the floor stops credit from banking up while honest, and the cap (2 x threshold) bounds how long g takes to come back down after an attack.

Step 3. Alarm and restart.
  alarm when g > h. When an alarm episode ends (g falls back to h or below), g is reset to 0.
  Why: a CUSUM restarts after it detects. Before calibration h is infinite, so there is no cap and no reset.

Meaning
  D5 is a sequential test built for small persistent errors that D3 cannot see in one packet. Its price is delay (it needs time to accumulate) and it still only sees what the Kalman filter sees, so a smooth drift that the filter tracks as real motion can hide from it.`
  },

  D6: {
    eli5:
      'The radio signal always comes from where the drone really is, even when the packet lies about its position. D6 checks which way each receiver sees the signal against the direction of the reported position, like noticing that a caller claiming to be in Paris has a phone signal coming from next door. A lie that grows slowly makes the mismatch grow like a ramp, and D6 is built to spot ramps.',
    math:
`Given
  Two receivers at known sites r_i (with antenna height z), bearing noise sigma_theta (default 1.5 degrees), position noise sigma_p, sigma_pz.
  Each packet has measured azimuth theta and elevation phi per receiver, and a reported position (x, y, z). The RAW reported position is used.

Step 1. Azimuth residual per receiver. With dx, dy = reported position minus receiver, rho^2 = max(400, dx^2 + dy^2):
  e = wrap(theta - atan2(dy, dx)),  var = sigma_theta^2 + sigma_p^2 / rho^2
  Why: the second term is the position error seen from range rho as an angle.

Step 2. Elevation residual (only when the frame is 3-D and carries phi). With dz = z - receiver height, d^2 = rho^2 + dz^2:
  e = wrap(phi - atan2(dz, rho)),  var = sigma_theta^2 + ((dz sigma_p)^2 + (rho sigma_pz)^2) / d^4
  Why: it senses the drop in range that a horizontal spoof causes.

Step 3. Normalise: u = e / sqrt(var), about N(0, 1) when honest. Each (receiver, azimuth or elevation) is its own channel, 4 channels with 2 receivers.

Step 4. Ramp test with unknown start. A drift makes u grow like s (t - tau) from an unknown start tau. For each candidate tau (each packet time in the last 30 s; for the oldest packet, one packet period earlier), over the packets after tau and per channel i:
  A_i = sum_k (t_k - tau) u_i,k,   B_i = sum_k (t_k - tau)^2
  G(tau) = sum over channels of A_i^2 / B_i
  Why: A_i^2 / B_i is the log-likelihood-ratio of the best-fit slope (least squares) versus no slope, so G measures evidence for a ramp.

Step 5. D6 = max over tau of G(tau).
  With tau just before the newest packet, G is that packet's own chi-squared, so a sudden jump is still caught at once. One backward pass with running sums costs O(window) per packet.

Meaning
  The bearing does not depend on the lie, so a drift that fools the filter still shows up as a growing, signed residual. D6 needs the receivers to see the signal, and it is least sensitive to an offset along the line of sight to a receiver.`
  },

  D8: {
    eli5:
      'D8 tries to measure the lie itself. It uses the receiver angles to find where the drone really is, compares that with the position in the packet, and the gap is the spoofing offset. It is like finding a friend by two people pointing at them from different corners, then noticing the friend says they are somewhere else.',
    math:
`Given
  A bias EKF with state x = [p_x, p_y, p_z, v_x, v_y, v_z, b_x, b_y] (true position p, velocity v, broadcast offset b).
  Dynamics: p-dot = v, v-dot = noise (sigma_a = 20), b-dot = noise (random walk, intensity q_b = 2 m^2/s).
  Broadcast: z = p + b + noise (b_z = 0, modelled spoofs are horizontal). Bearings: azimuth atan2(dy, dx) and elevation atan2(dz, rho) of p from each receiver, noise sigma_theta.

Step 1. Why b can be estimated. The packets alone measure p + b, and any pair (p + c, b - c) fits them equally. The bearings come from the real drone and depend on p only. Two receivers give azimuth and elevation, 4 angles, which fix the 3 unknowns in p. With p known, b = z - p.

Step 2. Start. p = z - b with b ~ N(0, Pb0 = 400), so P_pp = sigma_p^2 + 400 and P_pb = -400. The correlation lets an offset present from the first packet still be found.

Step 3. Predict over dt: p moves by v dt, P grows by the same Q as the Kalman filter, and P_bb grows by q_b dt.

Step 4. Update with scalar measurements one at a time, in Joseph form P = (I - K H) P (I - K H)^T + K r K^T, which keeps P symmetric positive definite.
  Position: z_x - p_x - b_x, z_y - p_y - b_y, z_z - p_z.
  Azimuth row  H = [-dy/rho^2, dx/rho^2, 0, ...]
  Elevation row H = [-dz dx/(rho d^2), -dz dy/(rho d^2), rho/d^2, 0, ...],  d^2 = rho^2 + dz^2.
  Angle innovations are wrapped to (-pi, pi]. Inside nearR = 150 m of a receiver the bearing variance is multiplied by (150/rho)^2 (rho floored at 20 m), because atan2 linearises poorly close in.

Step 5. Statistic.
  D8 = T = b-hat^T P_bb^-1 b-hat  (2 x 2 inverse), about chi-squared(2) when honest.
  D8 is held at 0 for the first 10 s of a track while the offset estimate settles (honest false alarms run about 4 times higher in that time).

Meaning
  T is the size of the estimated lie measured in units of its own uncertainty. It estimates the offset directly, so it can see a drift the position filter hides, but it needs good bearing geometry and its estimate is weak near a receiver or along a line of sight.`
  },

  D7: {
    eli5:
      'D3 is fast on sudden jumps and D8 is good on slow drifts, so D7 listens to both and sounds the alarm if either one is loud. It is like a smoke alarm and a heat alarm wired to the same bell.',
    math:
`Given
  The statistics D3 and D8 and their calibrated thresholds h3 and h8 (each set for the same false-alarm rate).

Step 1. Put each on a common scale by dividing by its own threshold.
  D3 / h3 and D8 / h8
  Why: a value above 1 means that member alone would have alarmed, so the two become comparable.

Step 2. Take the worse one.
  D7 = max(D3 / h3, D8 / h8)

Step 3. Calibrate D7 as one detector. It is computed after the thresholds exist, outside the detector bank, and its own threshold is chosen for the same false-alarm target as the others.
  Why: two chances to false-alarm would otherwise double the rate, so the fusion must be calibrated as a unit.

Meaning
  D7 alarms when D3 or D8 would, at a shared false-alarm cost. It covers jumps (D3) and slow drifts (D8) at once, but it inherits the weaknesses both share, such as a drift directly along a receiver's line of sight.`
  },

  KF: {
    eli5:
      'A Kalman filter is a running best guess of where the drone is and how fast it moves, repeated every packet: guess forward, compare with the new packet, then nudge the guess toward the packet by how much you trust it. Think of steering a boat by blending your compass course with each noisy glance at a buoy.',
    math:
`Given
  Per axis the state [p, v] (position, velocity), a packet z = p + noise with noise variance R = sigma_p^2, and white-noise pilot acceleration sigma_a = 20 m/s^2.
  A = [[1, dt], [0, 1]],  C = [1, 0],  Q = sigma_a^2 [[dt^4/4, dt^3/2], [dt^3/2, dt^2]]. The x, y, z axes are independent.

Step 1. Predict.
  x_pred = A x,  P_pred = A P A^T + Q
  Why: the model says position advances by v dt and the unknown pilot acceleration adds uncertainty.

Step 2. Innovation.
  nu = z - C x_pred,  S = C P_pred C^T + R
  Why: nu is the unexpected part of the packet and S is how large it should be when the broadcast is honest.

Step 3. Gain and correction.
  K = P_pred C^T / S,  x = x_pred + K nu,  P = (I - K C) P_pred
  Why: K is large when the prediction is uncertain (trust the packet) and small when the packet is noisy (trust the prediction).

Step 4. NIS.
  eps = sum over axes of nu^2 / S, chi-squared with 3 degrees of freedom when honest.

Meaning
  The filter turns a stream of noisy positions into a smooth estimate and a single test number. Detectors D3, D4 and D5 all read eps. Because sigma_a is large (20 m/s^2), the filter tolerates hard manoeuvres, and for the same reason it can absorb a slow spoof as if it were real motion.`
  }
};
