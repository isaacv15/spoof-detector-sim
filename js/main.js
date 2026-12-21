// Wires everything together: game loop, packets, live scoring, controls, calibration, benchmark.
import { CFG, DETECTORS, DEFAULTS } from './config.js';
import { makeRng } from './rng.js';
import { Quad } from './quad.js';
import { Sticks } from './sticks.js';
import { View3D, QUALITY } from './view3d.js';
import { ATTACKS, makeAttack } from './attacks.js';
import { makeFrame } from './broadcast.js';
import { DetectorBank } from './detectors.js';
import { Recorder } from './traj.js';
import { genHonestSet, genQuadTraj } from './autopilot3d.js';
import { collectHonest, thresholdsByMode, hFor } from './calibrate.js';
import { addFused } from './detectors.js';
import { runBench, BENCH_TYPES } from './benchmark.js';
import { View, drawPilot, drawConsole } from './render.js';
import { initLayout } from './layout.js';
import { perf } from './perf.js';
import { Inspector } from './inspector.js';
import { Console3D } from './console3d.js';

const $ = id => document.getElementById(id);
// DOM writes only when the value changes: setting the same text still replaces the text node and makes
// the browser redo style and layout for it.
const setText = (el, s) => { s = String(s); if (el._t !== s) { el._t = s; el.textContent = s; } };
const setClass = (el, s) => { if (el._c !== s) { el._c = s; el.className = s; } };
const setWidth = (el, s) => { if (el._w !== s) { el._w = s; el.style.width = s; } };
const opts = { ...DEFAULTS };
let rng = makeRng((Date.now() % 1e9) | 0);
const rec = new Recorder();
// hm = { mode: thresholds } from calibrate.js (one group 'all' when calibrated on recorded flying); h = the flat
// thresholds of the current flight mode, re-picked when the mode changes.
let autoTraj = null, honestCol = null, calSrc = 'autopilot flights', hm = null, h = null;
const modeKey = () => (S.mode === 'acro' ? 'fpv' : 'beginner');   // calibration's name for the flight mode

const S = {
  drone: new Quad(), mode: 'beginner', cam: 'chase', crashT: null, flightT: 0, hudAcc: 0, t: 0, nextPkt: 0, seq: 0, bank: null,
  atk: null, tOn: 0, first: {}, prevAl: {}, held: {}, onsetAl: {}, fa: {}, honestT: 0, lastRace: null,
  reports: [], est: [], trail: [], lastFrame: null, stats: null, trailAcc: 0, src: 'Keyboard'
};

// ---------- logging ----------
function log(msg, cls = '') {
  const li = document.createElement('li');
  const t = document.createElement('span'); t.className = 't'; t.textContent = S.t.toFixed(1) + ' s';
  const m = document.createElement('span'); m.className = cls; m.textContent = msg;
  li.append(t, m);
  const ol = $('log');
  if (ol.firstElementChild && ol.firstElementChild.classList.contains('sub')) ol.innerHTML = '';
  ol.prepend(li);
  while (ol.children.length > 40) ol.lastElementChild.remove();
}

// ---------- calibration ----------
const fmtFA = () => ({ 5: '1 false alarm per 2 min', 1: '1 false alarm per 10 min', 0.1667: '1 false alarm per hour' })[opts.faPerTenMin] || `${opts.faPerTenMin} per 10 min`;

// "My flying" = every recorded segment of at least MIN_SEG seconds. Segments end at a respawn, crash or
// reset (traj.js Recorder), so a teleport is never replayed as flight.
const MIN_SEG = 30;

// Honest replay of every segment, pooled. collectHonest keeps each trajectory as its own track (fresh
// detector bank), so segments are never joined: interpolating across a break would replay the teleport
// as flight. Passes are chosen for ~2 h of replay in total.
function poolHonest(trajs) {
  const T = trajs.reduce((a, tr) => a + tr.T, 0);
  const col = collectHonest(trajs, opts, 11, Math.min(200, Math.ceil(7200 / Math.max(30, T))));
  col.segments = trajs.length; col.seconds = T;
  return col;
}

function calibrate(src) {
  const mine = src === 'mine' ? rec.trajs(MIN_SEG) : [];
  if (src === 'mine' && mine.length) {
    honestCol = poolHonest(mine);
    calSrc = 'your recorded flying';
  } else {
    autoTraj = autoTraj || genHonestSet(7, 30);          // one 30 min flight per mode, each carrying .mode
    honestCol = collectHonest(autoTraj, opts, 11, 2);
    calSrc = 'autopilot flights';
  }
  applyThresholds();
}

