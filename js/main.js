// Wires everything together: game loop, packets, live scoring, controls, calibration, benchmark.
import { CFG, DETECTORS, DEFAULTS } from './config.js';
import { makeRng } from './rng.js';
import { Quad } from './quad.js';
import { Sticks } from './sticks.js';
import { View3D } from './view3d.js';
import { ATTACKS, makeAttack } from './attacks.js';
import { makeFrame } from './broadcast.js';
import { DetectorBank } from './detectors.js';
import { genAutoTraj, Recorder } from './traj.js';
import { collectHonest, thresholdsFrom } from './calibrate.js';
import { runBench, BENCH_TYPES } from './benchmark.js';
import { View, drawPilot, drawConsole } from './render.js';
import { initLayout } from './layout.js';

const $ = id => document.getElementById(id);
const opts = { ...DEFAULTS };
const rng = makeRng((Date.now() % 1e9) | 0);
const rec = new Recorder();
let autoTraj = null, honestCol = null, calSrc = 'autopilot flights', h = null;

const S = {
  drone: new Quad(), mode: 'beginner', cam: 'chase', crashT: null, flightT: 0, hudAcc: 0, t: 0, nextPkt: 0, seq: 0, bank: null,
  atk: null, tOn: 0, first: {}, prevAl: {}, fa: {}, honestT: 0, lastRace: null,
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

function calibrate(src) {
  if (src === 'mine') {
    const tr = rec.traj();
    honestCol = collectHonest(tr, opts, 11, Math.min(200, Math.ceil(7200 / Math.max(30, tr.T))));
    calSrc = 'your recorded flying';
  } else {
    autoTraj = autoTraj || genAutoTraj(7, 30);
    honestCol = collectHonest(autoTraj, opts, 11, 4);
    calSrc = 'autopilot flights';
  }
  applyThresholds();
}

function applyThresholds() {
  h = thresholdsFrom(honestCol, opts);
  resetTrack(true);
  $('calinfo').textContent = `Calibrated on ${calSrc} · ${Math.round(honestCol.minutes)} min honest · target ${fmtFA()}`;
  $('calinfo').title = `Thresholds calibrated on ${calSrc} (${Math.round(honestCol.minutes)} min of honest flying, replayed with fresh noise) so each detector gives about ${fmtFA()} when nothing is wrong.`;
}

// ---------- track / spoof control ----------
function resetTrack(clearCounts) {
  S.bank = new DetectorBank(h, opts);
  S.prevAl = {}; S.first = {}; S.reports = []; S.est = []; S.lastFrame = null; S.stats = null;
  if (clearCounts) { S.fa = {}; S.honestT = 0; }
  if (S.atk) { S.atk = null; syncSpoofBtn(); }
  updateBoard();
}

function toggleSpoof() {
  if (S.atk) {
    const ty = S.atk.type;
    S.atk = null;
    if (ATTACKS[ty].spoof) {
      S.lastRace = {};
      const hits = [], miss = [];
      for (const d of DETECTORS) {
        const f = S.first[d.id];
        S.lastRace[d.id] = f === undefined ? 'missed' : f.toFixed(1) + ' s';
        if (f === undefined) miss.push(d.id); else hits.push([d.id, f]);
      }
      hits.sort((a, b) => a[1] - b[1]);
      log(`Race result: ${hits.map(([id, f]) => `${id} ${f.toFixed(1)} s`).join(', ') || 'nobody caught it'}${miss.length ? ` · missed: ${miss.join(', ')}` : ''}`, 'on');
      resetTrack(false);
      log('Spoof stopped. Track restarted as a new contact.');
    } else log('GPS glitch cancelled');
  } else {
    S.atk = makeAttack(opts.attack, opts, rng, S.drone.state());
    S.tOn = S.t; S.first = {}; S.lastRace = null;
    log(`${ATTACKS[opts.attack].name} started`, 'on');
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
  const dtP = 1 / opts.rate;
  S.seq++;
  const tr = S.drone.state();
  let a = null;
  if (S.atk) {
    S.atk.update(dtP, tr);
    a = S.atk;
    if (S.atk.done) { S.atk = null; log('GPS glitch over'); syncSpoofBtn(); }
  }
  if (rng() < CFG.dropProb) return;                      // packet missed by the receivers
  const f = makeFrame(rng, S.t, S.seq, tr, a, opts);
  S.lastFrame = f;
  S.reports.push(f.pos); if (S.reports.length > 80) S.reports.shift();

  // ---- truth firewall: the detector bank only ever receives the frame ----
  const s = S.bank.process(f);
  if (S.bank.kf.ready) { S.est.push(S.bank.kf.pos()); if (S.est.length > 80) S.est.shift(); }
  if (!s) { updateBoard(); return; }
  S.stats = s;

  const spoofOn = !!(S.atk && ATTACKS[S.atk.type].spoof);
  if (!spoofOn) S.honestT += dtP;
  for (const d of DETECTORS) {
    const al = s[d.id] > h[d.id];
    if (spoofOn && al && S.first[d.id] === undefined) {
      S.first[d.id] = S.t - S.tOn;
      log(`${d.id} ${d.name} flagged the spoof after ${S.first[d.id].toFixed(1)} s`, 'hit');
    } else if (!spoofOn && al && !S.prevAl[d.id]) {
      S.fa[d.id] = (S.fa[d.id] || 0) + 1;
      log(`${d.id} ${d.name}: false alarm${S.atk ? ' during GPS glitch' : ''}`, 'fa');
    }
    S.prevAl[d.id] = al;
  }
  updateBoard();
}

// ---------- scoreboard ----------
function buildBoard() {
  $('board').tBodies[0].innerHTML = DETECTORS.map(d => `<tr>
    <td title="${d.note}"><b>${d.id}</b>${d.name}</td>
    <td><span class="chip" id="s-${d.id}">Clear</span></td>
    <td><div class="bar"><i id="b-${d.id}"></i><span></span></div></td>
    <td class="num" id="d-${d.id}">–</td>
    <td class="num" id="f-${d.id}">0</td></tr>`).join('');
}

function updateBoard() {
  if (!h) return;
  const spoofOn = !!(S.atk && ATTACKS[S.atk.type].spoof);
  for (const d of DETECTORS) {
    const r = S.stats ? S.stats[d.id] / h[d.id] : 0;
    const bar = $('b-' + d.id);
    bar.style.width = Math.min(100, r / 1.5 * 100).toFixed(1) + '%';
    bar.classList.toggle('hot', r >= 1);
    const chip = $('s-' + d.id);
    chip.textContent = r >= 1 ? 'Alarm' : r >= 0.6 ? 'Rising' : 'Clear';
    chip.className = 'chip' + (r >= 1 ? ' alarm' : r >= 0.6 ? ' warn' : '');
    const f = S.first[d.id];
    $('d-' + d.id).textContent = f !== undefined ? f.toFixed(1) + ' s' : spoofOn ? '…' : S.lastRace ? S.lastRace[d.id] : '–';
    $('f-' + d.id).textContent = S.fa[d.id] || 0;
  }
  $('boardnote').textContent = `Honest flight this track: ${(S.honestT / 60).toFixed(1)} min. Every threshold targets ${fmtFA()}. The white tick on each bar is the alarm line.`;
}

function updateChips() {
  const p = $('pstat');
  if (S.atk) {
    const sp = ATTACKS[S.atk.type].spoof;
    p.textContent = `${sp ? 'Spoofing' : 'Honest glitch'}: ${ATTACKS[S.atk.type].name} · ${(S.t - S.tOn).toFixed(1)} s`;
    p.className = 'chip on';
  } else { p.textContent = 'Broadcast honest'; p.className = 'chip'; }
  const c = $('cstat');
  if (!S.stats) { c.textContent = S.lastFrame ? 'Acquiring track' : 'Waiting for packets'; c.className = 'chip'; return; }
  const n = DETECTORS.filter(d => S.stats[d.id] > h[d.id]).length;
  if (S.stats.D7 > h.D7) { c.textContent = `Spoof suspected · ${n} of 7 alarming`; c.className = 'chip alarm'; }
  else if (n) { c.textContent = `${n} of 7 alarming`; c.className = 'chip warn'; }
  else { c.textContent = 'Track consistent'; c.className = 'chip'; }
}

// ---------- game loop ----------
// Flight modes: 'beginner' (DJI-style, self-levelling, altitude hold) and 'acro' (FPV rate mode).
// Each mode has a default camera; C switches camera, M switches mode, Enter respawns.
const SPAWN = [CFG.world.w / 2, CFG.world.h / 2, 0];
const MODE_CAM = { beginner: 'chase', acro: 'fpv' };

function setMode(m) {
  S.mode = m;
  sticks.setMode(m);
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
function respawn() {
  S.drone.reset(...SPAWN);
  sticks.reset();
  S.crashT = null; S.flightT = 0; S.trail = [];
}

const sticks = new Sticks({
  leftPad: $('padL'), rightPad: $('padR'),
  onKey: e => {
    if (e.code === 'Space' && e.target.tagName !== 'BUTTON') { toggleSpoof(); return true; }
    const n = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(e.code);
    if (n >= 0) { pickAttack(['jumpA', 'jumpB', 'drift', 'glitch'][n]); return true; }
    if (e.code === 'KeyR') { resetTrack(true); log('Track reset'); return true; }
    if (e.code === 'KeyM') { setMode(S.mode === 'acro' ? 'beginner' : 'acro'); return true; }
    if (e.code === 'KeyC') { setCam(S.cam === 'fpv' ? 'chase' : 'fpv'); return true; }
    if (e.code === 'Enter' && e.target.tagName !== 'BUTTON') { respawn(); return true; }
    return false;
  }
});
// 3D pilot view; if WebGL is unavailable, fall back to the 2-D top-down pilot view.
let pv = null, pv2d = null;
try { pv = new View3D($('pilot')); } catch (err) { pv2d = new View($('pilot')); }
const cv = new View($('console'));
let last = performance.now(), acc = 0;

// HUD (pilot-side display, ~10 Hz)
function updateHud(st) {
  const hdg = ((90 - st.yaw * 180 / Math.PI) % 360 + 360) % 360;      // compass: 0 = north, clockwise
  $('hudHdg').textContent = String(Math.round(hdg) % 360).padStart(3, '0');
  const t = Math.floor(S.flightT);
  $('hudTime').textContent = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
  $('hudAlt').textContent = st.p[2].toFixed(1);
  $('hudSpd').textContent = Math.round(st.speed * 3.6);
  $('hudThr').textContent = Math.round(st.throttle * 100);
  $('hudThrBar').style.width = (st.throttle * 100).toFixed(0) + '%';
  const state = st.crashed ? 'crashed' : (!st.onGround || st.throttle > 0.05) ? 'armed' : '';
  const se = $('hudState');
  se.textContent = state === 'crashed' ? 'CRASHED' : state === 'armed' ? 'ARMED' : 'DISARMED';
  se.className = 'hud-state' + (state ? ' ' + state : '');
  const msg = $('hudMsg');
  msg.textContent = st.crashed ? 'CRASHED · respawning (Enter)' : '';
  msg.className = 'hud-msg' + (st.crashed ? ' alarm' : '');
}

function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now; acc += dt;
  const cmd = sticks.read(dt);
  sticks.show();
  S.src = cmd.src;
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
  const speed = Math.hypot(st.v[0], st.v[1]);
  if (!st.onGround && !st.crashed) S.flightT += dt;
  if (speed > 0.3 && !st.crashed) rec.push(st, dt);      // recorder keeps horizontal motion only
  if (st.crashed) {                                        // auto-respawn 2 s after a crash
    if (S.crashT === null) { S.crashT = now; log('Crashed. Respawning.', 'fa'); }
    else if (now - S.crashT > 2000) respawn();
  }
  S.trailAcc += dt;
  if (S.trailAcc > 0.05) { S.trailAcc = 0; S.trail.push(st.p); if (S.trail.length > 300) S.trail.shift(); }

  // Tag = where the broadcast says the drone is (horizontal); drawn at the drone's height.
  const tag = S.lastFrame ? [S.lastFrame.pos[0], S.lastFrame.pos[1], st.p[2]] : null;
  if (pv) pv.render({ R: st.R, p: st.p, v: st.v, camera: S.cam, tag, receivers: CFG.receivers, mode: S.mode });
  else drawPilot(pv2d, { p: st.p, yaw: st.yaw, trail: S.trail, tag: S.lastFrame && S.lastFrame.pos, speed, src: S.src });
  S.hudAcc += dt;
  if (S.hudAcc > 0.1) { S.hudAcc = 0; updateHud(st); }
  drawConsole(cv, {
    frame: S.lastFrame, reports: S.reports, est: S.est,
    kf: S.bank.kf.ready ? { pos: S.bank.kf.pos(), sig: S.bank.kf.sigPos() } : null,
    truth: $('reveal').checked ? st.p : null,
    alarm: S.stats && S.stats.D7 > h.D7
  });
  updateChips();
  $('calMine').disabled = rec.seconds < 60;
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
$('axes').addEventListener('change', e => { sticks.gamepadAxes = e.target.value.split(',').map(Number); });
document.querySelectorAll('.fm').forEach(b => b.addEventListener('click', () => setMode(b.dataset.m)));
document.querySelectorAll('.cm').forEach(b => b.addEventListener('click', () => setCam(b.dataset.c)));
$('smart').checked = opts.smart;
$('smart').addEventListener('change', e => { opts.smart = e.target.checked; });

document.querySelectorAll('.atk').forEach(b => b.addEventListener('click', () => pickAttack(b.dataset.a)));
$('spoof').addEventListener('click', toggleSpoof);
$('reset').addEventListener('click', () => { resetTrack(true); log('Track reset'); });
$('calMine').addEventListener('click', () => { calibrate('mine'); log('Recalibrated on your recorded flying'); });
// Mouse clicks shouldn't leave focus on a button, or Space would press it instead of toggling the spoof.
// Delegated, so buttons that layout.js adds to panel headers are covered too.
document.addEventListener('click', e => { const b = e.target.closest('button'); if (b && e.detail > 0) b.blur(); });
// Likewise a slider or dropdown that keeps focus would swallow WASD / Space, so release it after a change.
document.addEventListener('change', e => { if (e.target.matches('select, input[type=range]')) e.target.blur(); });

// ---------- benchmark ----------
const trialsEl = $('trials');
trialsEl.addEventListener('input', () => { $('o-trials').textContent = trialsEl.value; });

$('runBench').addEventListener('click', async () => {
  const src = $('bsrc').value;
  let traj;
  if (src === 'mine') {
    if (rec.seconds < 70) { $('bnote').textContent = `Fly at least 70 s first. Recorded so far: ${rec.seconds.toFixed(0)} s.`; return; }
    traj = rec.traj();
  } else traj = genAutoTraj(99, 20);
  const btn = $('runBench');
  btn.disabled = true;
  $('bnote').textContent = 'Running…';
  try {
    const res = await runBench({
      traj, opts: { ...opts }, h, prm: { ...opts }, trials: +trialsEl.value,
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
    res.rows.map(r => `<tr><td><b>${r.id}</b>${r.name}</td>${cell(r, 'jumpA')}${cell(r, 'jumpB')}${cell(r, 'drift')}<td>${Math.round(r.glitch * 100)}%</td><td>${r.fa.toFixed(2)}</td></tr>`).join('') +
    `</tbody></table>`;
  $('bnote').textContent = `${res.trials} trials per attack on ${src === 'mine' ? 'your recorded flying' : 'a 20 min autopilot flight'}, ${Math.round(res.honestMin)} min of honest flying measured. Cells show the share caught within ${CFG.bench.Tmax} s and the median delay (delays come in whole packets, so ties are common on big jumps). Packet rate ${opts.rate} Hz, bearing noise ${opts.bearingSigDeg}°, ${opts.smart ? 'smart' : 'naive'} attacker.`;
}

// ---------- start ----------
initLayout($);
buildBoard();
pickAttack(opts.attack);
calibrate('auto');
setMode('beginner');
log('Calibrated. W climbs, arrows move, M switches to FPV mode.');
requestAnimationFrame(loop);
