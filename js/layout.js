// Workspace layout (UI only: no simulation data passes through this module).
//
// The screen is a fixed grid: the views area on top, the control strip along the bottom,
// and a dock on each side of the views. Panels (race, benchmark, log, notes, and the
// detection console) are moved between docks by moving their DOM node, so every id and
// event listener in main.js keeps working wherever the panel sits.
//   - race / bench / log / notes wait in a hidden parking area until opened.
//   - the console is never parked: when it isn't in a dock it sits in the views area,
//     beside or under the pilot view.
// Panels sharing a dock are split by draggable dividers; each panel's share of the dock
// height is a flex weight (L.sz), remembered with the dock widths.
//
// A preset is only a starting arrangement. After picking one you can open/close panels
// from the tabs, move a panel to the other dock, and drag a dock's edge or a divider to
// resize. The current arrangement is remembered between visits; "Save layout" stores it
// as your own preset.

import { CFG } from './config.js';

const KEY = 'sdb.layout.v2';             // last arrangement (v2: adds the console panel and splits)
const CUSTOM = 'sdb.layout.custom.v2';   // the user's saved preset
const CUSTOM_V1 = 'sdb.layout.custom.v1';

const PANEL_IDS = ['race', 'console', 'bench', 'log', 'notes', 'inspect'];
const HOME = 'console';                  // the panel that returns to the views area instead of parking

// lw / rw = dock widths as % of the stage width.
// views: 'auto' = side by side (50/50) unless stacking would draw the maps larger; 'stack' = always stacked.
// sz = flex weights of panels sharing a dock (missing = 1). A docked console with no weight is
// sized automatically (fitConsole); dragging its divider stores a weight and turns that off.
// Pilot: race over console in a 32% right column, console sized to the 8:5 world shape.
export const PRESETS = {
  pilot:    { name: 'Pilot',    views: 'auto',  left: [],       right: ['race', 'console'], lw: 26, rw: 32 },
  flight:   { name: 'Flight',   views: 'auto',  left: [],       right: [],                  lw: 26, rw: 30 },
  race:     { name: 'Race',     views: 'auto',  left: [],       right: ['race', 'log'],     lw: 26, rw: 34 },
  analysis: { name: 'Analysis', views: 'auto',  left: ['race'], right: ['bench'],           lw: 28, rw: 36 },
  study:    { name: 'Study',    views: 'stack', left: [],       right: ['bench', 'race'],   lw: 26, rw: 58 },
  learn:    { name: 'Learn',    views: 'auto',  left: [],       right: ['notes', 'log'],    lw: 26, rw: 30 }
};

const clone = o => JSON.parse(JSON.stringify(o));
const load = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const r3 = x => Math.round(x * 1000) / 1000;

// Repair anything stale in a stored layout (unknown panels, duplicates, odd widths or weights).
function sanitize(s) {
  if (!s || typeof s !== 'object') return null;
  const seen = new Set();
  const list = a => (Array.isArray(a) ? a : []).filter(id => PANEL_IDS.includes(id) && !seen.has(id) && seen.add(id));
  const sz = {};
  if (s.sz && typeof s.sz === 'object') {
    for (const id of PANEL_IDS) if (Number.isFinite(+s.sz[id]) && +s.sz[id] > 0) sz[id] = clamp(+s.sz[id], 0.05, 20);
  }
  return {
    preset: typeof s.preset === 'string' ? s.preset : '',
    views: s.views === 'stack' ? 'stack' : 'auto',
    left: list(s.left), right: list(s.right),
    lw: clamp(+s.lw || 26, 16, 65), rw: clamp(+s.rw || 30, 16, 65),
    sz
  };
}

// Custom preset: v2 key, or a valid v1 preset carried over once (v1 had no console/splits, so the
// console simply stays beside the pilot view and every panel gets weight 1).
function loadCustom() {
  const c = sanitize(load(CUSTOM));
  if (c) return c;
  const old = sanitize(load(CUSTOM_V1));
  if (old) store(CUSTOM, { ...old, preset: 'saved' });
  return old;
}