function applyThresholds() {
  hm = thresholdsByMode(honestCol, opts);
  h = hFor(hm, modeKey());
  resetTrack(true);
  $('calinfo').textContent = `Calibrated on ${calSrc} · ${Math.round(honestCol.minutes)} min honest · target ${fmtFA()}`;
  $('calinfo').title = `Thresholds calibrated on ${calSrc} (${Math.round(honestCol.minutes)} min of honest flying, replayed with fresh noise) so each detector gives about ${fmtFA()} when nothing is wrong.`;
}

// ---------- track / spoof control ----------
// The detection side gets only receiver-side settings (bearing noise, packet rate), never the
// attacker's (type, drift speed, jump sizes, smart flag): TF-32.
const detOpts = () => ({ bearingSigDeg: opts.bearingSigDeg, rate: opts.rate });
// Fused detectors (config.js entries with `fuse`) are added after bank.process by addFused(stats, h).

function resetTrack(clearCounts) {
  S.bank = new DetectorBank(h, detOpts());
  if (c3) c3.clearTrack();
  S.prevAl = {}; S.held = {}; S.onsetAl = {}; S.first = {}; S.reports = []; S.est = []; S.lastFrame = null; S.stats = null;
  if (clearCounts) { S.fa = {}; S.honestT = 0; S.lastFirst = null; S.lastElapsed = 0; }
  if (S.atk) { S.atk = null; syncSpoofBtn(); }
  consoleDirty = true;
  updateBoard();
}

// Ends the running attack. A spoof logs its race result; returns true if it was a spoof.
// A detector that was already alarming when the spoof started and never cleared is not a catch.
function endAttack() {
  const ty = S.atk.type;
  const elapsed = S.t - S.tOn;
  S.atk = null;
  syncSpoofBtn();
  if (!ATTACKS[ty].spoof) { log('GPS glitch cancelled'); return false; }
  S.lastFirst = { ...S.first }; S.lastElapsed = elapsed;   // the finished race stays drawn after resetTrack
  S.lastRace = {};
  const hits = [], miss = [], held = [];
  for (const d of DETECTORS) {
    const f = S.first[d.id];
    S.lastRace[d.id] = f !== undefined ? f.toFixed(1) + ' s' : S.onsetAl[d.id] ? 'already alarming' : 'missed';
    if (f !== undefined) hits.push([d.id, f]); else (S.onsetAl[d.id] ? held : miss).push(d.id);
  }
  hits.sort((a, b) => a[1] - b[1]);
  log(`Race result: ${hits.map(([id, f]) => `${id} ${f.toFixed(1)} s`).join(', ') || 'nobody caught it'}${miss.length ? ` · missed: ${miss.join(', ')}` : ''}${held.length ? ` · already alarming at the start: ${held.join(', ')}` : ''}`, 'on');
  return true;
}

function toggleSpoof() {
  if (S.atk) {
    if (endAttack()) { resetTrack(false); log('Spoof stopped. Track restarted as a new contact.'); }
  } else {
    S.atk = makeAttack(opts.attack, opts, rng, S.drone.state());
    S.tOn = S.t; S.first = {}; S.lastRace = null; S.lastFirst = null; S.lastElapsed = 0;
    // Snapshot which detectors are alarming right now: they only score once they have cleared first.
    for (const d of DETECTORS) S.held[d.id] = S.onsetAl[d.id] = !!S.prevAl[d.id];
    log(`${ATTACKS[opts.attack].name} started`, 'on');
    const on = DETECTORS.filter(d => S.onsetAl[d.id]).map(d => d.id);
    if (on.length && ATTACKS[opts.attack].spoof) log(`Already alarming at the start: ${on.join(', ')}. They count only if they clear and alarm again.`, 'fa');
  }
  syncSpoofBtn();
}

function syncSpoofBtn() {
  const b = $('spoof');
  const glitch = opts.attack === 'glitch';
  b.textContent = S.atk ? (ATTACKS[S.atk.type].spoof ? 'Stop spoof' : 'Cancel glitch') : (glitch ? 'Trigger glitch' : 'Start spoof');
  b.classList.toggle('stop', !!S.atk);
}

function pickAttack(a) {
  opts.attack = a;
  document.querySelectorAll('.atk').forEach(b => b.setAttribute('aria-pressed', b.dataset.a === a ? 'true' : 'false'));
  $('atkdesc').textContent = ATTACKS[a].desc + (S.atk ? ' Takes effect on the next start.' : '');
  syncSpoofBtn();
}

