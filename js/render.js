// Canvas drawing for the two views. World coordinates are metres with y north;
// View.X / View.Y convert to canvas pixels. The canvas can be any shape (it fills its panel),
// so the 800×500 m world is scaled to fit and centred ("letterboxed"):
//   s = min(w/W, h/H),  (ox, oy) = offset of the world rectangle inside the canvas.
import { CFG } from './config.js';

const FONT = '12px "IBM Plex Mono", ui-monospace, monospace';

// Size: a ResizeObserver keeps the canvas's CSS size, so drawing never reads clientWidth in the frame
// loop (a read after a DOM write forces a layout). dprCap limits the backing store (2 by default).
// gen counts size changes, so callers can tell when a redraw is needed.
export class View {
  constructor(c, dprCap = 2) {
    this.c = c; this.ctx = c.getContext('2d'); this.dprCap = dprCap; this.gen = 0; this.bg = null;
    this._cw = c.clientWidth; this._ch = c.clientHeight;
    this._ro = new ResizeObserver(() => { this._cw = c.clientWidth; this._ch = c.clientHeight; });
    this._ro.observe(c);
    this.resize();
  }
  // Returns true when the size (or pixel ratio) changed.
  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, this.dprCap);
    const w = this._cw || 600, h = this._ch || w * 0.625;
    if (this.w === w && this.h === h && this.dpr === dpr) return false;
    this.w = w; this.h = h; this.dpr = dpr; this.gen++; this.bg = null;
    this.c.width = Math.round(w * dpr);
    this.c.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const W = CFG.world.w, H = CFG.world.h;
    this.s = Math.max(1e-3, Math.min(w / W, h / H));
    this.ww = W * this.s; this.wh = H * this.s;           // world rectangle size in px
    this.ox = (w - this.ww) / 2; this.oy = (h - this.wh) / 2;
    return true;
  }
  X(x) { return this.ox + x * this.s; }
  Y(y) { return this.oy + (CFG.world.h - y) * this.s; }
  // Restrict drawing to the world rectangle (call g.restore() afterwards).
  clip() { const g = this.ctx; g.save(); g.beginPath(); g.rect(this.ox, this.oy, this.ww, this.wh); g.clip(); }
}

// The grid never changes between resizes, so it is drawn once into an offscreen canvas and copied
// each redraw (one drawImage instead of ~30 strokes).
function grid(v, bg, minor, major) {
  if (!v.bg) {
    const oc = document.createElement('canvas');
    oc.width = v.c.width; oc.height = v.c.height;
    const o = oc.getContext('2d');
    o.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
    gridTo(o, v, bg, minor, major);
    v.bg = oc;
  }
  const g = v.ctx;
  g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(v.bg, 0, 0); g.restore();
}

function gridTo(g, v, bg, minor, major) {
  g.fillStyle = '#0a0e10'; g.fillRect(0, 0, v.w, v.h);       // letterbox margin
  g.fillStyle = bg; g.fillRect(v.ox, v.oy, v.ww, v.wh);
  g.lineWidth = 1;
  const top = v.Y(CFG.world.h), bot = v.Y(0), lft = v.X(0), rgt = v.X(CFG.world.w);
  for (let x = 0; x <= CFG.world.w; x += 50) {
    g.strokeStyle = x % 100 ? minor : major;
    g.beginPath(); g.moveTo(Math.round(v.X(x)) + .5, top); g.lineTo(Math.round(v.X(x)) + .5, bot); g.stroke();
  }
  for (let y = 0; y <= CFG.world.h; y += 50) {
    g.strokeStyle = y % 100 ? minor : major;
    g.beginPath(); g.moveTo(lft, Math.round(v.Y(y)) + .5); g.lineTo(rgt, Math.round(v.Y(y)) + .5); g.stroke();
  }
}

function receivers(v, col) {
  const g = v.ctx;
  g.font = FONT; g.textAlign = 'center';
  for (const r of CFG.receivers) {
    const x = v.X(r.x), y = v.Y(r.y);
    g.fillStyle = col;
    g.beginPath(); g.moveTo(x, y - 11); g.lineTo(x - 7, y + 6); g.lineTo(x + 7, y + 6); g.closePath(); g.fill();
    g.strokeStyle = col; g.lineWidth = 1.2;
    g.beginPath(); g.arc(x, y - 11, 5, -2.4, -0.74); g.stroke();
    g.beginPath(); g.arc(x, y - 11, 9, -2.4, -0.74); g.stroke();
    g.fillText(r.id, x, y + 20);
  }
}

function scaleBar(v, col) {
  const g = v.ctx, L = 100 * v.s, x0 = v.ox + 12, y0 = v.oy + 14;
  g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 1.5;
  g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0, y0 + 6); g.lineTo(x0 + L, y0 + 6); g.lineTo(x0 + L, y0); g.stroke();
  g.font = FONT; g.textAlign = 'left'; g.fillText('100 m', x0 + L + 6, y0 + 8);
}

