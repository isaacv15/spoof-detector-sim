// Detector inspector (side panel). Detection side only: it reads packet-time data derived from frames
// (DetectorBank.trace, the detector outputs and thresholds), never the true state.
// Pick a detector D2-D8: its inputs, the expected value, the residual, a strip chart of statistic vs
// threshold, and a plain-language reason for alarming or not. A Kalman view shows prediction, innovation,
// gain K, update and 2σ uncertainty ellipses (KF3D) plus the bias estimate with its ellipse (BiasEKF).
// Cost: packets only push numbers (2-5 Hz); the DOM and canvases are redrawn at most every 100 ms.
// Text comes from explain.js (EXPLAIN = { D2:{eli5, math}, ..., KF:{...} }), loaded lazily so a missing
// file never breaks the app.
import { CFG, DETECTORS } from './config.js';

const N = 150;                    // packets kept for the strip chart
const MIN_MS = 100;               // at most 10 Hz
const f = (x, d = 2) => Number.isFinite(x) ? x.toFixed(d) : '-';
const IDS = DETECTORS.map(d => d.id).filter(id => id !== 'D1');
const NAME = Object.fromEntries(DETECTORS.map(d => [d.id, d.name]));
const AX = ['x', 'y', 'z'];

export class Inspector {
  constructor(root) {
    this.root = root; this.sel = 'D3'; this.mode = 'eli5'; this.expl = null;
    this.hist = []; this.tr = null; this.s = null; this.h = null; this.dirty = false; this.lastDraw = -1e9; this.lastT = -1; this.lastN = 0;
    this.win = [];
    if (!root) return;
    root.innerHTML = `
      <div class="ins-top"><label class="sel"><span>Detector</span><select class="ins-sel">${IDS.map(id => `<option value="${id}">${id} ${NAME[id]}</option>`).join('')}</select></label>
        <span class="chip ins-chip">waiting</span></div>
      <p class="ins-why sub"></p>
      <table class="ins-tab"><thead><tr class="ins-head"></tr></thead><tbody class="ins-body"></tbody></table>
      <p class="sub ins-hint">Strip chart: statistic (cyan) vs alarm threshold (red line), last ${N} packets.</p>
      <canvas class="ins-strip" width="480" height="110" role="img" aria-label="Statistic versus threshold over recent packets"></canvas>
      <h3 class="ins-h">Kalman view</h3>
      <div class="ins-kf"><canvas class="ins-k1" width="220" height="180" role="img" aria-label="Kalman prediction, measurement and update with uncertainty ellipses"></canvas>
        <canvas class="ins-k2" width="220" height="180" role="img" aria-label="Bias estimate with uncertainty ellipse"></canvas></div>
      <table class="ins-tab ins-ktab"><tbody class="ins-kbody"></tbody></table>
      <div class="ins-seg"><button data-m="eli5" aria-pressed="true">Explain like I'm 5</button><button data-m="math" aria-pressed="false">The math</button></div>
      <div class="ins-expl notes" aria-live="off"></div>
      <div class="ins-expl2 notes"></div>`;
    const q = c => root.querySelector(c);
    this.el = { sel: q('.ins-sel'), chip: q('.ins-chip'), why: q('.ins-why'), head: q('.ins-head'), body: q('.ins-body'),
      strip: q('.ins-strip'), k1: q('.ins-k1'), k2: q('.ins-k2'), kbody: q('.ins-kbody'), expl: q('.ins-expl'), expl2: q('.ins-expl2') };
    this.el.sel.value = this.sel;
    this.el.sel.addEventListener('change', () => { this.sel = this.el.sel.value; this.dirty = true; this.lastDraw = -1e9; });
    for (const b of root.querySelectorAll('.ins-seg button')) b.addEventListener('click', () => {
      this.mode = b.dataset.m;
      for (const o of root.querySelectorAll('.ins-seg button')) o.setAttribute('aria-pressed', String(o === b));
      this.dirty = true; this.lastDraw = -1e9;
    });
    import('./explain.js').then(m => { this.expl = m.EXPLAIN || null; this.dirty = true; this.lastDraw = -1e9; }).catch(() => {});
  }