// ---------- one received packet ----------
function onPacket() {
  if (S.drone.crashed) return;                           // a crashed drone is down: nothing sent, nothing scored
  const dtP = 1 / opts.rate;
  S.seq++;
  const tr = S.drone.state();
  let a = null;
  if (S.atk) {
    S.atk.update(dtP, tr);
    a = S.atk;
    if (S.atk.done) { S.atk = null; log('GPS glitch over'); syncSpoofBtn(); }
  }
  // Honest time, defined as in benchmark.js: every TRANSMITTED packet interval (received or dropped) once
  // the track is past warm-up, with no attack running (a GPS glitch is not honest flight either).
  if (!a && S.bank.n > CFG.det.warmup) S.honestT += dtP;
  if (rng() < CFG.dropProb) return;                      // packet missed by the receivers
  const f = makeFrame(rng, S.t, S.seq, tr, a, opts);
  S.lastFrame = f;
  consoleDirty = true;
  S.reports.push(f.pos); if (S.reports.length > 80) S.reports.shift();

  // ---- truth firewall: the detector bank only ever receives the frame ----
  const s = addFused(S.bank.process(f), h);
  if (S.bank.kf.ready) { S.est.push(S.bank.kf.pos()); if (S.est.length > 80) S.est.shift(); }
  if (!s) { boardDirty = true; return; }
  S.stats = s;
  insp.packet(S.bank.trace, s, h);

  const spoofOn = !!(a && ATTACKS[a.type].spoof);
  for (const d of DETECTORS) {
    const al = s[d.id] > h[d.id];
    if (spoofOn) {
      // A catch needs an alarm the spoof caused: a detector alarming at onset must clear first.
      if (!al) S.held[d.id] = false;
      else if (S.first[d.id] === undefined && !S.held[d.id]) {
        S.first[d.id] = S.t - S.tOn;
        log(`${d.id} ${d.name} flagged the spoof after ${S.first[d.id].toFixed(1)} s`, 'hit');
      }
    } else if (al && !S.prevAl[d.id]) {
      // During an honest GPS glitch an alarm is logged but not counted (benchmark.js excludes glitch time too).
      if (a) log(`${d.id} ${d.name}: alarm during GPS glitch (not counted as a false alarm)`, 'fa');
      else { S.fa[d.id] = (S.fa[d.id] || 0) + 1; log(`${d.id} ${d.name}: false alarm`, 'fa'); }
    }
    S.prevAl[d.id] = al;
  }
  boardDirty = true;
}

// ---------- scoreboard ----------
// Packets only mark the board dirty; the frame loop redraws it once, with the other DOM writes.
let boardDirty = false;
let lanes = [];                           // [{id, tr, fill}] cached at build time
function buildBoard() {
  $('board').tBodies[0].innerHTML = DETECTORS.map(d => `<tr class="lane" data-id="${d.id}">
    <td title="${d.note}"><b>${d.id}</b>${d.name}</td>
    <td><div class="track"><i class="tfill" id="t-${d.id}"></i></div><div class="bar"><i id="b-${d.id}"></i><span></span></div></td>
    <td><span class="chip" id="s-${d.id}">Clear</span></td>
    <td class="num" id="d-${d.id}">–</td>
    <td class="num" id="f-${d.id}">0</td></tr>`).join('');
  lanes = DETECTORS.map(d => ({ id: d.id, tr: $('t-' + d.id).closest('tr'), fill: $('t-' + d.id) }));
}

function updateBoard() {
  if (!h) return;
  const spoofOn = !!(S.atk && ATTACKS[S.atk.type].spoof);
  const held = !spoofOn && !!S.lastFirst;
  const first = spoofOn ? S.first : held ? S.lastFirst : {};
  const elapsed = spoofOn ? S.t - S.tOn : held ? S.lastElapsed : 0;
  setText($('raceT'), spoofOn || held ? elapsed.toFixed(1) + ' s' : '–');
  const re = $('raceEmpty'); if (re && re.hidden !== (spoofOn || held)) re.hidden = spoofOn || held;
  const fired = DETECTORS.filter(d => first[d.id] !== undefined).sort((a, b) => first[a.id] - first[b.id]).map(d => d.id);
  for (const d of DETECTORS) {
    const r = S.stats ? S.stats[d.id] / h[d.id] : 0;
    const bar = $('b-' + d.id);
    setWidth(bar, Math.min(100, r / 1.5 * 100).toFixed(1) + '%');
    if ((bar._hot = r >= 1) !== bar.classList.contains('hot')) bar.classList.toggle('hot', bar._hot);
    const chip = $('s-' + d.id);
    setText(chip, r >= 1 ? 'Alarm' : r >= 0.6 ? 'Rising' : 'Clear');
    setClass(chip, 'chip' + (r >= 1 ? ' alarm' : r >= 0.6 ? ' warn' : ''));
    const f = first[d.id];
    setText($('d-' + d.id), f !== undefined ? f.toFixed(1) + ' s' : spoofOn ? (S.held[d.id] ? 'already alarming' : '…') : S.lastRace ? S.lastRace[d.id] : '–');
    setText($('f-' + d.id), S.fa[d.id] || 0);
  }
  const Tm = CFG.bench.Tmax;
  for (const L of lanes) {
    const f = first[L.id];
    setWidth(L.fill, (Math.min(1, (f !== undefined ? f : elapsed) / Tm) * 100).toFixed(1) + '%');
    setClass(L.fill, f !== undefined ? 'tfill done' : 'tfill');
    const k = fired.indexOf(L.id), ord = String(k >= 0 ? k : fired.length + DETECTORS.findIndex(d => d.id === L.id));
    if (L.tr.style.order !== ord) L.tr.style.order = ord;
  }
  setText($('boardnote'), `Honest flight this track: ${(S.honestT / 60).toFixed(1)} min. Every threshold targets ${fmtFA()}. The white tick on each bar is the alarm line.`);
}