// Release a focused control so WASD / Space reach the flight input after a drag.
function releaseFocus() {
  const a = document.activeElement;
  if (a && a !== document.body && a.matches('button, select, input')) a.blur();
}

export function initLayout($) {
  const stage = $('stage'), views = $('views'), park = $('parking'), sel = $('preset');
  const dock = { left: $('dockL'), right: $('dockR') };
  const panel = {};
  // ?layout=<preset> in the URL wins (handy for sharing a demo link); else the last arrangement; else Pilot.
  const q = new URLSearchParams(location.search).get('layout');
  let L = PRESETS[q] ? { ...sanitize(clone(PRESETS[q])), preset: q }
        : sanitize(load(KEY)) || { ...sanitize(clone(PRESETS.pilot)), preset: 'pilot' };

  // ---- give every panel header the same buttons: move to the other dock, close ----
  for (const el of document.querySelectorAll('.panel')) {
    const id = el.dataset.panel;
    panel[id] = el;
    const head = el.querySelector('.ph');
    const mv = document.createElement('button');
    mv.className = 'mv';
    mv.addEventListener('click', () => move(id));
    const x = document.createElement('button');
    x.className = 'x';
    x.textContent = '✕';
    x.title = `Close ${head.querySelector('b').textContent}`;   // distinct names for screen readers
    x.setAttribute('aria-label', x.title);
    x.addEventListener('click', () => close(id));
    head.append(mv, x);
  }

  const sideOf = id => (L.left.includes(id) ? 'left' : L.right.includes(id) ? 'right' : null);
  const changed = () => { L.preset = ''; apply(); };
  const weight = id => L.sz[id] || 1;

  function open(id, side = 'right') { if (!sideOf(id)) { L[side].push(id); changed(); } }
  function close(id) { const s = sideOf(id); if (s) { L[s] = L[s].filter(x => x !== id); changed(); } }
  function move(id) {
    const s = sideOf(id);
    if (!s) { open(id); return; }                       // console in the views area: dock it on the right
    const t = s === 'left' ? 'right' : 'left';
    L[s] = L[s].filter(x => x !== id);
    L[t].push(id);
    changed();
  }

  // Grid columns: only docks that hold something take space.
  function setColumns() {
    const cols = [];
    if (L.left.length) cols.push(`${L.lw}%`);
    cols.push('minmax(0,1fr)');
    if (L.right.length) cols.push(`${L.rw}%`);
    stage.style.gridTemplateColumns = cols.join(' ');
  }

  function setWeights() {
    for (const id of PANEL_IDS) panel[id].style.flexGrow = sideOf(id) ? String(weight(id)) : '';
    fitConsole();
  }

  // Auto split for a docked console that has no stored weight. The world is 8:5, so a canvas of
  // width w needs height 5w/8 to show it without letterbox bars. Give the console that height,
  // unless the other panels in the dock would then have to scroll; in that case shrink it, but
  // no further than 3:1 (side bars ≤ 23% of the width each; at 1280×720 the Pilot dock needs
  // about 2.6:1 to show every detector row). Heights are set as flex weights in px:
  // with flex-basis 0, height_i = free·w_i/Σw, so weights that sum to the free height are exact.
  // Height a panel needs to show its body without scrolling (bottom of its last child + padding).
  const tall = el => {
    const pb = el.querySelector('.pb');
    let last = pb && pb.lastElementChild;
    while (last && !last.getClientRects().length) last = last.previousElementSibling;   // skip hidden (display:none) children
    if (!last) return el.offsetHeight;
    const inner = last.getBoundingClientRect().bottom - pb.getBoundingClientRect().top + pb.scrollTop + parseFloat(getComputedStyle(pb).paddingBottom);
    return el.offsetHeight - pb.clientHeight + inner;
  };
  const minH = el => parseFloat(getComputedStyle(el).minHeight) || 0;
  function fitConsole() {
    const side = sideOf(HOME);
    if (!side || L.sz[HOME]) return;
    const d = dock[side], ids = L[side], c = panel[HOME], cv = c.querySelector('canvas');
    if (ids.length < 2 || !d.clientHeight || getComputedStyle(d).display === 'contents') return;
    const others = ids.filter(id => id !== HOME);
    const free = d.clientHeight - (ids.length - 1) * 8;     // 8 px per divider
    const chrome = c.offsetHeight - cv.clientHeight, w = cv.clientWidth;
    const need = others.reduce((a, id) => a + tall(panel[id]), 0);
    let hc = Math.min(w * 5 / 8 + chrome, Math.max(w / 3 + chrome, free - need));
    hc = clamp(hc, minH(c), Math.max(minH(c), free - others.reduce((a, id) => a + minH(panel[id]), 0)));
    const wo = others.reduce((a, id) => a + weight(id), 0);
    c.style.flexGrow = hc.toFixed(1);
    for (const id of others) panel[id].style.flexGrow = ((free - hc) * weight(id) / wo).toFixed(1);
  }

  // Side by side gives each map (w/2) × h; stacked gives w × (h/2). The world is W × H,
  // so the map scale is s = min(width/W, height/H) for each option: pick the larger.
  // With the console docked, the pilot view has the views area to itself.
  function arrangeViews() {
    const solo = !!sideOf(HOME);
    const W = CFG.world.w, H = CFG.world.h, w = views.clientWidth, h = views.clientHeight;
    const side = Math.min(w / 2 / W, h / H), stack = Math.min(w / W, h / 2 / H);
    views.classList.toggle('solo', solo);
    views.classList.toggle('stack', !solo && (L.views === 'stack' || (w > 0 && stack > side * 1.05)));
  }
  const ro = new ResizeObserver(() => { arrangeViews(); fitConsole(); });
  ro.observe(stage); ro.observe(dock.left); ro.observe(dock.right);
  // Panel contents change height without the dock changing size (the scoreboard is filled after
  // this runs; longer text wraps), so watch every panel body's children too. The refit waits for
  // a task: resizing panels inside this callback would trip the ResizeObserver loop error.
  let refit = 0;
  const roBody = new ResizeObserver(() => { if (!refit) refit = setTimeout(() => { refit = 0; fitConsole(); }); });
  for (const id of PANEL_IDS) for (const el of panel[id].querySelectorAll('.pb > *')) roBody.observe(el);
  if (document.fonts) document.fonts.ready.then(fitConsole);   // web fonts change text wrapping

  // A divider between two panels in a dock. Dragging moves height from one to the other and
  // leaves the rest of the dock alone: heights follow the flex weights, so keeping wa + wb fixed
  // and setting wa' = (wa + wb)·ha'/(ha + hb) gives the new split exactly.
  function splitter(a, b) {
    const s = document.createElement('div');
    s.className = 'split';
    s.title = 'Drag to resize';
    s.addEventListener('pointerdown', e => {
      e.preventDefault();
      releaseFocus();
      s.setPointerCapture(e.pointerId);
      s.classList.add('drag');
      // Restate every weight in this dock from the current heights (covers the auto split too).
      const ids = L[sideOf(a)], H = id => panel[id].getBoundingClientRect().height;
      const tot = ids.reduce((x, id) => x + H(id), 0);
      for (const id of ids) L.sz[id] = r3(H(id) / tot * ids.length);
      const ha = H(a), hb = H(b), ma = minH(panel[a]), mb = minH(panel[b]);
      const wsum = weight(a) + weight(b), y0 = e.clientY;
      const onMove = ev => {
        const na = clamp(ha + ev.clientY - y0, ma, Math.max(ma, ha + hb - mb));
        L.sz[a] = r3(wsum * na / (ha + hb));
        L.sz[b] = r3(wsum - L.sz[a]);
        setWeights();                                    // canvases re-letterbox on the next frame (View.resize)
      };
      const onUp = () => {
        s.classList.remove('drag');
        s.removeEventListener('pointermove', onMove);
        s.removeEventListener('pointerup', onUp);
        s.removeEventListener('pointercancel', onUp);
        changed();
      };
      s.addEventListener('pointermove', onMove);
      s.addEventListener('pointerup', onUp);
      s.addEventListener('pointercancel', onUp);
    });
    return s;
  }

  // Put every panel DOM node where the layout says, then refresh tabs and the preset menu.
  function apply() {
    for (const side of ['left', 'right']) {
      const d = dock[side];
      for (const s of d.querySelectorAll('.split')) s.remove();
      for (const p of d.querySelectorAll('.panel')) park.append(p);
    }
    for (const side of ['left', 'right']) {
      const d = dock[side];
      L[side].forEach((id, i) => {
        if (i) d.append(splitter(L[side][i - 1], id));
        d.append(panel[id]);
        const mv = panel[id].querySelector('.mv'), x = panel[id].querySelector('.x');
        mv.textContent = side === 'left' ? '⇥' : '⇤';
        mv.title = side === 'left' ? 'Move to right dock' : 'Move to left dock';
        mv.setAttribute('aria-label', mv.title);
        x.hidden = false;
      });
      d.hidden = !L[side].length;
    }
    // The console goes back beside / under the pilot view when no dock holds it.
    const c = panel[HOME], cx = c.querySelector('.x'), cm = c.querySelector('.mv');
    if (!sideOf(HOME)) {
      views.append(c);
      cm.textContent = '⇥';
      cm.title = 'Dock on the right';
      cm.setAttribute('aria-label', cm.title);
      cx.hidden = true;
    } else {
      cx.textContent = '↩';
      cx.title = 'Back beside the pilot view';
      cx.setAttribute('aria-label', cx.title);
    }
    setWeights();
    setColumns();
    arrangeViews();
    for (const t of document.querySelectorAll('.tab')) t.setAttribute('aria-pressed', sideOf(t.dataset.tab) ? 'true' : 'false');
    fillMenu();
    store(KEY, L);
  }

  function fillMenu() {
    const opts = Object.entries(PRESETS).map(([k, p]) => [k, p.name]);
    if (loadCustom()) opts.push(['saved', 'My layout']);
    if (!L.preset) opts.push(['', 'Modified']);
    sel.innerHTML = opts.map(([v, n]) => `<option value="${v}">${n}</option>`).join('');
    sel.value = L.preset;
  }

  sel.addEventListener('change', () => {
    const v = sel.value;
    const src = v === 'saved' ? loadCustom() : PRESETS[v] && clone(PRESETS[v]);
    if (!src) return;
    L = { ...sanitize(src), preset: v };
    if (q) history.replaceState(null, '', location.pathname);   // drop ?layout= once the user picks
    apply();
  });

  $('saveLayout').addEventListener('click', () => {
    store(CUSTOM, { ...L, preset: 'saved' });
    L.preset = 'saved';
    apply();
  });

  for (const t of document.querySelectorAll('.tab')) {
    t.addEventListener('click', () => (sideOf(t.dataset.tab) ? close(t.dataset.tab) : open(t.dataset.tab)));
  }

  // ---- drag a dock's inner edge to resize it ----
  for (const g of document.querySelectorAll('.grip')) {
    const side = g.dataset.side;
    g.addEventListener('pointerdown', e => {
      e.preventDefault();
      releaseFocus();
      g.setPointerCapture(e.pointerId);
      g.classList.add('drag');
      const onMove = ev => {
        const r = stage.getBoundingClientRect();
        const pct = side === 'left' ? (ev.clientX - r.left) / r.width * 100 : (r.right - ev.clientX) / r.width * 100;
        L[side === 'left' ? 'lw' : 'rw'] = Math.round(clamp(pct, 16, 65) * 10) / 10;
        setColumns();
      };
      const onUp = () => {
        g.classList.remove('drag');
        g.removeEventListener('pointermove', onMove);
        g.removeEventListener('pointerup', onUp);
        g.removeEventListener('pointercancel', onUp);
        changed();
      };
      g.addEventListener('pointermove', onMove);
      g.addEventListener('pointerup', onUp);
      g.addEventListener('pointercancel', onUp);
    });
  }

  apply();
  return { open, close, toggle: id => (sideOf(id) ? close(id) : open(id)) };
}
