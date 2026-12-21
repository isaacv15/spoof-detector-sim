// 3D pilot view (WebGL). Pilot-side rendering, so it may read the true state.
// three.js r187 (npm three@0.187.0), vendored in js/vendor/ (three.module.js imports ./three.core.js).
//
// Coordinate map. The sim uses x east, y north, z up (right-handed). three.js uses y up and,
// by convention, a camera that looks down its local −z. We keep east = +x and map
//     sim (x, y, z)  →  three (x, z, −y)          i.e. M = [[1,0,0],[0,0,1],[0,−1,0]].
// M is a proper rotation (−90° about x, det = +1), so handedness is kept: north becomes −z, up becomes +y.
// A sim rotation R (body→world) becomes M·R·Mᵀ when the object's geometry is also built in mapped
// body axes: nose = +x, up = +y, left = −z (right = +z). Written out with R flat row-major:
//     M·R·Mᵀ = [[ R0,  R2, −R1],
//               [ R6,  R8, −R7],
//               [−R3, −R5,  R4]]
// The FPV camera is built from the world-frame nose / left / up columns of R directly (see _fpv).
import * as THREE from './vendor/three.module.js';

const C = {                      // palette, matches css/style.css
  bg: 0x0f1417, horizon: 0x3e525c, zenith: 0x111a1f,
  ground: 0x4a5a63, groundOut: 0x44535b,
  tag: 0xff6b57, rf: 0x5cc8da, warn: 0xf0b44c,
  gate: 0xd5dee3, pillar: 0x4a5c65, tree: 0x2e5750, drone: 0x7c8a92
};

const UPTILT_DEG = { acro: 25, beginner: 10 };
// 110° horizontal at 16:9 → vertical = 2·atan(tan(55°)·9/16) = 2·atan(0.8033) ≈ 77.5°.
const FPV_VFOV = 77.5;
const CHASE_VFOV = 60;
const CHASE = { back: 2.6, up: 1.1, look: 2.0, kPos: 10, kHdg: 6 };   // m, m, m ahead, 1/s, 1/s
const TAG_PX = 50;               // tag ring scale = distance / TAG_PX → ring radius subtends 2/50 rad
const TAG_HIDE_FPV = 8;          // m; an honest tag sits ~1–2 m from the drone and would fill the FPV view

// Obstacles in sim coordinates (metres). Kept ≥ 100 m from the spawn point (400, 250).
// Exported so the physics side can add collisions later if wanted.
export const OBSTACLES = {
  pillars: [   // x, y, w (square side), h
    [470, 385, 5, 30], [330, 115, 6, 45], [655, 330, 4, 20],
    [150, 310, 6, 60], [705, 430, 5, 35], [560, 85, 4, 15]
  ],
  gates: [     // x, y, bottom z, yaw (deg, gate normal measured from +x CCW), opening (m)
    [525, 300, 0, 0, 6], [300, 335, 12, 90, 6], [600, 175, 25, 30, 7], [235, 175, 5, -45, 6]
  ]
};

// Render quality. GPU cost scales with the number of pixels drawn (× 4 with antialiasing, which takes
// 4 samples per pixel), so each level sets a cap on the device-pixel ratio and a pixel budget:
//   dpr = min(devicePixelRatio, cap, √(budget / CSS area)), never below `floor`.
// Example: a 1600×900 CSS view (1.44 MP) on a 2× screen draws 5.8 MP at dpr 2; 'med' (budget 2.5 MP)
// gives dpr √(2.5/1.44) = 1.32 → 2.5 MP, 57 % fewer pixels, with antialiasing still smoothing edges.
// Antialiasing is fixed when the WebGL context is created, so changing it needs a new canvas (main.js).
export const QUALITY = {
  low:  { name: 'Low',    cap: 1,   budget: 1.0e6, floor: 0.75, aa: false, aniso: 4,  trees: 150 },
  med:  { name: 'Medium', cap: 1.5, budget: 2.5e6, floor: 1,    aa: true,  aniso: 8,  trees: 320 },
  high: { name: 'High',   cap: 2,   budget: 6.0e6, floor: 1,    aa: true,  aniso: 16, trees: 320 }
};