// Display-only state for the CSS: body[data-state] and the topbar pill. Gates nothing.
function syncState() {
  const sp = !!(S.atk && ATTACKS[S.atk.type].spoof);
  const det = !!S.atk && sp && S.first.D7 !== undefined;
  const st = S.atk ? (det ? 'detected' : 'spoofing') : (!S.bank.kf.ready || S.bank.n <= CFG.det.warmup) ? 'fly' : 'armed';
  const b = document.body;
  if (b.dataset.state !== st) b.dataset.state = st;
  const p = $('pstat');
  if (!S.atk) { setText(p, 'Honest'); setClass(p, 'pill honest'); }
  else if (det) { setText(p, `Detected · ${S.first.D7.toFixed(1)} s`); setClass(p, 'pill detected'); }
  else if (sp) { setText(p, `Spoofing · ${ATTACKS[S.atk.type].name} · ${(S.t - S.tOn).toFixed(1)} s`); setClass(p, 'pill spoofing'); }
  else { setText(p, `GPS glitch · ${(S.t - S.tOn).toFixed(1)} s`); setClass(p, 'pill glitch'); }
}

function updateChips() {
  syncState();
  const c = $('cstat');
  if (!S.stats) { setText(c, S.lastFrame ? 'Acquiring track' : 'Waiting for packets'); setClass(c, 'chip'); return; }
  let n = 0;
  for (const d of DETECTORS) if (S.stats[d.id] > h[d.id]) n++;
  if (S.stats.D7 > h.D7) { setText(c, `Spoof suspected · ${n} of ${DETECTORS.length} alarming`); setClass(c, 'chip alarm'); }
  else if (n) { setText(c, `${n} of ${DETECTORS.length} alarming`); setClass(c, 'chip warn'); }
  else { setText(c, 'Track consistent'); setClass(c, 'chip'); }
}

// ---------- game loop ----------
// Flight modes: 'beginner' (DJI-style, self-levelling, altitude hold) and 'acro' (FPV rate mode).
// Each mode has a default camera; C switches camera, M switches mode, Enter respawns.
const SPAWN = [CFG.world.w / 2, CFG.world.h / 2, 0];
const MODE_CAM = { beginner: 'chase', acro: 'fpv' };

function setMode(m) {
  S.mode = m;
  const nh = hFor(hm, modeKey());
  if (nh && nh !== h) { h = nh; resetTrack(true); }       // the other mode has its own thresholds: new track, counts restart
  sticks.setMode(m, { airborne: !S.drone.onGround });
  setCam(MODE_CAM[m]);
  document.querySelectorAll('.fm').forEach(b => b.setAttribute('aria-pressed', b.dataset.m === m ? 'true' : 'false'));
  const badge = $('hudMode');
  badge.textContent = m === 'acro' ? 'FPV' : 'BEGINNER';
  badge.classList.toggle('acro', m === 'acro');
}
function setCam(c) {
  S.cam = c;
  document.querySelectorAll('.cm').forEach(b => b.setAttribute('aria-pressed', b.dataset.c === c ? 'true' : 'false'));
}
// A crash or respawn ends the contact: any spoof ends with its race result, the detectors start a fresh
// track (the teleport, or the frozen wreck, must never reach them as flight: TF-23), and the recorder starts
// a new segment so calibration never replays the jump (TF-35).
function newContact(why) {
  if (S.atk) endAttack();
  resetTrack(false);
  rec.cut();
  log(why);
}
function respawn() {
  S.drone.reset(...SPAWN);
  sticks.reset();
  S.crashT = null; S.flightT = 0; S.trail = [];
  newContact('Respawned. Track restarted as a new contact.');
}