  // Called once per processed packet (cheap: stores references and a few numbers).
  packet(tr, s, h) {
    if (!tr || !s) return;
    if (tr.n < this.lastN || tr.t < this.lastT) { this.hist.length = 0; this.win.length = 0; }   // a fresh track
    this.lastT = tr.t; this.lastN = tr.n; this.tr = tr; this.s = s; this.h = h;
    this.hist.push({ s, h: { ...h } });
    if (this.hist.length > N) this.hist.shift();
    this.win.push(tr.kf.eps); if (this.win.length > CFG.det.W) this.win.shift();
    this.dirty = true;
  }

  // Called every animation frame; redraws only when new data exists and 100 ms passed.
  update(now, bank) {
    if (!this.root || !this.dirty || now - this.lastDraw < MIN_MS) return;
    if (!this.root.offsetParent) return;                  // parked (panel closed): skip all work
    this.dirty = false; this.lastDraw = now;
    this.bank = bank;
    this.render();
  }

  // Table rows [label, input, expected, residual, scaled] per detector.
  rows(id) {
    const t = this.tr; if (!t) return { head: [], rows: [], why: '' };
    const k = t.kf, d2 = t.d2, H = this.h[id], S = this.s[id];
    const ratio = S / H;
    const dims = k.pred.length;
    if (id === 'D2') {
      const rows = d2.r.map((r, i) => [AX[i], f(d2.dpdt[i]) + ' m/s', f(d2.vavg[i]) + ' m/s', f(r), f(r / d2.sd[i])]);
      return { head: ['Axis', 'Δposition/Δt', 'Reported velocity (avg)', 'Residual', 'Residual ÷ σ'], rows,
        why: `D2 = Σ (residual ÷ σ)² = ${f(S)}; honest packets average ${dims}. ` + this.worst(d2.r.map((r, i) => [AX[i], Math.abs(r / d2.sd[i])]), 'axis') };
    }
    if (id === 'D3' || id === 'D4' || id === 'D5' || id === 'D7') {
      const rows = k.nu.map((nu, i) => [AX[i], f(k.z[i], 1) + ' m', f(k.pred[i], 1) + ' m', f(nu), f(nu / Math.sqrt(k.S[i]))]);
      let why = `Innovation NIS ε = ${f(k.eps)} (honest average ${k.dof}). `;
      if (id === 'D4') why = `Window sum of the last ${this.win.length} NIS values = ${f(S)} (honest average ${k.dof * this.win.length}). ` + why;
      if (id === 'D5') why = `CUSUM g = ${f(S)}: each packet adds ε − ${k.dof} − k (${f(k.eps - k.dof - CFG.det.k5)} now); capped and reset after an alarm. ` + why;
      if (id === 'D7') why = `Fused: worst of D3 and D8, each over its own threshold: ${f(S)} (alarm above 1). `;
      return { head: ['Axis', 'Received', 'Predicted', 'Innovation ν', 'ν ÷ √S'], rows,
        why: why + this.worst(k.nu.map((nu, i) => [AX[i], Math.abs(nu / Math.sqrt(k.S[i]))]), 'axis') };
    }
    if (id === 'D6') {
      const u = t.d6 && t.d6.u || {};
      const rows = Object.keys(u).map(c => [c, 'bearing', 'angle to reported position', 'wrapped difference', f(u[c])]);
      return { head: ['Channel', 'Input', 'Expected', 'Residual', 'Residual ÷ σ (u)'], rows,
        why: `Ramp test (GLR) over the last ${CFG.det.glrWin} s of u, ${t.d6 ? t.d6.n : 0} packets: ${f(S)}. A drift makes u grow steadily. ` +
          this.worst(Object.keys(u).map(c => [c, Math.abs(u[c])]), 'channel') };
    }
    if (id === 'D8') {
      const e = t.d8;
      if (!e) return { head: [], rows: [], why: 'No bias estimate yet.' };
      const sd = [Math.sqrt(e.Pbb[0][0]), Math.sqrt(e.Pbb[1][1])];
      const rows = [['b̂x', 'est. offset', '0 (honest)', f(e.b[0]) + ' m', f(e.b[0] / sd[0])], ['b̂y', 'est. offset', '0 (honest)', f(e.b[1]) + ' m', f(e.b[1] / sd[1])]];
      return { head: ['Axis', 'Input', 'Expected', 'Residual (offset)', 'Offset ÷ σ'], rows,
        why: `T = b̂ᵀ P⁻¹ b̂ = ${f(e.T)} (honest average 2)${e.warm ? '; held at 0 during the first ' + CFG.det.d8Warmup + ' s warm-up' : ''}. Position NIS ${f(e.nisPos)}, bearing NIS ${f(e.nisBrg)} (${e.nBrg} angles). ` };
    }
    return { head: [], rows: [], why: '' };
  }

