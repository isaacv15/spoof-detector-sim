// 3-D detection console (WebGL, three.js vendored). Shows only what the detectors may know: receivers, received tags,
// azimuth + elevation bearing rays from the frame, the KF3D estimate and the BiasEKF (D8) estimated real position,
// each with a 2-sigma ellipsoid. The true position (and the line from tag to truth) is drawn only when the caller
// passes `truth` (the "Reveal truth" toggle); otherwise it is null and nothing truth-derived exists in the scene.
// Sim (x east, y north, z up) maps to three (x, z, -y) as in view3d.js.
import * as THREE from './vendor/three.module.js';

const COL = { tag: 0xff6b57, kf: 0x5cc8da, d8: 0xf0b44c, ray: 0x8fd0a0, rx: 0xd5dee3, truth: 0xffffff, grid: 0x3e525c };
const MAXTAG = 120, MAXRX = 16, MIN_DT = 1000 / 30;
const put = (o, p) => o.position.set(p[0], p[2] || 0, -p[1]);

export class Console3D {
  constructor(canvas, { center = [400, 250, 30], size = 800 } = {}) {
    this.canvas = canvas; this.last = -1e9; this.dirty = true; this.frames = 0; this.disposed = false;
    this.r = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.r.setClearColor(0x0f1417, 1);
    this.scene = new THREE.Scene();
    this.cam = new THREE.PerspectiveCamera(50, 1, 1, 6000);
    this.target = new THREE.Vector3(center[0], center[2], -center[1]);
    this.sph = { az: 0.8, el: 0.6, d: size * 0.9 };
    const grid = new THREE.GridHelper(size, 16, COL.grid, 0x26343b); grid.position.set(center[0], 0, -center[1]); this.scene.add(grid);
    this.sphereGeo = new THREE.SphereGeometry(1, 16, 12);
    const wire = c => new THREE.MeshBasicMaterial({ color: c, wireframe: true, transparent: true, opacity: 0.35 });
    const solid = c => new THREE.MeshBasicMaterial({ color: c });
    this.kfE = new THREE.Mesh(this.sphereGeo, wire(COL.kf)); this.kfE.visible = false;
    this.d8E = new THREE.Mesh(this.sphereGeo, wire(COL.d8)); this.d8E.visible = false;
    this.kfM = new THREE.Mesh(this.sphereGeo, solid(COL.kf)); this.kfM.scale.setScalar(2); this.kfM.visible = false;
    this.d8M = new THREE.Mesh(this.sphereGeo, solid(COL.d8)); this.d8M.scale.setScalar(2.5); this.d8M.visible = false;
    this.truthM = new THREE.Mesh(this.sphereGeo, solid(COL.truth)); this.truthM.scale.setScalar(3); this.truthM.visible = false;
    this.scene.add(this.kfE, this.d8E, this.kfM, this.d8M, this.truthM);
    // receivers: one instanced-like set of small meshes (shared geometry)
    this.rxGeo = new THREE.ConeGeometry(4, 12, 8); this.rxMat = new THREE.MeshBasicMaterial({ color: COL.rx });
    this.rxs = []; this.rxKey = '';
    // preallocated buffers: tag trail (points), bearing rays and truth line (line segments)
    this.tagArr = new Float32Array(MAXTAG * 3); this.tagN = 0;
    this.tagGeo = new THREE.BufferGeometry(); this.tagGeo.setAttribute('position', new THREE.BufferAttribute(this.tagArr, 3)); this.tagGeo.setDrawRange(0, 0);
    this.tagPts = new THREE.Points(this.tagGeo, new THREE.PointsMaterial({ color: COL.tag, size: 5, sizeAttenuation: false }));
    this.tagPts.frustumCulled = false; this.scene.add(this.tagPts);
    this.rayArr = new Float32Array(MAXRX * 6);
    this.rayGeo = new THREE.BufferGeometry(); this.rayGeo.setAttribute('position', new THREE.BufferAttribute(this.rayArr, 3)); this.rayGeo.setDrawRange(0, 0);
    this.rays = new THREE.LineSegments(this.rayGeo, new THREE.LineBasicMaterial({ color: COL.ray })); this.rays.frustumCulled = false; this.scene.add(this.rays);
    this.tlArr = new Float32Array(6);
    this.tlGeo = new THREE.BufferGeometry(); this.tlGeo.setAttribute('position', new THREE.BufferAttribute(this.tlArr, 3));
    this.tl = new THREE.Line(this.tlGeo, new THREE.LineBasicMaterial({ color: COL.truth })); this.tl.visible = false; this.tl.frustumCulled = false; this.scene.add(this.tl);
    this._bind();
    this.resize(); this._cam();
  }