function quad(g, x, y, yaw, col) {
  g.save(); g.translate(x, y); g.rotate(-yaw);
  g.fillStyle = 'rgba(0,0,0,.35)';
  g.beginPath(); g.ellipse(4, 6, 15, 12, 0, 0, 7); g.fill();
  g.strokeStyle = col; g.lineWidth = 2.5;
  g.beginPath(); g.moveTo(-9, -9); g.lineTo(9, 9); g.moveTo(-9, 9); g.lineTo(9, -9); g.stroke();
  g.lineWidth = 1.5;
  for (const [a, b] of [[-9, -9], [9, 9], [-9, 9], [9, -9]]) { g.beginPath(); g.arc(a, b, 5.5, 0, 7); g.stroke(); }
  g.fillStyle = col; g.fillRect(-4, -4, 8, 8);
  g.beginPath(); g.moveTo(15, 0); g.lineTo(9, -4); g.lineTo(9, 4); g.closePath(); g.fill();
  g.restore();
}

function path(g, v, pts) {
  g.beginPath();
  pts.forEach((p, i) => { const x = v.X(p[0]), y = v.Y(p[1]); i ? g.lineTo(x, y) : g.moveTo(x, y); });
  g.stroke();
}

// Pilot view: the truth, plus where the drone's own broadcast claims it is.
export function drawPilot(v, st) {
  v.resize();
  const g = v.ctx;
  grid(v, '#1a2327', '#202b30', '#2a373d');
  v.clip();
  receivers(v, '#6f8089');
  g.strokeStyle = 'rgba(231,236,239,.3)'; g.lineWidth = 2; path(g, v, st.trail);
  const x = v.X(st.p[0]), y = v.Y(st.p[1]);
  if (st.tag) {
    const tx = v.X(st.tag[0]), ty = v.Y(st.tag[1]);
    const sep = Math.hypot(st.tag[0] - st.p[0], st.tag[1] - st.p[1]);
    if (sep > 4) {
      g.setLineDash([4, 4]); g.strokeStyle = 'rgba(255,107,87,.75)'; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(x, y); g.lineTo(tx, ty); g.stroke(); g.setLineDash([]);
    }
    g.strokeStyle = '#ff6b57'; g.lineWidth = 2;
    g.beginPath(); g.arc(tx, ty, 9, 0, 7); g.stroke();
    g.fillStyle = '#ff6b57'; g.font = FONT; g.textAlign = tx > v.ox + v.ww - 170 ? 'right' : 'left';
    g.fillText('DroneID tag' + (sep > 4 ? ` · ${sep.toFixed(0)} m off` : ''), tx + (g.textAlign === 'left' ? 13 : -13), ty - 10);
  }
  quad(g, x, y, st.yaw, '#f2f5f7');
  g.restore();
  g.fillStyle = '#9aa8b0'; g.font = FONT; g.textAlign = 'right';
  g.fillText(`${st.speed.toFixed(1)} m/s · ${st.src}`, v.ox + v.ww - 12, v.oy + 22);
  scaleBar(v, '#9aa8b0');
}

// Detection console: only the frames the RF platform received, and the filter's view of them.
export function drawConsole(v, st) {
  v.resize();
  const g = v.ctx;
  grid(v, '#0c1114', '#121a1f', '#1a252b');
  v.clip();
  if (st.frame) {
    g.lineWidth = 1.2; g.strokeStyle = 'rgba(92,200,218,.45)';
    for (const b of st.frame.bearings) {
      const r = CFG.receivers.find(q => q.id === b.rid), L = 1500;
      g.beginPath(); g.moveTo(v.X(r.x), v.Y(r.y));
      g.lineTo(v.X(r.x + L * Math.cos(b.theta)), v.Y(r.y + L * Math.sin(b.theta))); g.stroke();
    }
  }
  receivers(v, '#5cc8da');
  const n = st.reports.length;
  st.reports.forEach((p, i) => {
    g.fillStyle = `rgba(255,107,87,${(0.15 + 0.85 * (i + 1) / n).toFixed(2)})`;
    g.beginPath(); g.arc(v.X(p[0]), v.Y(p[1]), i === n - 1 ? 5 : 2.5, 0, 7); g.fill();
  });
  if (st.est.length > 1) { g.strokeStyle = 'rgba(92,200,218,.85)'; g.lineWidth = 1.5; path(g, v, st.est); }
  if (st.kf) {
    const [ex, ey] = st.kf.pos, [sx, sy] = st.kf.sig;
    g.strokeStyle = '#5cc8da'; g.lineWidth = 1.5; g.setLineDash([3, 3]);
    g.beginPath(); g.ellipse(v.X(ex), v.Y(ey), Math.max(5, 3 * sx * v.s), Math.max(5, 3 * sy * v.s), 0, 0, 7); g.stroke();
    g.setLineDash([]); g.fillStyle = '#5cc8da';
    g.beginPath(); g.arc(v.X(ex), v.Y(ey), 3, 0, 7); g.fill();
  }
  if (st.truth) {
    g.strokeStyle = 'rgba(242,245,247,.85)'; g.lineWidth = 1.5;
    g.beginPath(); g.arc(v.X(st.truth[0]), v.Y(st.truth[1]), 8, 0, 7); g.stroke();
    g.fillStyle = 'rgba(242,245,247,.85)'; g.font = FONT; g.textAlign = 'left';
    g.fillText('truth', v.X(st.truth[0]) + 12, v.Y(st.truth[1]) + 4);
  }
  g.restore();
  if (st.alarm) { g.strokeStyle = '#ff5148'; g.lineWidth = 4; g.strokeRect(v.ox + 2, v.oy + 2, v.ww - 4, v.wh - 4); }
  scaleBar(v, '#7d8d96');
}