const layout = initLayout($);
const sticks = new Sticks({
  leftPad: $('padL'), rightPad: $('padR'),
  onKey: e => {
    if (e.code === 'Space' && e.target.tagName !== 'BUTTON') { toggleSpoof(); return true; }
    const n = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(e.code);
    if (n >= 0) { pickAttack(['jumpA', 'jumpB', 'drift', 'glitch'][n]); return true; }
    if (e.code === 'KeyR') { resetTrack(true); rec.cut(); log('Track reset'); return true; }
    if (e.code === 'KeyM') { setMode(S.mode === 'acro' ? 'beginner' : 'acro'); return true; }
    if (e.code === 'KeyC') { setCam(S.cam === 'fpv' ? 'chase' : 'fpv'); return true; }
    if (e.code === 'Enter' && e.target.tagName !== 'BUTTON') { respawn(); return true; }
    if (e.code === 'KeyF') { perf.toggle(); return true; }
    if (e.code === 'KeyL') { layout.cycle(); return true; }
    if (e.code === 'Slash' && e.shiftKey) { layout.keys(); return true; }
    if (e.code === 'KeyQ') { const k = Object.keys(QUALITY); setQuality(k[(k.indexOf(quality) + 1) % k.length]); log(`Quality: ${QUALITY[quality].name}`); return true; }
    return false;
  }
});
// Render quality (low / med / high, see QUALITY in view3d.js), remembered between visits.
const QKEY = 'sdb.quality.v1';
let quality = 'med';
try { const q = localStorage.getItem(QKEY); if (QUALITY[q]) quality = q; } catch { /* private mode */ }

// 3D pilot view; if WebGL is unavailable, fall back to the 2-D top-down pilot view.
let pv = null, pv2d = null;
try { pv = new View3D($('pilot'), quality); } catch (err) { pv2d = new View($('pilot')); }
const cv = new View($('console'), quality === 'low' ? 1 : 2);
let c3 = null, c3Fail = false;          // 3-D console, created on first use (own WebGL canvas)
function set3d(on) {
  const b = $('c3dBtn'), c2 = $('console');
  if (on && !c3 && !c3Fail) {
    const cn = document.createElement('canvas'); cn.id = 'console3d'; cn.setAttribute('role', 'img');
    cn.setAttribute('aria-label', '3-D detection console: receivers, bearing rays, tags, Kalman estimates');
    $('cvbox').appendChild(cn);
    try { c3 = new Console3D(cn, { center: [CFG.world.w / 2, CFG.world.h / 2, 30], size: CFG.world.w }); } catch (e) { cn.remove(); c3Fail = true; }
  }
  const act = on && !!c3; b.setAttribute('aria-pressed', act ? 'true' : 'false');
  c2.style.display = act ? 'none' : ''; if (c3) c3.canvas.style.display = act ? '' : 'none';
  consoleDirty = true;
}
function feed3d(now, st) {            // frame-derived data only; truth passes only while "Reveal truth" is on
  if (!c3 || $('c3dBtn').getAttribute('aria-pressed') !== 'true') return false;
  const e = S.bank.ekf, tr = S.bank.trace, k = S.bank.kf;
  return c3.update(now, {
    frame: S.lastFrame, receivers: CFG.receivers,
    kf: k.ready ? { pos: k.pos(), sig: k.sigPos() } : null,
    d8: e && e.ready && tr && tr.d8 ? { p: tr.d8.p, sig: [Math.sqrt(e.P[0][0]), Math.sqrt(e.P[1][1]), Math.sqrt(e.P[2][2])] } : null,
    truth: REVEAL.checked && st ? st.p : null
  });
}
$('c3dBtn').addEventListener('click', () => set3d($('c3dBtn').getAttribute('aria-pressed') !== 'true'));
let consoleDirty = true;                 // console redraws only when a packet arrives, the size changes, or truth is shown
perf.attach(document.querySelector('.cv.fpv'), () => {
  if (pv) return pv.info();
  const c = $('pilot');
  return `2-D view ${c.width}×${c.height} = ${(c.width * c.height / 1e6).toFixed(2)} MP`;
});

function setQuality(q) {
  if (!QUALITY[q]) return;
  quality = q;
  try { localStorage.setItem(QKEY, q); } catch { /* private mode */ }
  $('quality').value = q;
  document.body.dataset.quality = q;
  document.querySelector('.cv.fpv').classList.toggle('q-low', q === 'low');
  cv.dprCap = q === 'low' ? 1 : 2;
  if (!pv) return;
  if (QUALITY[q].aa === pv.aa) { pv.setQuality(q); return; }
  // Antialiasing is fixed when a WebGL context is made, and a canvas keeps its first context,
  // so swap in a fresh canvas and rebuild the 3-D view on it.
  const old = $('pilot'), fresh = old.cloneNode(false);
  pv.dispose();
  old.replaceWith(fresh);
  try { pv = new View3D(fresh, q); } catch (err) { pv = null; pv2d = new View(fresh); }
}
let last = performance.now(), acc = 0;
const TAG = [0, 0, 0], REVEAL = $('reveal'), CALMINE = $('calMine');