const W = 800, H = 500, MARGIN = 1600;   // footprint (fallback, CFG.world) and ground margin (m)

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// One 50 m ground tile: 10 m minor lines, 50 m major line on the tile edge.
// Drawn into a texture (not GL lines) so mipmaps + anisotropic filtering keep the grid alias-free
// at grazing FPV angles.
function gridTexture(maxAniso) {
  const n = 512, px = n / 50;                    // 10.24 px per metre
  const cv = document.createElement('canvas'); cv.width = cv.height = n;
  const g = cv.getContext('2d');
  g.fillStyle = '#bcbcbc'; g.fillRect(0, 0, n, n);               // material colour tints this (lines brighter)
  g.fillStyle = '#e2e2e2';
  for (let m = 10; m < 50; m += 10) {
    const k = Math.round(m * px);
    g.fillRect(k - 1.5, 0, 3, n); g.fillRect(0, k - 1.5, n, 3);
  }
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 4, n); g.fillRect(n - 4, 0, 4, n);            // major line straddles the seam
  g.fillRect(0, 0, n, 4); g.fillRect(0, n - 4, n, 4);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / 50, 1 / 50);                  // ShapeGeometry UVs are in metres
  t.anisotropy = maxAniso;
  return t;
}

function blobTexture() {
  const n = 64, cv = document.createElement('canvas'); cv.width = cv.height = n;
  const g = cv.getContext('2d'), gr = g.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
  gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, n, n);
  return new THREE.CanvasTexture(cv);
}

// Chase camera spot for drone position p (sim) and heading h: behind by CHASE.back, above by CHASE.up.
function chasePlace(out, p, h) {
  return out.set(p[0] - CHASE.back * Math.cos(h), Math.max(0.3, p[2] + CHASE.up), -(p[1] - CHASE.back * Math.sin(h)));
}

// Flat geometry from a 2D shape in sim (x, y), laid on the ground: rotateX(−90°) maps (x, y, 0) → (x, 0, −y).
function groundShape(shape) {
  const geo = new THREE.ShapeGeometry(shape);
  geo.rotateX(-Math.PI / 2);
  return geo;
}