  worst(list, what) {
    if (!list.length) return '';
    let b = list[0]; for (const x of list) if (x[1] > b[1]) b = x;
    return `Largest contributor: ${what} ${b[0]} (${f(b[1])}σ).`;
  }

  render() {
    const { el, sel } = this, t = this.tr, hv = this.h[sel], sv = this.s[sel];
    const alarm = sv > hv;
    el.chip.textContent = alarm ? 'ALARM' : 'quiet'; el.chip.className = 'chip ins-chip ' + (alarm ? 'alarm' : 'ok');
    const r = this.rows(sel);
    const reason = alarm ? `Alarming: statistic ${f(sv)} is above the threshold ${f(hv)} (${f(sv / hv, 1)}×). `
      : `Not alarming: statistic ${f(sv)} is below the threshold ${f(hv)} (${f(100 * sv / hv, 0)}% of it). `;
    el.why.textContent = reason + r.why;
    el.head.innerHTML = r.head.map(x => `<th>${x}</th>`).join('');
    el.body.innerHTML = r.rows.map(row => `<tr>${row.map(c => `<td>${c}</td>`).join('')}</tr>`).join('');
    this.strip();
    this.kalman(t);
    const E = this.expl, ex = E && E[sel], kx = E && E.KF;
    el.expl.textContent = ex ? (ex[this.mode] || '') : (E ? '' : 'Explanations are loading.');
    el.expl2.textContent = kx && ['D3', 'D4', 'D5', 'D7', 'D8'].includes(sel) ? '(Kalman view) ' + (kx[this.mode] || '') : '';
  }