// HUD (pilot-side display, ~10 Hz)
function updateHud(st) {
  const hdg = ((90 - st.yaw * 180 / Math.PI) % 360 + 360) % 360;      // compass: 0 = north, clockwise
  setText($('hudHdg'), String(Math.round(hdg) % 360).padStart(3, '0'));
  const t = Math.floor(S.flightT);
  setText($('hudTime'), `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`);
  setText($('hudAlt'), st.p[2].toFixed(1));
  setText($('hudSpd'), Math.round(st.speed * 3.6));
  setText($('hudThr'), Math.round(st.throttle * 100));
  setWidth($('hudThrBar'), (st.throttle * 100).toFixed(0) + '%');
  const state = st.crashed ? 'crashed' : (!st.onGround || st.throttle > 0.05) ? 'armed' : '';
  const se = $('hudState');
  setText(se, state === 'crashed' ? 'CRASHED' : state === 'armed' ? 'ARMED' : 'DISARMED');
  setClass(se, 'hud-state' + (state ? ' ' + state : ''));
  const msg = $('hudMsg');
  setText(msg, st.crashed ? 'CRASHED · respawning (Enter)' : '');
  setClass(msg, 'hud-msg' + (st.crashed ? ' alarm' : ''));
}

// Frame timing for the perf overlay (F): lap(k) adds the time since the previous lap to section k.
let lapT = 0;
const lap = k => { const t = performance.now(); perf.add(k, t - lapT); lapT = t; };

// One frame of simulation, no drawing: fixed physics steps (packets fire inside them), flight time,
// the recorder and crash handling. dt is frame time (s). The frame loop and the page test both call it.
function advance(dt, cmd) {
  acc += dt;
  while (acc >= CFG.physDt) {
    S.drone.step(cmd, S.mode, CFG.physDt);
    S.t += CFG.physDt; acc -= CFG.physDt;
    if (S.t >= S.nextPkt) {
      S.nextPkt += 1 / opts.rate;
      if (S.nextPkt < S.t) S.nextPkt = S.t + 1 / opts.rate;
      onPacket();
    }
  }
  const st = S.drone.state();
  // Record every airborne frame (a hover is honest flight too); on the ground or crashed, nothing.
  if (!st.onGround && !st.crashed) { S.flightT += dt; rec.push(st, dt); }
  if (st.crashed) {                                        // auto-respawn 2 s after a crash
    if (S.crashT === null) { S.crashT = S.t; log('Crashed. Respawning in 2 s.', 'fa'); newContact('Track ended at the crash.'); }
    else if (S.t - S.crashT > 2) respawn();
  }
  S.trailAcc += dt;
  if (S.trailAcc > 0.05) { S.trailAcc = 0; S.trail.push(st.p); if (S.trail.length > 300) S.trail.shift(); }
  return st;
}

function loop(now) {
  lapT = performance.now();
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  const cmd = sticks.read(dt);
  S.src = cmd.src;
  const st = advance(dt, cmd);
  const speed = Math.hypot(st.v[0], st.v[1]);

  // Tag = where the broadcast says the drone is (horizontal); drawn at the drone's height.
  let tag = null;
  if (S.lastFrame) { tag = TAG; tag[0] = S.lastFrame.pos[0]; tag[1] = S.lastFrame.pos[1]; tag[2] = st.p[2]; }
  lap('phys');
  if (pv) pv.render({ R: st.R, p: st.p, v: st.v, camera: S.cam, tag, receivers: CFG.receivers, mode: S.mode });
  else drawPilot(pv2d, { p: st.p, yaw: st.yaw, trail: S.trail, tag: S.lastFrame && S.lastFrame.pos, speed, src: S.src });
  lap('r3d');
  // The console shows only received packets, so it changes when one arrives (or on resize, or while
  // the moving truth marker is shown). Redrawing it every frame was 30× more work than needed at 2 Hz.
  const truth = REVEAL.checked;
  if (!layout.consoleShown()) { /* console panel hidden: draw nothing */ }
  else if (c3 && $('c3dBtn').getAttribute('aria-pressed') === 'true') feed3d(now, st);
  else if (cv.resize() || consoleDirty || truth || truth !== S.truthShown) {
    consoleDirty = false; S.truthShown = truth;
    drawConsole(cv, {
      frame: S.lastFrame, reports: S.reports, est: S.est,
      kf: S.bank.kf.ready ? { pos: S.bank.kf.pos(), sig: S.bank.kf.sigPos() } : null,
      truth: truth ? st.p : null,
      alarm: S.stats && S.stats.D7 > h.D7
    });
  }
  lap('r2d');
  // DOM writes last, after all drawing, and only where something changed.
  sticks.show();
  S.hudAcc += dt;
  if (S.hudAcc > 0.1) { S.hudAcc = 0; updateHud(st); }
  if (boardDirty) { boardDirty = false; updateBoard(); }
  updateChips();
  insp.update(now, S.bank);
  S.recAcc = (S.recAcc || 0) + dt;
  if (S.recAcc > 1) {                                      // once a second: trajs() copies the samples
    S.recAcc = 0;
    const noRec = rec.trajs(MIN_SEG).reduce((a, tr) => a + tr.T, 0) < 60;
    if (CALMINE.disabled !== noRec) CALMINE.disabled = noRec;
  }
  lap('ui');
  perf.frame(now);
  requestAnimationFrame(loop);
}