export class View3D {
  constructor(canvas, quality = 'med') {
    this.canvas = canvas;
    this.quality = QUALITY[quality] ? quality : 'med';
    const Q = QUALITY[this.quality];
    this.aa = Q.aa;                                 // fixed for this context
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: Q.aa, powerPreference: 'high-performance' });
    r.setClearColor(C.bg, 1);
    this.uptiltDeg = { ...UPTILT_DEG };   // tweakable per mode
    this._w = 0; this._h = 0; this._dpr = 0;
    // Canvas size from a ResizeObserver, so the frame loop never reads clientWidth (a read after any
    // DOM write forces the browser to lay the page out again in the middle of the frame).
    this._cw = canvas.clientWidth; this._ch = canvas.clientHeight;
    this._ro = new ResizeObserver(() => { this._cw = canvas.clientWidth; this._ch = canvas.clientHeight; });
    this._ro.observe(canvas);

    const s = this.scene = new THREE.Scene();
    s.fog = new THREE.FogExp2(C.horizon, 0.0016);   // ≈ 2 % at 100 m, 47 % at 500 m, 92 % at 1 km

    this.camFpv = new THREE.PerspectiveCamera(FPV_VFOV, 16 / 9, 0.05, 3000);
    this.camChase = new THREE.PerspectiveCamera(CHASE_VFOV, 16 / 9, 0.1, 3000);

    s.add(new THREE.HemisphereLight(0xa9c0cc, 0x20292e, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(-300, 500, 200);
    s.add(sun);

    this._buildSky();
    this._maxAniso = r.capabilities.getMaxAnisotropy();
    this._buildGround(Math.min(Q.aniso, this._maxAniso));
    this._buildObstacles();
    this._buildTrees();
    this._buildDrone();
    this._buildTag();
    this.recvGroup = new THREE.Group(); s.add(this.recvGroup);
    this._recvRef = null; this._recvKey = '';

    // scratch objects, reused every frame
    this._m4 = new THREE.Matrix4();
    this._v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    this._p3 = new THREE.Vector3();
    this._chase = { pos: new THREE.Vector3(), hdg: 0, init: false };
    this._lastCam = '';
    this._tPrev = 0;
  }

  // ---------- scene construction ----------
  _buildSky() {
    // Sphere with a vertical colour gradient; follows the camera so it is always "at infinity".
    const geo = new THREE.SphereGeometry(2500, 32, 16);
    const pos = geo.attributes.position, col = new Float32Array(pos.count * 3);
    const hz = new THREE.Color(C.horizon), zn = new THREE.Color(C.zenith), c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const e = Math.max(0, pos.getY(i) / 2500);                 // sin(elevation), 0 at/below horizon
      c.copy(hz).lerp(zn, Math.pow(e, 0.6));
      col[3 * i] = c.r; col[3 * i + 1] = c.g; col[3 * i + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.sky = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
    this.sky.renderOrder = -1;
    this.scene.add(this.sky);
  }

  _buildGround(maxAniso) {
    const s = this.scene, tex = this.gridTex = gridTexture(maxAniso);
    // Footprint and the margin around it are two non-overlapping shapes (no z-fighting).
    const inner = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(W, 0), new THREE.Vector2(W, H), new THREE.Vector2(0, H)]);
    const outer = new THREE.Shape([
      new THREE.Vector2(-MARGIN, -MARGIN), new THREE.Vector2(W + MARGIN, -MARGIN),
      new THREE.Vector2(W + MARGIN, H + MARGIN), new THREE.Vector2(-MARGIN, H + MARGIN)]);
    outer.holes.push(new THREE.Path([new THREE.Vector2(0, 0), new THREE.Vector2(0, H), new THREE.Vector2(W, H), new THREE.Vector2(W, 0)]));
    s.add(new THREE.Mesh(groundShape(inner), new THREE.MeshLambertMaterial({ color: C.ground, map: tex })));
    s.add(new THREE.Mesh(groundShape(outer), new THREE.MeshLambertMaterial({ color: C.groundOut, map: tex })));

    // Footprint boundary: thin amber strips on the ground + posts every 100 m (tall at corners).
    const stripMat = new THREE.MeshBasicMaterial({ color: C.warn, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    const edge = (x0, y0, x1, y1) => {
      const len = Math.hypot(x1 - x0, y1 - y0), m = new THREE.Mesh(new THREE.PlaneGeometry(len, 0.8), stripMat);
      m.rotation.x = -Math.PI / 2;
      m.position.set((x0 + x1) / 2, 0.02, -(y0 + y1) / 2);
      m.rotation.z = Math.atan2(y1 - y0, x1 - x0);
      s.add(m);
    };
    edge(0, 0, W, 0); edge(W, 0, W, H); edge(W, H, 0, H); edge(0, H, 0, 0);
    const postMat = new THREE.MeshLambertMaterial({ color: C.warn, emissive: C.warn, emissiveIntensity: 0.35 });
    const post = new THREE.CylinderGeometry(0.25, 0.25, 1, 8); post.translate(0, 0.5, 0);
    const addPost = (x, y, h) => { const m = new THREE.Mesh(post, postMat); m.scale.y = h; m.position.set(x, 0, -y); s.add(m); };
    for (let x = 0; x <= W; x += 100) { addPost(x, 0, x % W ? 3 : 14); addPost(x, H, x % W ? 3 : 14); }
    for (let y = 100; y < H; y += 100) { addPost(0, y, 3); addPost(W, y, 3); }
  }

  _buildObstacles() {
    const s = this.scene;
    const pMat = new THREE.MeshLambertMaterial({ color: C.pillar });
    const capMat = new THREE.MeshLambertMaterial({ color: C.warn, emissive: C.warn, emissiveIntensity: 0.5 });
    const box = new THREE.BoxGeometry(1, 1, 1); box.translate(0, 0.5, 0);
    for (const [x, y, w, h] of OBSTACLES.pillars) {
      const m = new THREE.Mesh(box, pMat); m.scale.set(w, h, w); m.position.set(x, 0, -y); s.add(m);
      const cap = new THREE.Mesh(box, capMat); cap.scale.set(w + 0.2, 0.6, w + 0.2); cap.position.set(x, h, -y); s.add(cap);
    }
    // Square gate: frame in its local XY plane (normal = local z), then yawed about vertical.
    const gMat = new THREE.MeshLambertMaterial({ color: C.gate, emissive: C.gate, emissiveIntensity: 0.25 });
    const poleMat = new THREE.MeshLambertMaterial({ color: C.pillar });
    const bar = new THREE.BoxGeometry(1, 1, 1);
    for (const [x, y, z0, yawDeg, a] of OBSTACLES.gates) {
      const g = new THREE.Group(), t = 0.45, o = a + 2 * t;    // bar thickness, outer size
      const add = (cx, cy, sx, sy) => { const m = new THREE.Mesh(bar, gMat); m.scale.set(sx, sy, t); m.position.set(cx, cy, 0); g.add(m); };
      add(0, t / 2, o, t); add(0, o - t / 2, o, t);             // bottom, top
      add(-(a + t) / 2, o / 2, t, a); add((a + t) / 2, o / 2, t, a);
      if (z0 > 0) {                                              // support poles to the ground
        for (const sx of [-1, 1]) {
          const m = new THREE.Mesh(bar, poleMat); m.scale.set(0.3, z0, 0.3);
          m.position.set(sx * (a + t) / 2, -z0 / 2, 0); g.add(m);
        }
      }
      // local z (frame normal) → sim direction (cosψ, sinψ, 0) = three (cosψ, 0, −sinψ): rotation.y = ψ + 90°.
      g.rotation.y = THREE.MathUtils.degToRad(yawDeg) + Math.PI / 2;
      g.position.set(x, z0, -y);
      s.add(g);
    }
  }

  _buildTrees() {
    // Stylised cone trees, deterministic layout. Parallax from many small objects makes speed readable.
    const rnd = mulberry32(7), N = 320;
    const geo = new THREE.ConeGeometry(1, 1, 6); geo.translate(0, 0.5, 0);
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color: C.tree }), N);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), sc = new THREE.Vector3();
    const clear = (x, y) => {
      if (Math.hypot(x - 400, y - 250) < 70) return false;                       // spawn
      for (const [px, py, w] of OBSTACLES.pillars) if (Math.hypot(x - px, y - py) < w + 10) return false;
      for (const [gx, gy] of OBSTACLES.gates) if (Math.hypot(x - gx, y - gy) < 25) return false;
      if (Math.hypot(x - 110, y - 40) < 20 || Math.hypot(x - 690, y - 40) < 20) return false;  // default receivers
      return true;
    };
    let i = 0;
    while (i < N) {
      const inside = i < 150;
      const x = inside ? rnd() * W : -400 + rnd() * (W + 800);
      const y = inside ? rnd() * H : -400 + rnd() * (H + 800);
      if (!inside && x > -20 && x < W + 20 && y > -20 && y < H + 20) continue;   // margin trees stay outside
      if (!clear(x, y)) continue;
      const r = 1.5 + rnd() * 2.5, h = 5 + rnd() * 10;
      pos.set(x, 0, -y); sc.set(r, h, r); m.compose(pos, q, sc);
      mesh.setMatrixAt(i++, m);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.count = QUALITY[this.quality].trees;       // the first 150 are inside the footprint
    this.trees = mesh;
    this.scene.add(mesh);
  }

  _buildDrone() {
    // Original X-frame quad, ~0.5 m motor-to-motor diagonal. Built in mapped body axes:
    // nose +x, up +y, right +z (see header).
    const d = this.drone = new THREE.Group();
    const frame = new THREE.MeshLambertMaterial({ color: C.drone });
    const accent = new THREE.MeshLambertMaterial({ color: C.warn, emissive: C.warn, emissiveIntensity: 0.4 });
    const propFront = new THREE.MeshBasicMaterial({ color: C.warn, transparent: true, opacity: 0.6, depthWrite: false });
    const propRear = new THREE.MeshBasicMaterial({ color: 0xb8c6cd, transparent: true, opacity: 0.5, depthWrite: false });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.06, 0.1), frame); d.add(body);
    const top = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.04, 0.08), frame); top.position.set(-0.02, 0.05, 0); d.add(top);
    const a = 0.18;                                    // motor offset along each body axis
    const armGeo = new THREE.BoxGeometry(Math.SQRT2 * a, 0.02, 0.025);
    const motorGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.035, 10);
    const propGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.006, 24);
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const arm = new THREE.Mesh(armGeo, frame);
      arm.position.set(sx * a / 2, 0, sz * a / 2);
      arm.rotation.y = -Math.atan2(sz, sx);
      d.add(arm);
      const mo = new THREE.Mesh(motorGeo, frame); mo.position.set(sx * a, 0.02, sz * a); d.add(mo);
      const pr = new THREE.Mesh(propGeo, sx > 0 ? propFront : propRear); pr.position.set(sx * a, 0.04, sz * a); d.add(pr);
    }
    // Nose marker: camera pod + forward-pointing cone.
    const pod = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 0.04), accent); pod.position.set(0.11, 0.01, 0); d.add(pod);
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.025, 0.07, 8), accent);
    cone.rotation.z = -Math.PI / 2; cone.position.set(0.165, 0.01, 0); d.add(cone);
    this.scene.add(d);

    // Soft ground shadow: gives altitude cues near the ground in both camera modes.
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: blobTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }));
    this.shadow.rotation.x = -Math.PI / 2;
    this.scene.add(this.shadow);
  }

  _buildTag() {
    // Broadcast-reported position: camera-facing coral ring + dot, line to the ground, ground ring.
    const t = this.tag = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color: C.tag, fog: false });
    this.tagRing = new THREE.Mesh(new THREE.TorusGeometry(2, 0.22, 8, 40), mat);
    this.tagRing.add(new THREE.Mesh(new THREE.SphereGeometry(0.45, 12, 8), mat));
    t.add(this.tagRing);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    this.tagLine = new THREE.Line(lg, new THREE.LineBasicMaterial({ color: C.tag, transparent: true, opacity: 0.75, fog: false }));
    this.tagLine.frustumCulled = false;
    t.add(this.tagLine);
    this.tagFoot = new THREE.Mesh(new THREE.RingGeometry(1.4, 2, 32),
      new THREE.MeshBasicMaterial({ color: C.tag, transparent: true, opacity: 0.8, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }));
    this.tagFoot.rotation.x = -Math.PI / 2;
    t.add(this.tagFoot);
    t.visible = false;
    this.scene.add(t);
  }

  _syncReceivers(list) {
    if (list === this._recvRef) return;
    const key = list ? list.map(r => `${r.x},${r.y}`).join(';') : '';
    this._recvRef = list;
    if (key === this._recvKey) return;
    this._recvKey = key;
    const g = this.recvGroup;
    for (const c of g.children.slice()) g.remove(c);
    if (!list) return;
    if (!this._recvAssets) {
      const mast = new THREE.CylinderGeometry(0.12, 0.2, 6, 8); mast.translate(0, 3, 0);
      const foot = new THREE.RingGeometry(1.6, 2.2, 32); foot.rotateX(-Math.PI / 2);
      this._recvAssets = {
        mast, head: new THREE.OctahedronGeometry(1.0), foot,
        mastMat: new THREE.MeshLambertMaterial({ color: 0x3d5a63 }),
        headMat: new THREE.MeshBasicMaterial({ color: C.rf, fog: false }),   // stays visible across the field
        footMat: new THREE.MeshBasicMaterial({ color: C.rf, transparent: true, opacity: 0.6, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 })
      };
    }
    const A = this._recvAssets;
    for (const rc of list) {
      const m = new THREE.Group();
      m.add(new THREE.Mesh(A.mast, A.mastMat));
      const h = new THREE.Mesh(A.head, A.headMat); h.position.y = 6.5; m.add(h);
      const f = new THREE.Mesh(A.foot, A.footMat); f.position.y = 0.03; m.add(f);
      m.position.set(rc.x, 0, -rc.y);
      g.add(m);
    }
  }

  // ---------- per frame ----------
  // Quality change that doesn't need a new context (pixel ratio, anisotropy, tree count).
  setQuality(q) {
    if (!QUALITY[q]) return;
    this.quality = q;
    const Q = QUALITY[q];
    this.trees.count = Q.trees;
    this.gridTex.anisotropy = Math.min(Q.aniso, this._maxAniso);
    this.gridTex.needsUpdate = true;
    this._dpr = 0;                                 // re-size on the next frame
  }

  // One line for the perf overlay.
  info() {
    const c = this.canvas;
    return `3-D ${c.width}×${c.height} = ${(c.width * c.height / 1e6).toFixed(2)} MP · ×${this._dpr.toFixed(2)} · AA ${this.aa ? 'on' : 'off'} · ${QUALITY[this.quality].name}`;
  }

  _resize(cam) {
    const w = this._cw, h = this._ch, Q = QUALITY[this.quality];
    const fit = w * h > 0 ? Math.sqrt(Q.budget / (w * h)) : Q.cap;
    const dev = window.devicePixelRatio || 1, dpr = Math.max(Math.min(Q.floor, dev), Math.min(dev, Q.cap, fit));
    if (w !== this._w || h !== this._h || dpr !== this._dpr) {
      this._w = w; this._h = h; this._dpr = dpr;
      this.renderer.setPixelRatio(dpr);
      this.renderer.setSize(w, h, false);         // false: leave CSS size to the stylesheet
    }
    if (cam.aspect !== w / h) { cam.aspect = w / h; cam.updateProjectionMatrix(); }
  }

  // FPV: camera axes from the body columns of R. With uptilt θ:
  //   forward f = cosθ·n + sinθ·u,  up = −sinθ·n + cosθ·u,  right = −l
  // (n, l, u = columns 0, 1, 2 of R). three's camera looks down local −z, so basis = (right, up, −f).
  _fpv(R, p, mode) {
    const cam = this.camFpv, [n, u, rt, tmp] = this._v;
    const th = THREE.MathUtils.degToRad(this.uptiltDeg[mode] ?? UPTILT_DEG.acro);
    const c = Math.cos(th), s = Math.sin(th);
    // world (sim) → three: (a, b, c) → (a, c, −b)
    n.set(R[0], R[6], -R[3]);
    u.set(R[2], R[8], -R[5]);
    rt.set(-R[1], -R[7], R[4]);
    tmp.copy(n).multiplyScalar(s).negate().addScaledVector(u, c);                // camera up
    const back = n.multiplyScalar(-c).addScaledVector(u, -s);                    // −forward (n reused)
    this._m4.makeBasis(rt, tmp, back);
    cam.quaternion.setFromRotationMatrix(this._m4);
    cam.position.set(p[0], p[2], -p[1]);
    return cam;
  }

  // Chase: behind and above along the smoothed heading, world-up kept (so it never rolls).
  // Velocity feed-forward removes steady-state lag at speed; then exponential smoothing.
  _chaseCam(R, p, v, dt, snap) {
    const cam = this.camChase, st = this._chase, tgt = this._v[0], look = this._v[1];
    const hx = R[0], hy = R[3];
    let hdg = st.hdg;
    if (hx * hx + hy * hy > 0.04) hdg = Math.atan2(hy, hx);                    // nose not near vertical
    else if (v && v[0] * v[0] + v[1] * v[1] > 4) hdg = Math.atan2(v[1], v[0]); // fall back to track
    if (snap || !st.init || chasePlace(tgt, p, hdg).distanceToSquared(st.pos) > 2500) {
      st.hdg = hdg; chasePlace(st.pos, p, hdg); st.init = true;                       // first frame, camera switch, respawn
    } else {
      let dh = hdg - st.hdg; dh -= 2 * Math.PI * Math.round(dh / (2 * Math.PI));
      st.hdg += dh * (1 - Math.exp(-CHASE.kHdg * dt));
      chasePlace(tgt, p, st.hdg);
      if (v) { st.pos.x += v[0] * dt; st.pos.y += v[2] * dt; st.pos.z -= v[1] * dt; }
      st.pos.lerp(tgt, 1 - Math.exp(-CHASE.kPos * dt));
      st.pos.y = Math.max(0.3, st.pos.y);
    }
    cam.position.copy(st.pos);
    look.set(p[0] + CHASE.look * Math.cos(st.hdg), p[2], -(p[1] + CHASE.look * Math.sin(st.hdg)));
    cam.lookAt(look);
    return cam;
  }

  render({ R, p, v = null, camera = 'chase', tag = null, receivers = null, mode = 'acro' }) {
    const now = performance.now() / 1000;
    const dt = this._tPrev ? Math.min(0.1, Math.max(0, now - this._tPrev)) : 0;
    this._tPrev = now;
    const snap = camera !== this._lastCam; this._lastCam = camera;
    const fpv = camera === 'fpv';
    const cam = fpv ? this._fpv(R, p, mode) : this._chaseCam(R, p, v, dt, snap);
    this._resize(cam);
    if (!this._w || !this._h) return;            // hidden canvas

    this._syncReceivers(receivers);

    // Drone (hidden in FPV: the camera sits inside it).
    const d = this.drone;
    d.visible = !fpv;
    d.position.set(p[0], p[2], -p[1]);
    this._m4.set(
      R[0], R[2], -R[1], 0,
      R[6], R[8], -R[7], 0,
      -R[3], -R[5], R[4], 0,
      0, 0, 0, 1);
    d.quaternion.setFromRotationMatrix(this._m4);

    // Ground shadow fades out by 40 m altitude.
    const z = Math.max(0, p[2]), sh = this.shadow;
    sh.visible = z < 40;
    if (sh.visible) {
      sh.position.set(p[0], 0.04, -p[1]);
      const k = 0.7 + z / 25; sh.scale.set(k, k, 1);
      sh.material.opacity = 0.55 * (1 - z / 40);
    }

    // Broadcast tag.
    const t = this.tag;
    if (tag) {
      const p3 = this._p3.set(tag[0], tag[2], -tag[1]);
      const dist = p3.distanceTo(cam.position);
      t.visible = !(fpv && dist < TAG_HIDE_FPV);
      if (t.visible) {
        const r = this.tagRing;
        r.position.copy(p3);
        r.quaternion.copy(cam.quaternion);                     // face the camera
        r.scale.setScalar(Math.max(0.15, dist / TAG_PX));      // constant on-screen size (~2.3° radius)
        const a = this.tagLine.geometry.attributes.position;
        a.setXYZ(0, p3.x, p3.y, p3.z); a.setXYZ(1, p3.x, 0, p3.z); a.needsUpdate = true;
        const f = this.tagFoot;
        f.position.set(p3.x, 0.05, p3.z);
        f.scale.setScalar(Math.max(0.15, f.position.distanceTo(cam.position) / TAG_PX));
      }
    } else t.visible = false;

    this.sky.position.copy(cam.position);
    this.renderer.render(this.scene, cam);
  }

  dispose() {
    this.scene.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) for (const m of [].concat(o.material)) { if (m.map) m.map.dispose(); m.dispose(); }
    });
    if (this._recvAssets) for (const x of Object.values(this._recvAssets)) x.dispose();
    this._ro.disconnect();
    this.renderer.dispose();
  }
}