  strip() {
    const cv = this.el.strip, g = cv.getContext('2d'), W = cv.width, Hh = cv.height, id = this.sel;
    g.clearRect(0, 0, W, Hh); g.fillStyle = '#10171a'; g.fillRect(0, 0, W, Hh);
    const hs = this.hist; if (hs.length < 2) return;
    let mx = 0; for (const p of hs) mx = Math.max(mx, p.s[id] || 0, p.h[id] || 0);
    mx *= 1.15; if (!(mx > 0)) mx = 1;
    const X = i => 4 + (W - 8) * i / (N - 1), Y = v => Hh - 6 - (Hh - 12) * Math.min(v, mx) / mx;
    const off = N - hs.length;
    g.strokeStyle = '#ff5148'; g.lineWidth = 1.5; g.beginPath();
    hs.forEach((p, i) => { const x = X(i + off), y = Y(p.h[id]); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.stroke();
    g.strokeStyle = '#5cc8da'; g.lineWidth = 1.5; g.beginPath();
    hs.forEach((p, i) => { const x = X(i + off), y = Y(p.s[id]); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.stroke();
    g.fillStyle = '#ff5148';
    hs.forEach((p, i) => { if (p.s[id] > p.h[id]) g.fillRect(X(i + off) - 1.5, Hh - 5, 3, 4); });
    g.fillStyle = '#9aa8b0'; g.font = '10px sans-serif'; g.fillText('max ' + f(mx, 1), 6, 11);
  }

  ellipse(g, cx, cy, sx, sy, rot, col) {
    g.strokeStyle = col; g.beginPath(); g.ellipse(cx, cy, Math.max(sx, 1), Math.max(sy, 1), rot, 0, 2 * Math.PI); g.stroke();
  }

  kalman(t) {
    const k = t.kf, c1 = this.el.k1, g = c1.getContext('2d'), W = c1.width, Hh = c1.height;
    g.clearRect(0, 0, W, Hh); g.fillStyle = '#10171a'; g.fillRect(0, 0, W, Hh);
    // x-y plane, centred on the prediction. 2σ ellipses are axis-aligned (the filter has independent axes).
    const sS = [2 * Math.sqrt(k.S[0]), 2 * Math.sqrt(k.S[1])];
    const ext = Math.max(Math.abs(k.nu[0]), Math.abs(k.nu[1]), sS[0], sS[1], 1) * 1.3;
    const sc = Math.min(W, Hh) / 2 / ext, X = v => W / 2 + v * sc, Y = v => Hh / 2 - v * sc;
    const p = k.pred, z = k.z, po = k.post;
    g.lineWidth = 1.3;
    this.ellipse(g, X(0), Y(0), sS[0] * sc, sS[1] * sc, 0, '#5cc8da');                       // innovation covariance S, 2σ
    this.ellipse(g, X(po[0] - p[0]), Y(po[1] - p[1]), 2 * k.postSig[0] * sc, 2 * k.postSig[1] * sc, 0, '#e7ecef');   // posterior, 2σ
    const dot = (x, y, col) => { g.fillStyle = col; g.beginPath(); g.arc(X(x), Y(y), 3.5, 0, 6.3); g.fill(); };
    g.strokeStyle = '#ff6b57'; g.beginPath(); g.moveTo(X(0), Y(0)); g.lineTo(X(z[0] - p[0]), Y(z[1] - p[1])); g.stroke();   // innovation ν
    dot(0, 0, '#5cc8da'); dot(z[0] - p[0], z[1] - p[1], '#ff6b57'); dot(po[0] - p[0], po[1] - p[1], '#e7ecef');
    g.fillStyle = '#9aa8b0'; g.font = '10px sans-serif';
    g.fillText('x-y, ' + f(ext, 0) + ' m half-width', 4, 11);
    g.fillStyle = '#5cc8da'; g.fillText('predicted', 4, Hh - 24); g.fillStyle = '#ff6b57'; g.fillText('received', 62, Hh - 24); g.fillStyle = '#e7ecef'; g.fillText('updated', 118, Hh - 24);
    // bias estimate (BiasEKF)
    const c2 = this.el.k2, g2 = c2.getContext('2d');
    g2.clearRect(0, 0, W, Hh); g2.fillStyle = '#10171a'; g2.fillRect(0, 0, W, Hh);
    const e = t.d8;
    if (e) {
      const P = e.Pbb, a = P[0][0], b = P[0][1], d = P[1][1], tr = a + d, det = a * d - b * b;
      const l1 = tr / 2 + Math.sqrt(Math.max(0, tr * tr / 4 - det)), l2 = tr / 2 - Math.sqrt(Math.max(0, tr * tr / 4 - det));
      const rot = 0.5 * Math.atan2(2 * b, a - d), r1 = 2 * Math.sqrt(l1), r2 = 2 * Math.sqrt(Math.max(l2, 0));
      const ex = Math.max(Math.abs(e.b[0]), Math.abs(e.b[1]), r1, 1) * 1.3, s2 = Math.min(W, Hh) / 2 / ex;
      g2.lineWidth = 1.3; g2.strokeStyle = '#4a5860'; g2.beginPath(); g2.moveTo(W / 2, 0); g2.lineTo(W / 2, Hh); g2.moveTo(0, Hh / 2); g2.lineTo(W, Hh / 2); g2.stroke();
      g2.strokeStyle = '#f0b44c'; g2.beginPath(); g2.ellipse(W / 2 + e.b[0] * s2, Hh / 2 - e.b[1] * s2, Math.max(r1 * s2, 1), Math.max(r2 * s2, 1), -rot, 0, 2 * Math.PI); g2.stroke();
      g2.fillStyle = '#f0b44c'; g2.beginPath(); g2.arc(W / 2 + e.b[0] * s2, Hh / 2 - e.b[1] * s2, 3.5, 0, 6.3); g2.fill();
      g2.fillStyle = '#9aa8b0'; g2.font = '10px sans-serif'; g2.fillText('estimated offset b̂ (2σ), ' + f(ex, 0) + ' m half-width', 4, 11);
      g2.fillText('centre = no offset (honest)', 4, Hh - 6);
    }
    // numbers
    const rows = [];
    for (let i = 0; i < k.nu.length; i++) rows.push(`<tr><td>${AX[i]}</td><td>${f(k.pred[i], 1)} ± ${f(k.predSig[i])}</td><td>${f(k.nu[i])}</td><td>${f(k.K[i], 3)} / ${f(k.Kv[i], 3)}</td><td>${f(k.post[i], 1)} ± ${f(k.postSig[i])}</td></tr>`);
    this.el.kbody.innerHTML = '<tr class="ins-head"><th>Axis</th><th>Prediction ± σ</th><th>Innovation ν</th><th>Gain K (pos / vel)</th><th>Update ± σ</th></tr>' + rows.join('');
  }
}