// ---------- controls ----------
function bindRange(id, fmt, onChange) {
  const el = $(id), out = $('o-' + id);
  el.value = opts[id];
  const show = () => { out.textContent = fmt(+el.value); };
  show();
  el.addEventListener('input', () => { opts[id] = +el.value; show(); });
  el.addEventListener('change', () => { if (onChange) onChange(); });
}
bindRange('driftSpeed', v => v.toFixed(1) + ' m/s');
bindRange('jumpR', v => v + ' m');
bindRange('jumpStep', v => v + ' m per packet');
bindRange('bearingSigDeg', v => v.toFixed(1) + '°', () => { calibrate(calSrc.startsWith('your') ? 'mine' : 'auto'); log('Bearing noise changed: thresholds recalibrated'); });

$('rate').value = String(opts.rate);
$('rate').addEventListener('change', e => { opts.rate = +e.target.value; calibrate(calSrc.startsWith('your') ? 'mine' : 'auto'); log(`Packet rate ${opts.rate} Hz: thresholds recalibrated`); });
$('faPerTenMin').value = String(opts.faPerTenMin);
$('faPerTenMin').addEventListener('change', e => { opts.faPerTenMin = +e.target.value; applyThresholds(); log(`False-alarm target: ${fmtFA()}`); });
{ const ax = $('axes'), cur = sticks.gamepadAxes.join(',');
  if ([...ax.options].some(o => o.value === cur)) ax.value = cur;  // TF-53: show restored mapping
  ax.addEventListener('change', e => { sticks.gamepadAxes = e.target.value.split(',').map(Number); }); }
document.querySelectorAll('.fm').forEach(b => b.addEventListener('click', () => setMode(b.dataset.m)));
document.querySelectorAll('.cm').forEach(b => b.addEventListener('click', () => setCam(b.dataset.c)));
$('smart').checked = opts.smart;
$('smart').addEventListener('change', e => { opts.smart = e.target.checked; });

document.querySelectorAll('.atk').forEach(b => b.addEventListener('click', () => pickAttack(b.dataset.a)));
$('spoof').addEventListener('click', toggleSpoof);
$('reset').addEventListener('click', () => { resetTrack(true); rec.cut(); log('Track reset'); });
$('calMine').addEventListener('click', () => { calibrate('mine'); log('Recalibrated on your recorded flying'); });
// Mouse clicks shouldn't leave focus on a button, or Space would press it instead of toggling the spoof.
// Delegated, so buttons that layout.js adds to panel headers are covered too.
document.addEventListener('click', e => { const b = e.target.closest('button'); if (b && e.detail > 0) b.blur(); });
// Likewise a slider or dropdown that keeps focus would swallow WASD / Space, so release it after a change.
// Only after a pointer change: a keyboard step must keep focus so the next arrow adjusts the control again.
let lastInputPointer = false;
document.addEventListener('pointerdown', () => { lastInputPointer = true; }, true);
document.addEventListener('keydown', () => { lastInputPointer = false; }, true);
document.addEventListener('change', e => { if (lastInputPointer && e.target.matches('select, input[type=range]')) e.target.blur(); });

// ---------- benchmark ----------
const trialsEl = $('trials');
trialsEl.addEventListener('input', () => { $('o-trials').textContent = trialsEl.value; });

$('runBench').addEventListener('click', async () => {
  const src = $('bsrc').value;
  let traj;
  if (src === 'mine') {
    // runBench cuts its windows from ONE contiguous segment (preRoll + 10 s + Tmax, see benchmark.js),
    // so what counts is the longest flight without a crash, respawn or reset, not the total.
    const need = CFG.bench.preRoll + 10 + CFG.bench.Tmax + 1;
    if (rec.longestSeconds - rec.dt < need) {
      $('bnote').textContent = `Needs ${need} s of continuous flight (no crash, respawn or reset). Longest so far: ${rec.longestSeconds.toFixed(0)} s.`;
      return;
    }
    traj = rec.traj();                                     // no .mode: a flat h is used below
  } else traj = genQuadTraj(99, 20, modeKey());
  const btn = $('runBench');
  btn.disabled = true;
  $('bnote').textContent = 'Running…';
  try {
    const res = await runBench({
      traj, opts: { ...opts }, h: src === 'mine' ? hFor(hm, modeKey()) : hm, prm: { ...opts }, trials: +trialsEl.value,
      onProgress: p => { $('prog').style.width = (p * 100).toFixed(0) + '%'; }
    });
    renderBench(res, src);
  } catch (err) { $('bnote').textContent = err.message; }
  btn.disabled = false;
});