  _bind() {   // orbit (drag), pan (right drag / shift), zoom (wheel, pinch)
    const c = this.canvas, pts = new Map(); let pd = 0;
    this._dn = e => { c.setPointerCapture && c.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); pd = this._pinch(pts); };
    this._mv = e => {
      const p = pts.get(e.pointerId); if (!p) return;
      const dx = e.clientX - p[0], dy = e.clientY - p[1]; pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pts.size >= 2) { const d = this._pinch(pts); if (pd > 0 && d > 0) this.zoom(pd / d); pd = d; return; }
      this.orbit(-dx * 0.008, dy * 0.008);
    };
    this._up = e => { pts.delete(e.pointerId); pd = 0; };
    this._wh = e => { e.preventDefault(); this.zoom(Math.exp(e.deltaY * 0.001)); };
    c.addEventListener('pointerdown', this._dn); c.addEventListener('pointermove', this._mv);
    c.addEventListener('pointerup', this._up); c.addEventListener('pointercancel', this._up);
    c.addEventListener('wheel', this._wh, { passive: false });
  }
  _pinch(pts) { const a = [...pts.values()]; return a.length < 2 ? 0 : Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]); }
  orbit(daz, del) { this.sph.az += daz; this.sph.el = Math.max(0.05, Math.min(1.5, this.sph.el + del)); this._cam(); }
  zoom(k) { this.sph.d = Math.max(30, Math.min(3000, this.sph.d * k)); this._cam(); }
  _cam() {
    const { az, el, d } = this.sph, t = this.target;
    this.cam.position.set(t.x + d * Math.cos(el) * Math.sin(az), t.y + d * Math.sin(el), t.z + d * Math.cos(el) * Math.cos(az));
    this.cam.lookAt(t); this.dirty = true;
  }
  resize() {
    const c = this.canvas, w = c.clientWidth, h = c.clientHeight;
    if (!w || !h) return false;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    if (c._w3 === w && c._h3 === h) return false;
    c._w3 = w; c._h3 = h; this.r.setPixelRatio(dpr); this.r.setSize(w, h, false);
    this.cam.aspect = w / h; this.cam.updateProjectionMatrix(); this.dirty = true; return true;
  }
  clearTrack() { this.tagN = 0; this.tagGeo.setDrawRange(0, 0); this.dirty = true; }

  _rx(list) {
    const key = list.map(r => r.id + ':' + r.x + ',' + r.y + ',' + (r.z || 0)).join('|');
    if (key === this.rxKey) return;
    this.rxKey = key;
    for (const m of this.rxs) this.scene.remove(m);
    this.rxs = list.slice(0, MAXRX).map(r => { const m = new THREE.Mesh(this.rxGeo, this.rxMat); put(m, [r.x, r.y, (r.z || 0) + 6]); this.scene.add(m); return m; });
  }
  _ell(mesh, c, sig) {
    mesh.visible = true; put(mesh, c);
    mesh.scale.set(Math.max(0.5, 2 * sig[0]), Math.max(0.5, 2 * (sig[2] ?? sig[0])), Math.max(0.5, 2 * sig[1]));   // three axes: x, up (sim z), -y
  }

  // d = { frame, receivers, kf: {pos, sig}|null, d8: {p, sig}|null, truth: [x,y,z]|null, newFrame }
  // Returns true when it rendered (rate-limited to 30 Hz; skipped while hidden).
  update(now, d) {
    if (this.disposed || (typeof document !== 'undefined' && document.hidden) || !this.canvas.offsetParent) return false;
    if (now - this.last < MIN_DT) return false;
    this.last = now;
    this.resize();
    const f = d.frame;
    this._rx(d.receivers || []);
    if (f && f !== this._f) {
      this._f = f;
      if (this.tagN === MAXTAG) { this.tagArr.copyWithin(0, 3); this.tagN--; }
      const o = this.tagN * 3; this.tagArr[o] = f.pos[0]; this.tagArr[o + 1] = f.pos[2] || 0; this.tagArr[o + 2] = -f.pos[1];
      this.tagN++; this.tagGeo.setDrawRange(0, this.tagN); this.tagGeo.attributes.position.needsUpdate = true;
    }
    // bearing rays: unit vector (cos phi cos theta, cos phi sin theta, sin phi), length = distance to the tag
    let n = 0;
    if (f) for (const b of f.bearings || []) {
      const r = (d.receivers || []).find(q => q.id === b.rid);
      if (!r || !Number.isFinite(b.theta) || n >= MAXRX) continue;
      const ph = Number.isFinite(b.phi) ? b.phi : 0, L = Math.max(60, Math.hypot(f.pos[0] - r.x, f.pos[1] - r.y, (f.pos[2] || 0) - (r.z || 0)));
      const x0 = r.x, y0 = r.y, z0 = (r.z || 0) + 6, k = n * 6;
      this.rayArr[k] = x0; this.rayArr[k + 1] = z0; this.rayArr[k + 2] = -y0;
      this.rayArr[k + 3] = x0 + L * Math.cos(ph) * Math.cos(b.theta); this.rayArr[k + 4] = z0 + L * Math.sin(ph); this.rayArr[k + 5] = -(y0 + L * Math.cos(ph) * Math.sin(b.theta));
      n++;
    }
    this.rayGeo.setDrawRange(0, n * 2); this.rayGeo.attributes.position.needsUpdate = true;
    if (d.kf) { this._ell(this.kfE, d.kf.pos, d.kf.sig.map(s => 2 * s)); put(this.kfM, d.kf.pos); this.kfM.visible = true; } else this.kfE.visible = this.kfM.visible = false;
    if (d.d8) { this._ell(this.d8E, d.d8.p, d.d8.sig.map(s => 2 * s)); put(this.d8M, d.d8.p); this.d8M.visible = true; } else this.d8E.visible = this.d8M.visible = false;
    const T = d.truth;
    this.truthM.visible = this.tl.visible = !!T;
    if (T) {
      put(this.truthM, T);
      if (f) {
        const a = this.tlArr; a[0] = f.pos[0]; a[1] = f.pos[2] || 0; a[2] = -f.pos[1]; a[3] = T[0]; a[4] = T[2]; a[5] = -T[1];
        this.tlGeo.attributes.position.needsUpdate = true;
      }
    }
    this.r.render(this.scene, this.cam); this.frames++; this.dirty = false;
    return true;
  }

  dispose() {
    if (this.disposed) return; this.disposed = true;
    const c = this.canvas;
    c.removeEventListener('pointerdown', this._dn); c.removeEventListener('pointermove', this._mv);
    c.removeEventListener('pointerup', this._up); c.removeEventListener('pointercancel', this._up); c.removeEventListener('wheel', this._wh);
    this.scene.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) for (const m of [].concat(o.material)) m.dispose(); });
    this.sphereGeo.dispose(); this.rxGeo.dispose(); this.rxMat.dispose();
    this.r.dispose(); if (this.r.forceContextLoss) this.r.forceContextLoss();
  }
}