function renderBench(res, src) {
  const names = { jumpA: 'Jump A', jumpB: 'Jump B', drift: 'Drift' };
  // "Best" = smallest median delay among detectors that catch at least 90%. Ties are shown as ties.
  const best = {};
  for (const ty of BENCH_TYPES) {
    const ok = res.rows.filter(r => r[ty].pd >= 0.9 && r[ty].med !== null);
    const m = Math.min(...ok.map(r => r[ty].med));
    best[ty] = ok.filter(r => Math.abs(r[ty].med - m) < 1e-9);
  }
  $('bfig').innerHTML = BENCH_TYPES.map(ty => {
    const w = best[ty], r = w[0];
    const head = !r ? 'None' : w.length === 1 ? `${r.id} ${r.name}` : `${w.length}-way tie`;
    const sub = !r ? `No detector caught 90% within ${CFG.bench.Tmax} s`
      : `${w.length > 1 ? w.map(x => x.id).join(', ') + ' · ' : ''}${r[ty].med.toFixed(1)} s median · ${(() => { const lo = Math.min(...w.map(x => x[ty].pd)), hi = Math.max(...w.map(x => x[ty].pd)); return (lo < hi ? 'at least ' : '') + Math.round(lo * 100) + '% caught'; })()}`;
    return `<div class="fig"><div class="k">Fastest reliable on ${names[ty]}</div><div class="v">${head}</div><div class="k">${sub}</div></div>`;
  }).join('');
  const cell = (r, ty) => `<td class="${best[ty].some(x => x.id === r.id) ? 'best' : ''}">${Math.round(r[ty].pd * 100)}% · ${r[ty].med === null ? '–' : r[ty].med.toFixed(1) + ' s'}</td>`;
  $('bres').innerHTML = `<table><thead><tr><th>Detector</th><th>Jump A</th><th>Jump B</th><th>Drift</th><th>Alarmed on GPS glitch</th><th>False alarms per 10 min</th></tr></thead><tbody>` +
    res.rows.map(r => `<tr><td><b>${r.id}</b>${r.name}</td>${cell(r, 'jumpA')}${cell(r, 'jumpB')}${cell(r, 'drift')}<td>${Math.round(r.glitch * 100)}%</td><td title="95% interval ${r.faCI[0].toFixed(2)} to ${r.faCI[1].toFixed(2)}">${r.fa.toFixed(2)} <small>(${r.faCI[0].toFixed(2)}–${r.faCI[1].toFixed(2)})</small></td></tr>`).join('') +
    `</tbody></table>`;
  $('bnote').textContent = `${res.trials} trials per attack on ${src === 'mine' ? 'your recorded flying' : 'a 20 min autopilot flight'}, ${Math.round(res.honestMin)} min of honest flying measured. Cells show the share caught within ${CFG.bench.Tmax} s and the median delay (delays come in whole packets, so ties are common on big jumps). Packet rate ${opts.rate} Hz, bearing noise ${opts.bearingSigDeg}°, ${opts.smart ? 'smart' : 'naive'} attacker.`;
}

// ---------- start ----------
addEventListener('sdb:layout', () => { consoleDirty = true; });
$('quality').value = quality;
$('quality').addEventListener('change', e => setQuality(e.target.value));
document.querySelector('.cv.fpv').classList.toggle('q-low', quality === 'low');
const insp = new Inspector($('inspect'));
buildBoard();
document.body.dataset.quality = quality;
set3d(true);                               // 3-D console by default; a WebGL failure leaves 2-D
pickAttack(opts.attack);
calibrate('auto');
setMode('beginner');
log('Calibrated. W climbs, arrows move, M switches to FPV mode.');
// Test hook for tests/mainflow.html: live state plus the actions that page drives (advance replaces the
// frame loop there, seed makes a run repeatable). The app itself never uses it.
window.__sdb = {
  S, rec, opts, insp, advance, feed3d, set3d, get c3() { return c3; }, respawn, toggleSpoof, pickAttack, resetTrack, calibrate, detOpts, setMode, syncState, updateBoard,
  get h() { return h; }, get hm() { return hm; }, get honestCol() { return honestCol; }, seed: s => { rng = makeRng(s); }
};
requestAnimationFrame(loop);
