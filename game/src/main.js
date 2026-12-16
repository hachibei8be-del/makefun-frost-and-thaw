// FROST & THAW — an original spot-the-difference game.
// The right-hand window is frozen over. Every difference you find thaws a
// patch of frost — and the thaw reveals a new difference hiding underneath.
// Static, offline, no assets: everything is drawn on canvas, sounds are
// synthesized with WebAudio, fonts are system fonts only.

const W = 1280, H = 720;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

function fit() {
  const s = Math.min(innerWidth / W, innerHeight / H);
  canvas.style.width = (W * s) + 'px';
  canvas.style.height = (H * s) + 'px';
}
addEventListener('resize', fit); fit();

// ---------- seeded random ----------
function mulberry(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const fmtTime = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');

// ---------- chapters & scenes ----------
const CHAPTERS = [
  { name: 'Snowy Village', sky: ['#7fb2d9', '#cfe6f5', '#eef6fb'], hill: '#dceef8', ground: '#f4f9fc',
    types: ['house', 'pine', 'lantern', 'snowman', 'sled', 'gift', 'owl', 'signpost'],
    scenes: ['First Snow Lane', 'Chimney Smoke Row', 'The Village Green'] },
  { name: 'Frozen Lake', sky: ['#5f93c4', '#a8cde8', '#e8f3fa'], hill: '#cfe4f2', ground: '#dceef7',
    types: ['pine', 'skater', 'snowman', 'lantern', 'sled', 'gift', 'reindeer', 'signpost'],
    scenes: ['Morning Ice', 'Skaters’ Waltz', 'The Far Shore'] },
  { name: 'Winter Market', sky: ['#3d4a7a', '#7a6a9e', '#d9b8a6'], hill: '#8d86b3', ground: '#e9e4f2',
    types: ['stall', 'lantern', 'gift', 'pine', 'snowman', 'signpost', 'owl', 'sled'],
    scenes: ['Lantern Stalls', 'Spice & Ribbon Row', 'Market at Dusk'] },
  { name: 'Aurora Night', sky: ['#0a1a33', '#14304f', '#1d4a5e'], hill: '#274b63', ground: '#dfeaf2',
    types: ['pine', 'reindeer', 'lantern', 'snowman', 'house', 'owl', 'gift', 'sled'],
    scenes: ['Green Ribbons', 'The Quiet Herd', 'Midnight Thaw'] },
];
const DIFFS = [
  { name: 'Gentle', start: -1, reserve: -1, hints: 5, penalty: 5 },
  { name: 'Classic', start: 0, reserve: 0, hints: 3, penalty: 10 },
  { name: 'Blizzard', start: 2, reserve: 2, hints: 2, penalty: 15 },
];
const ACCENTS = ['#d64545', '#e8912d', '#2e9e6b', '#3a6fd8', '#8e4ec6', '#d94f8e', '#0f9aa7', '#c9a227'];

// pane geometry (logical px)
const PANE = { w: 576, h: 452, y: 150, lx: 36, rx: 668 };
const INNER = { w: PANE.w - 28, h: PANE.h - 28 }; // scene area inside frame

// ---------- persistent bests ----------
let store = {};
try { store = JSON.parse(localStorage.getItem('frost-thaw-v1') || '{}'); } catch (e) { store = {}; }
function saveStore() { try { localStorage.setItem('frost-thaw-v1', JSON.stringify(store)); } catch (e) {} }

// ---------- audio ----------
let audio = null, muted = false;
function beep(freq, dur, type, gain, slideTo) {
  if (muted) return;
  try {
    if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
    const t = audio.currentTime, o = audio.createOscillator(), g = audio.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(gain || 0.08, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(audio.destination); o.start(t); o.stop(t + dur);
  } catch (e) {}
}
const sndFind = () => { beep(880, 0.18, 'sine', 0.09); setTimeout(() => beep(1318, 0.22, 'sine', 0.07), 70); };
const sndReveal = () => beep(523, 0.4, 'triangle', 0.09, 1046);
const sndWrong = () => beep(160, 0.25, 'sawtooth', 0.05, 110);
const sndClear = () => [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => beep(f, 0.35, 'triangle', 0.09), i * 130));

// ---------- scene generation ----------
function buildScene(sceneIdx, difficulty, seedOverride, endlessLevel) {
  const chapter = Math.floor(sceneIdx / 3) % 4;
  const ch = CHAPTERS[chapter];
  const seed = seedOverride != null ? seedOverride : (1000 + sceneIdx * 7919 + difficulty * 131 + (endlessLevel || 0) * 104729);
  const rnd = mulberry(seed);
  const level = endlessLevel ? endlessLevel : sceneIdx; // 0..11 campaign
  const elemCount = clamp(18 + level, 18, 28);
  // slot grid inside scene area, shuffled
  const cols = 7, rows = 4, slots = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++)
    slots.push({ x: (c + 0.5) / cols, y: 0.40 + (r + 0.5) / rows * 0.58 });
  for (let i = slots.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1));[slots[i], slots[j]] = [slots[j], slots[i]]; }
  const elements = [];
  for (let i = 0; i < elemCount; i++) {
    const slot = slots[i];
    const type = ch.types[Math.floor(rnd() * ch.types.length)];
    const depth = slot.y; // lower = bigger
    elements.push({
      type,
      x: slot.x + (rnd() - 0.5) * 0.05,
      y: slot.y + (rnd() - 0.5) * 0.03,
      s: (0.5 + depth * 0.62) * (0.85 + rnd() * 0.3),
      color: ACCENTS[Math.floor(rnd() * ACCENTS.length)],
      flip: rnd() < 0.5 ? -1 : 1,
      seed: Math.floor(rnd() * 1e9),
    });
  }
  elements.sort((a, b) => a.y - b.y);
  const d = DIFFS[difficulty];
  const startCount = clamp(5 + Math.floor(level / 2) + d.start, 4, 11);
  const reserveCount = clamp(2 + Math.floor(level / 3) + d.reserve, 1, 6);
  const total = startCount + reserveCount;
  // choose distinct target elements (prefer larger / clearer ones)
  const order = elements.map((e, i) => i).sort((a, b) => elements[b].s - elements[a].s);
  const picked = [];
  for (const i of order) { if (picked.length >= total) break; if (rnd() < 0.85 || picked.length < total - 3) picked.push(i); }
  while (picked.length < total) { const i = Math.floor(rnd() * elements.length); if (!picked.includes(i)) picked.push(i); }
  const kinds = ['recolor', 'remove', 'move', 'resize', 'flip', 'add'];
  const diffs = picked.map((elemIdx, i) => {
    const e = elements[elemIdx];
    let kind = kinds[Math.floor(rnd() * kinds.length)];
    if (kind === 'flip' && ['pine', 'lantern', 'snowman', 'gift', 'star'].includes(e.type)) kind = 'recolor';
    let alt = ACCENTS[Math.floor(rnd() * ACCENTS.length)];
    if (alt === e.color) alt = ACCENTS[(ACCENTS.indexOf(alt) + 3) % ACCENTS.length];
    return {
      elemIdx, kind, alt,
      x: e.x, y: e.y - 0.02, r: 0.055 + e.s * 0.028,
      active: i < startCount, found: false, foundAt: 0, revealedAt: 0,
      dx: (rnd() < 0.5 ? -1 : 1) * (0.035 + rnd() * 0.03),
      dy: (rnd() - 0.5) * 0.03,
      subtle: level >= 8 ? 0.7 : 1,
    };
  });
  // stars / snow specks for background
  const specks = Array.from({ length: 90 }, () => ({ x: rnd(), y: rnd() * 0.55, r: 0.6 + rnd() * 1.8, a: 0.25 + rnd() * 0.7 }));
  return {
    sceneIdx, chapter, ch, seed, elements, diffs, specks,
    par: 45 + total * 11 + level * 4,
    name: endlessLevel ? ('Endless · Level ' + endlessLevel) : ch.scenes[sceneIdx % 3],
    chapterName: endlessLevel ? ch.name : ('Chapter ' + (chapter + 1) + ' · ' + ch.name),
  };
}

// right-pane version of an element given its difference (if active)
function mutatedElement(scene, idx) {
  const e = scene.elements[idx];
  const d = scene.diffs.find(dd => dd.elemIdx === idx && dd.active);
  if (!d) return e;
  const m = Object.assign({}, e);
  if (d.kind === 'remove') return null;
  if (d.kind === 'recolor') m.color = d.alt;
  if (d.kind === 'move') { m.x += d.dx * d.subtle; m.y += d.dy; }
  if (d.kind === 'resize') m.s = e.s * (d.subtle < 1 ? 1.38 : 1.55);
  if (d.kind === 'flip') m.flip = -e.flip;
  if (d.kind === 'add') { /* original stays; extra drawn separately */ }
  return m;
}
function diffCenter(scene, d) {
  const e = scene.elements[d.elemIdx];
  if (d.kind === 'move') return { x: e.x + d.dx * d.subtle / 2, y: e.y + d.dy / 2 };
  if (d.kind === 'add') return { x: clamp(e.x + 0.085, 0.05, 0.95), y: e.y };
  return { x: d.x, y: d.y };
}

// ---------- element drawing (x,y = base centre, s = scale, u = unit) ----------
function drawElement(c, e, px, py, u) {
  const s = e.s * u;
  c.save(); c.translate(px, py); c.scale(e.flip, 1);
  const col = e.color;
  const shadow = () => { c.fillStyle = 'rgba(90,120,150,0.25)'; c.beginPath(); c.ellipse(0, 2, s * 0.42, s * 0.09, 0, 0, 7); c.fill(); };
  if (e.type === 'pine') {
    shadow();
    c.fillStyle = '#6b4a2f'; c.fillRect(-s * 0.06, -s * 0.28, s * 0.12, s * 0.3);
    const greens = ['#1e5c46', '#26704f', '#2f8560'];
    for (let i = 0; i < 3; i++) {
      const wdt = s * (0.95 - i * 0.24), top = -s * (1.55 - i * 0.42), bot = -s * (0.72 - i * 0.42);
      c.fillStyle = greens[i];
      c.beginPath(); c.moveTo(-wdt / 2, bot); c.lineTo(0, top); c.lineTo(wdt / 2, bot);
      c.quadraticCurveTo(0, bot - s * 0.16, -wdt / 2, bot); c.fill();
      c.fillStyle = 'rgba(255,255,255,0.85)';
      c.beginPath(); c.moveTo(-wdt * 0.22, top + (bot - top) * 0.42); c.lineTo(0, top); c.lineTo(wdt * 0.22, top + (bot - top) * 0.42);
      c.quadraticCurveTo(0, top + (bot - top) * 0.3, -wdt * 0.22, top + (bot - top) * 0.42); c.fill();
    }
    c.fillStyle = col;
    [[-0.2, -0.85], [0.18, -1.05], [0, -0.62], [-0.12, -1.28]].forEach(p => { c.beginPath(); c.arc(p[0] * s, p[1] * s, s * 0.055, 0, 7); c.fill(); });
  } else if (e.type === 'house') {
    shadow();
    c.fillStyle = '#f3e6d3'; c.fillRect(-s * 0.52, -s * 0.78, s * 1.04, s * 0.78);
    c.fillStyle = 'rgba(0,0,0,0.08)'; c.fillRect(s * 0.3, -s * 0.78, s * 0.22, s * 0.78);
    c.fillStyle = col;
    c.beginPath(); c.moveTo(-s * 0.66, -s * 0.74); c.lineTo(0, -s * 1.34); c.lineTo(s * 0.66, -s * 0.74); c.closePath(); c.fill();
    c.fillStyle = '#ffffff';
    c.beginPath(); c.moveTo(-s * 0.66, -s * 0.74); c.lineTo(0, -s * 1.34); c.lineTo(s * 0.66, -s * 0.74);
    c.lineTo(s * 0.5, -s * 0.74); c.lineTo(0, -s * 1.2); c.lineTo(-s * 0.5, -s * 0.74); c.closePath(); c.fill();
    c.fillStyle = '#8a8f96'; c.fillRect(s * 0.28, -s * 1.3, s * 0.16, s * 0.34);
    c.fillStyle = 'rgba(255,255,255,0.75)';
    [0, 1, 2].forEach(i => { c.beginPath(); c.arc(s * (0.36 + i * 0.07), -s * (1.42 + i * 0.17), s * (0.09 + i * 0.035), 0, 7); c.fill(); });
    c.fillStyle = '#ffd873'; c.fillRect(-s * 0.4, -s * 0.62, s * 0.24, s * 0.26); c.fillRect(s * 0.18, -s * 0.62, s * 0.24, s * 0.26);
    c.strokeStyle = '#7a5c3e'; c.lineWidth = s * 0.035;
    c.strokeRect(-s * 0.4, -s * 0.62, s * 0.24, s * 0.26); c.strokeRect(s * 0.18, -s * 0.62, s * 0.24, s * 0.26);
    c.fillStyle = '#7a4a2b'; c.fillRect(-s * 0.11, -s * 0.44, s * 0.22, s * 0.44);
    c.fillStyle = '#ffd873'; c.beginPath(); c.arc(s * 0.05, -s * 0.22, s * 0.03, 0, 7); c.fill();
  } else if (e.type === 'lantern') {
    shadow();
    c.strokeStyle = '#4a3626'; // replaced below
    c.strokeStyle = '#4a3626'; c.lineWidth = s * 0.07;
    c.beginPath(); c.moveTo(0, 0); c.lineTo(0, -s * 1.25); c.stroke();
    c.beginPath(); c.moveTo(0, -s * 1.25); c.quadraticCurveTo(s * 0.3, -s * 1.32, s * 0.34, -s * 1.12); c.stroke();
    const glow = c.createRadialGradient(s * 0.34, -s * 0.95, 2, s * 0.34, -s * 0.95, s * 0.55);
    glow.addColorStop(0, 'rgba(255,205,110,0.75)'); glow.addColorStop(1, 'rgba(255,205,110,0)');
    c.fillStyle = glow; c.beginPath(); c.arc(s * 0.34, -s * 0.95, s * 0.55, 0, 7); c.fill();
    c.fillStyle = col; c.fillRect(s * 0.2, -s * 1.14, s * 0.28, s * 0.08);
    c.fillStyle = '#ffe3a1'; c.fillRect(s * 0.23, -s * 1.06, s * 0.22, s * 0.3);
    c.strokeStyle = '#4a3626'; c.lineWidth = s * 0.03; c.strokeRect(s * 0.23, -s * 1.06, s * 0.22, s * 0.3);
    c.fillStyle = '#fff'; c.beginPath(); c.ellipse(0, -s * 1.27, s * 0.14, s * 0.05, 0, 0, 7); c.fill();
  } else if (e.type === 'snowman') {
    shadow();
    c.fillStyle = '#ffffff';
    c.beginPath(); c.arc(0, -s * 0.3, s * 0.34, 0, 7); c.fill();
    c.beginPath(); c.arc(0, -s * 0.82, s * 0.24, 0, 7); c.fill();
    c.fillStyle = 'rgba(160,190,215,0.35)';
    c.beginPath(); c.arc(s * 0.1, -s * 0.24, s * 0.26, 0, 7); c.fill();
    c.fillStyle = '#fff'; c.beginPath(); c.arc(0, -s * 0.82, s * 0.24, 0, 7); c.fill();
    c.fillStyle = '#22303c';
    c.beginPath(); c.arc(-s * 0.08, -s * 0.88, s * 0.028, 0, 7); c.arc(s * 0.08, -s * 0.88, s * 0.028, 0, 7); c.fill();
    c.fillStyle = '#e8762d';
    c.beginPath(); c.moveTo(0, -s * 0.82); c.lineTo(s * 0.3, -s * 0.78); c.lineTo(0, -s * 0.74); c.closePath(); c.fill();
    c.fillStyle = col; c.fillRect(-s * 0.19, -s * 0.62, s * 0.38, s * 0.1);
    c.fillRect(s * 0.07, -s * 0.54, s * 0.11, s * 0.3);
    c.fillStyle = '#22303c';
    [-0.38, -0.24].forEach(y => { c.beginPath(); c.arc(0, y * s, s * 0.032, 0, 7); c.fill(); });
    c.strokeStyle = '#6b4a2f'; c.lineWidth = s * 0.045; c.lineCap = 'round';
    c.beginPath(); c.moveTo(-s * 0.24, -s * 0.55); c.lineTo(-s * 0.58, -s * 0.85); c.stroke();
    c.beginPath(); c.moveTo(s * 0.24, -s * 0.55); c.lineTo(s * 0.56, -s * 0.78); c.stroke();
    c.fillStyle = '#2b3a47'; c.fillRect(-s * 0.17, -s * 1.24, s * 0.34, s * 0.2); c.fillRect(-s * 0.27, -s * 1.06, s * 0.54, s * 0.06);
  } else if (e.type === 'skater') {
    c.strokeStyle = 'rgba(255,255,255,0.8)'; c.lineWidth = s * 0.035;
    c.beginPath(); c.ellipse(0, s * 0.03, s * 0.5, s * 0.09, 0, 0.2, 2.8); c.stroke();
    c.lineCap = 'round';
    c.strokeStyle = '#33475c'; c.lineWidth = s * 0.11;
    c.beginPath(); c.moveTo(0, -s * 0.55); c.lineTo(-s * 0.34, -s * 0.06); c.stroke();
    c.beginPath(); c.moveTo(0, -s * 0.55); c.lineTo(s * 0.42, -s * 0.3); c.stroke();
    c.strokeStyle = col; c.lineWidth = s * 0.2;
    c.beginPath(); c.moveTo(0, -s * 0.55); c.lineTo(s * 0.1, -s * 1.0); c.stroke();
    c.strokeStyle = col; c.lineWidth = s * 0.09;
    c.beginPath(); c.moveTo(s * 0.08, -s * 0.92); c.lineTo(-s * 0.42, -s * 0.72); c.stroke();
    c.beginPath(); c.moveTo(s * 0.08, -s * 0.92); c.lineTo(s * 0.5, -s * 1.12); c.stroke();
    c.fillStyle = '#f2c9a0'; c.beginPath(); c.arc(s * 0.14, -s * 1.18, s * 0.15, 0, 7); c.fill();
    c.fillStyle = col; c.beginPath(); c.arc(s * 0.14, -s * 1.24, s * 0.16, Math.PI, 0); c.fill();
    c.fillRect(s * 0.0, -s * 1.06, s * 0.3, s * 0.1);
    c.strokeStyle = '#cfd8e0'; c.lineWidth = s * 0.035;
    c.beginPath(); c.moveTo(-s * 0.48, 0); c.lineTo(-s * 0.2, 0); c.stroke();
  } else if (e.type === 'stall') {
    shadow();
    c.fillStyle = '#8a5f3c'; c.fillRect(-s * 0.58, -s * 0.55, s * 1.16, s * 0.55);
    c.fillStyle = '#a9764b'; c.fillRect(-s * 0.58, -s * 0.55, s * 1.16, s * 0.14);
    for (let i = 0; i < 5; i++) {
      c.fillStyle = i % 2 ? '#f6efe2' : col;
      c.beginPath();
      const x0 = -s * 0.68 + i * s * 0.272;
      c.moveTo(x0, -s * 0.92); c.lineTo(x0 + s * 0.14, -s * 1.22); c.lineTo(x0 + s * 0.28, -s * 0.92);
      c.quadraticCurveTo(x0 + s * 0.14, -s * 0.8, x0, -s * 0.92); c.fill();
    }
    c.fillStyle = '#fff'; c.beginPath(); c.ellipse(0, -s * 1.2, s * 0.5, s * 0.07, 0, 0, 7); c.fill();
    const goods = ['#e8a13a', '#d64545', '#2e9e6b', '#f2d06b'];
    for (let i = 0; i < 4; i++) {
      c.fillStyle = goods[i];
      c.beginPath(); c.arc(-s * 0.42 + i * s * 0.28, -s * 0.62, s * 0.1, 0, 7); c.fill();
      c.beginPath(); c.arc(-s * 0.42 + i * s * 0.28, -s * 0.76, s * 0.075, 0, 7); c.fill();
    }
    c.fillStyle = '#ffd873';
    [-0.5, -0.17, 0.17, 0.5].forEach(x => { c.beginPath(); c.arc(x * s, -s * 0.86, s * 0.04, 0, 7); c.fill(); });
  } else if (e.type === 'reindeer') {
    shadow();
    c.strokeStyle = '#7a5638'; c.lineWidth = s * 0.09; c.lineCap = 'round';
    [[-0.3, 0], [-0.18, 0.02], [0.28, 0], [0.4, 0.02]].forEach(p => {
      c.beginPath(); c.moveTo(p[0] * s, -s * 0.42); c.lineTo(p[0] * s + p[1] * s, 0); c.stroke();
    });
    c.fillStyle = '#96683f';
    c.beginPath(); c.ellipse(0, -s * 0.58, s * 0.52, s * 0.3, 0, 0, 7); c.fill();
    c.fillStyle = '#b07d4c';
    c.beginPath(); c.ellipse(-s * 0.05, -s * 0.5, s * 0.4, s * 0.2, 0, 0, 7); c.fill();
    c.strokeStyle = '#96683f'; c.lineWidth = s * 0.2;
    c.beginPath(); c.moveTo(s * 0.42, -s * 0.66); c.lineTo(s * 0.66, -s * 1.02); c.stroke();
    c.fillStyle = '#a87444';
    c.beginPath(); c.ellipse(s * 0.74, -s * 1.06, s * 0.2, s * 0.14, 0.4, 0, 7); c.fill();
    c.fillStyle = '#d64545'; c.beginPath(); c.arc(s * 0.9, -s * 1.0, s * 0.055, 0, 7); c.fill();
    c.fillStyle = '#22303c'; c.beginPath(); c.arc(s * 0.7, -s * 1.12, s * 0.03, 0, 7); c.fill();
    c.strokeStyle = '#6e4f30'; c.lineWidth = s * 0.045;
    [[0.62, -1], [0.72, -1]].forEach(p => {
      c.beginPath(); c.moveTo(p[0] * s, -s * 1.18);
      c.quadraticCurveTo((p[0] - 0.12) * s, -s * 1.5, (p[0] - 0.3) * s, -s * 1.56); c.stroke();
      c.beginPath(); c.moveTo((p[0] - 0.14) * s, -s * 1.42); c.lineTo((p[0] - 0.14) * s, -s * 1.62); c.stroke();
      c.beginPath(); c.moveTo((p[0] - 0.24) * s, -s * 1.52); c.lineTo((p[0] - 0.38) * s, -s * 1.64); c.stroke();
    });
    c.fillStyle = col; c.fillRect(s * 0.34, -s * 0.92, s * 0.3, s * 0.13);
    c.fillStyle = '#ffd873'; c.beginPath(); c.arc(s * 0.49, -s * 0.74, s * 0.055, 0, 7); c.fill();
    c.fillStyle = '#fff'; c.beginPath(); c.ellipse(-s * 0.05, -s * 0.86, s * 0.34, s * 0.06, 0, 0, 7); c.fill();
  } else if (e.type === 'gift') {
    shadow();
    c.fillStyle = col; c.fillRect(-s * 0.34, -s * 0.52, s * 0.68, s * 0.52);
    c.fillStyle = 'rgba(0,0,0,0.12)'; c.fillRect(s * 0.12, -s * 0.52, s * 0.22, s * 0.52);
    c.fillStyle = col; c.fillRect(-s * 0.4, -s * 0.66, s * 0.8, s * 0.16);
    c.fillStyle = '#f6e7c8'; c.fillRect(-s * 0.07, -s * 0.66, s * 0.14, s * 0.66);
    c.strokeStyle = '#f6e7c8'; c.lineWidth = s * 0.07;
    c.beginPath(); c.ellipse(-s * 0.16, -s * 0.76, s * 0.15, s * 0.09, -0.5, 0, 7); c.stroke();
    c.beginPath(); c.ellipse(s * 0.16, -s * 0.76, s * 0.15, s * 0.09, 0.5, 0, 7); c.stroke();
    c.fillStyle = '#fff'; c.beginPath(); c.ellipse(0, -s * 0.68, s * 0.36, s * 0.05, 0, 0, 7); c.fill();
  } else if (e.type === 'sled') {
    shadow();
    c.strokeStyle = '#8a5f3c'; c.lineWidth = s * 0.06; c.lineCap = 'round';
    c.beginPath(); c.moveTo(-s * 0.55, -s * 0.06); c.lineTo(s * 0.42, -s * 0.06);
    c.quadraticCurveTo(s * 0.66, -s * 0.06, s * 0.66, -s * 0.3); c.stroke();
    c.fillStyle = col;
    for (let i = 0; i < 3; i++) c.fillRect(-s * 0.5, -s * (0.34 - i * 0.02), s * 0.95, s * 0.07);
    c.fillStyle = 'rgba(0,0,0,0.15)';
    c.fillRect(-s * 0.5, -s * 0.3, s * 0.95, s * 0.03);
    c.strokeStyle = '#6b4a2f'; c.lineWidth = s * 0.05;
    [-0.38, 0.3].forEach(x => { c.beginPath(); c.moveTo(x * s, -s * 0.06); c.lineTo(x * s, -s * 0.3); c.stroke(); });
    c.fillStyle = '#2e9e6b'; c.fillRect(-s * 0.3, -s * 0.62, s * 0.42, s * 0.3);
    c.fillStyle = '#f6e7c8'; c.fillRect(-s * 0.13, -s * 0.62, s * 0.08, s * 0.3);
    c.fillStyle = '#fff'; c.beginPath(); c.ellipse(-s * 0.1, -s * 0.63, s * 0.24, s * 0.045, 0, 0, 7); c.fill();
  } else if (e.type === 'owl') {
    c.strokeStyle = '#6b4a2f'; c.lineWidth = s * 0.09; c.lineCap = 'round';
    c.beginPath(); c.moveTo(-s * 0.55, -s * 0.04); c.quadraticCurveTo(0, -s * 0.14, s * 0.55, -s * 0.02); c.stroke();
    c.fillStyle = '#fff'; c.beginPath(); c.ellipse(0, -s * 0.1, s * 0.45, s * 0.05, 0, 0, 7); c.fill();
    c.fillStyle = col;
    c.beginPath(); c.ellipse(0, -s * 0.48, s * 0.3, s * 0.4, 0, 0, 7); c.fill();
    c.fillStyle = 'rgba(255,255,255,0.85)';
    c.beginPath(); c.ellipse(0, -s * 0.38, s * 0.19, s * 0.26, 0, 0, 7); c.fill();
    c.fillStyle = col;
    c.beginPath(); c.moveTo(-s * 0.26, -s * 0.78); c.lineTo(-s * 0.12, -s * 0.62); c.lineTo(-s * 0.3, -s * 0.58); c.closePath(); c.fill();
    c.beginPath(); c.moveTo(s * 0.26, -s * 0.78); c.lineTo(s * 0.12, -s * 0.62); c.lineTo(s * 0.3, -s * 0.58); c.closePath(); c.fill();
    c.fillStyle = '#fff';
    c.beginPath(); c.arc(-s * 0.12, -s * 0.66, s * 0.11, 0, 7); c.arc(s * 0.12, -s * 0.66, s * 0.11, 0, 7); c.fill();
    c.fillStyle = '#22303c';
    c.beginPath(); c.arc(-s * 0.12, -s * 0.66, s * 0.05, 0, 7); c.arc(s * 0.12, -s * 0.66, s * 0.05, 0, 7); c.fill();
    c.fillStyle = '#e8912d';
    c.beginPath(); c.moveTo(-s * 0.05, -s * 0.56); c.lineTo(s * 0.05, -s * 0.56); c.lineTo(0, -s * 0.47); c.closePath(); c.fill();
    c.fillStyle = col;
    c.beginPath(); c.ellipse(-s * 0.3, -s * 0.44, s * 0.09, s * 0.24, 0.25, 0, 7); c.fill();
    c.beginPath(); c.ellipse(s * 0.3, -s * 0.44, s * 0.09, s * 0.24, -0.25, 0, 7); c.fill();
  } else { // signpost
    shadow();
    c.fillStyle = '#6b4a2f'; c.fillRect(-s * 0.05, -s * 1.15, s * 0.1, s * 1.15);
    c.fillStyle = col;
    c.beginPath(); c.moveTo(-s * 0.05, -s * 1.12); c.lineTo(s * 0.52, -s * 1.12); c.lineTo(s * 0.66, -s * 1.0);
    c.lineTo(s * 0.52, -s * 0.88); c.lineTo(-s * 0.05, -s * 0.88); c.closePath(); c.fill();
    c.fillStyle = '#f6efe2';
    c.beginPath(); c.moveTo(s * 0.05, -s * 0.8); c.lineTo(-s * 0.48, -s * 0.8); c.lineTo(-s * 0.62, -s * 0.69);
    c.lineTo(-s * 0.48, -s * 0.58); c.lineTo(s * 0.05, -s * 0.58); c.closePath(); c.fill();
    c.fillStyle = '#fff'; c.beginPath(); c.ellipse(0, -s * 1.16, s * 0.16, s * 0.05, 0, 0, 7); c.fill();
    c.fillStyle = '#ffd873'; c.beginPath(); c.arc(0, -s * 0.42, s * 0.07, 0, 7); c.fill();
  }
  c.restore();
}

// ---------- scene rendering ----------
function drawBackground(c, scene, x, y, w, h, t) {
  const ch = scene.ch;
  const g = c.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, ch.sky[0]); g.addColorStop(0.55, ch.sky[1]); g.addColorStop(1, ch.sky[2]);
  c.fillStyle = g; c.fillRect(x, y, w, h);
  // moon / sun
  const night = scene.chapter >= 2;
  const mx = x + w * 0.82, my = y + h * 0.16;
  const mg = c.createRadialGradient(mx, my, 4, mx, my, 70);
  mg.addColorStop(0, night ? 'rgba(240,246,255,0.9)' : 'rgba(255,240,200,0.95)');
  mg.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = mg; c.beginPath(); c.arc(mx, my, 70, 0, 7); c.fill();
  c.fillStyle = night ? '#eef3fa' : '#fff3cf';
  c.beginPath(); c.arc(mx, my, night ? 22 : 26, 0, 7); c.fill();
  if (night) { c.fillStyle = ch.sky[0]; c.beginPath(); c.arc(mx + 10, my - 5, 19, 0, 7); c.fill(); }
  // aurora ribbons (chapter 4)
  if (scene.chapter === 3) {
    for (let band = 0; band < 3; band++) {
      c.beginPath();
      for (let i = 0; i <= 40; i++) {
        const px = x + (i / 40) * w;
        const py = y + h * (0.10 + band * 0.07) + Math.sin(i / 40 * 6 + band * 1.7 + t * 0.0002) * 16;
        i === 0 ? c.moveTo(px, py) : c.lineTo(px, py);
      }
      for (let i = 40; i >= 0; i--) {
        const px = x + (i / 40) * w;
        const py = y + h * (0.20 + band * 0.07) + Math.sin(i / 40 * 6 + band * 1.7 + t * 0.0002) * 16;
        c.lineTo(px, py);
      }
      c.closePath();
      const ag = c.createLinearGradient(0, y, 0, y + h * 0.35);
      ag.addColorStop(0, ['rgba(90,255,180,0.34)', 'rgba(80,200,255,0.26)', 'rgba(190,120,255,0.20)'][band]);
      ag.addColorStop(1, 'rgba(90,255,180,0)');
      c.fillStyle = ag; c.fill();
    }
  }
  // stars / snow specks
  for (const sp of scene.specks) {
    c.fillStyle = night ? `rgba(255,255,255,${sp.a})` : `rgba(255,255,255,${sp.a * 0.55})`;
    c.beginPath(); c.arc(x + sp.x * w, y + sp.y * h, sp.r, 0, 7); c.fill();
  }
  // distant hills + pine silhouettes
  c.fillStyle = ch.hill;
  c.beginPath(); c.moveTo(x, y + h * 0.52);
  for (let i = 0; i <= 24; i++) {
    const px = x + (i / 24) * w;
    c.lineTo(px, y + h * 0.52 - (0.35 + 0.65 * Math.abs(Math.sin(i * 0.9 + scene.seed))) * h * 0.11);
  }
  c.lineTo(x + w, y + h * 0.62); c.lineTo(x, y + h * 0.62); c.closePath(); c.fill();
  const rnd = mulberry(scene.seed + 55);
  c.fillStyle = scene.chapter === 3 ? 'rgba(16,44,54,0.75)' : 'rgba(46,96,86,0.55)';
  for (let i = 0; i < 26; i++) {
    const px = x + rnd() * w, py = y + h * (0.5 + rnd() * 0.1), s = 10 + rnd() * 20;
    c.beginPath(); c.moveTo(px - s * 0.4, py); c.lineTo(px, py - s); c.lineTo(px + s * 0.4, py); c.closePath(); c.fill();
  }
  // ground
  const gg = c.createLinearGradient(0, y + h * 0.58, 0, y + h);
  gg.addColorStop(0, ch.ground); gg.addColorStop(1, scene.chapter === 1 ? '#bcdcf0' : '#ffffff');
  c.fillStyle = gg;
  c.beginPath(); c.moveTo(x, y + h * 0.62);
  c.quadraticCurveTo(x + w * 0.3, y + h * 0.56, x + w * 0.55, y + h * 0.62);
  c.quadraticCurveTo(x + w * 0.8, y + h * 0.67, x + w, y + h * 0.62);
  c.lineTo(x + w, y + h); c.lineTo(x, y + h); c.closePath(); c.fill();
  if (scene.chapter === 1) { // lake ice sheen + cracks
    c.strokeStyle = 'rgba(255,255,255,0.65)'; c.lineWidth = 2;
    const r2 = mulberry(scene.seed + 9);
    for (let i = 0; i < 7; i++) {
      c.beginPath();
      let px = x + r2() * w, py = y + h * (0.7 + r2() * 0.26);
      c.moveTo(px, py);
      for (let k = 0; k < 4; k++) { px += (r2() - 0.3) * 70; py += (r2() - 0.5) * 18; c.lineTo(px, py); }
      c.stroke();
    }
  }
  // soft clouds
  const rc = mulberry(scene.seed + 77);
  c.fillStyle = night ? 'rgba(200,220,240,0.14)' : 'rgba(255,255,255,0.75)';
  for (let i = 0; i < 5; i++) {
    const cx = x + rc() * w, cy = y + h * (0.06 + rc() * 0.2), cs = 26 + rc() * 40;
    c.beginPath();
    c.ellipse(cx, cy, cs, cs * 0.32, 0, 0, 7);
    c.ellipse(cx - cs * 0.5, cy + 4, cs * 0.6, cs * 0.24, 0, 0, 7);
    c.ellipse(cx + cs * 0.5, cy + 4, cs * 0.65, cs * 0.26, 0, 0, 7);
    c.fill();
  }
  // winding icy path on the ground
  c.strokeStyle = scene.chapter === 1 ? 'rgba(255,255,255,0.5)' : 'rgba(170,205,230,0.45)';
  c.lineWidth = 16; c.lineCap = 'round';
  c.beginPath(); c.moveTo(x + w * 0.08, y + h * 1.02);
  c.quadraticCurveTo(x + w * 0.38, y + h * 0.8, x + w * 0.55, y + h * 0.66);
  c.quadraticCurveTo(x + w * 0.68, y + h * 0.56, x + w * 0.9, y + h * 0.6);
  c.stroke();
  // falling snow (animated, subtle)
  c.fillStyle = 'rgba(255,255,255,0.8)';
  const r3 = mulberry(scene.seed + 31);
  for (let i = 0; i < 46; i++) {
    const sx = x + ((r3() + t * 0.000012 * (0.5 + r3())) % 1) * w;
    const sy = y + ((r3() + t * 0.00003 * (0.4 + r3())) % 1) * h;
    c.beginPath(); c.arc(sx, sy, 1.4 + r3() * 1.8, 0, 7); c.fill();
  }
}

function drawPane(c, scene, paneX, altered, t, game) {
  const x = paneX + 14, y = PANE.y + 14, w = INNER.w, h = INNER.h;
  c.save();
  c.beginPath(); c.rect(x, y, w, h); c.clip();
  drawBackground(c, scene, x, y, w, h, t);
  const u = 52;
  scene.elements.forEach((e, i) => {
    const el = altered ? mutatedElement(scene, i) : e;
    if (el) drawElement(c, el, x + el.x * w, y + el.y * h, u);
  });
  if (altered) { // 'add' differences: extra small element only on the right
    for (const d of scene.diffs) {
      if (!d.active || d.kind !== 'add') continue;
      const e = scene.elements[d.elemIdx];
      const extra = { type: e.type === 'pine' ? 'gift' : 'lantern', x: clamp(e.x + 0.085, 0.05, 0.95), y: e.y, s: e.s * 0.62, color: d.alt, flip: 1, seed: 1 };
      drawElement(c, extra, x + extra.x * w, y + extra.y * h, u);
    }
  }
  // frost: heavy on right, whisper on left; melted patches around finds
  const thaw = game ? game.thaw : 0;
  drawFrost(c, scene, x, y, w, h, altered ? clamp(0.74 - thaw * 0.62, 0.04, 0.74) : 0.10, game, altered, t);
  // markers
  if (game) {
    for (const d of scene.diffs) {
      if (!d.found) continue;
      const ctr = diffCenter(scene, d);
      const mx = x + ctr.x * w, my = y + (ctr.y - 0.04) * h, r = d.r * w * 0.62;
      const pop = clamp((t - d.foundAt) / 320, 0, 1);
      const rr = r * (0.6 + 0.4 * (1 - Math.pow(1 - pop, 3)));
      c.strokeStyle = 'rgba(255,255,255,0.9)'; c.lineWidth = 5;
      c.beginPath(); c.arc(mx, my, rr, 0, 7); c.stroke();
      c.strokeStyle = '#e23b3b'; c.lineWidth = 3;
      c.beginPath(); c.arc(mx, my, rr, 0, 7); c.stroke();
    }
    if (game.hintUntil > t && game.hintDiff) {
      const ctr = diffCenter(scene, game.hintDiff);
      const mx = x + ctr.x * w, my = y + (ctr.y - 0.04) * h;
      const pulse = 46 + Math.sin(t / 160) * 12;
      c.strokeStyle = 'rgba(255,190,60,0.95)'; c.lineWidth = 4; c.setLineDash([8, 7]);
      c.beginPath(); c.arc(mx, my, pulse, 0, 7); c.stroke(); c.setLineDash([]);
    }
    if (game.revealFlash && t - game.revealFlash.at < 1400) {
      const d = game.revealFlash.diff, ctr = diffCenter(scene, d);
      const mx = x + ctr.x * w, my = y + (ctr.y - 0.04) * h;
      const k = (t - game.revealFlash.at) / 1400;
      c.strokeStyle = `rgba(120,220,255,${0.9 * (1 - k)})`; c.lineWidth = 4;
      c.beginPath(); c.arc(mx, my, 20 + k * 85, 0, 7); c.stroke();
    }
  }
  c.restore();
  // wooden frame
  c.save();
  const fg = c.createLinearGradient(paneX, PANE.y, paneX, PANE.y + PANE.h);
  fg.addColorStop(0, '#7c5636'); fg.addColorStop(0.5, '#65452a'); fg.addColorStop(1, '#54381f');
  c.strokeStyle = fg; c.lineWidth = 14;
  c.strokeRect(paneX + 7, PANE.y + 7, PANE.w - 14, PANE.h - 14);
  c.strokeStyle = 'rgba(255,220,170,0.35)'; c.lineWidth = 2;
  c.strokeRect(paneX + 15, PANE.y + 15, PANE.w - 30, PANE.h - 30);
  // snow on the sill
  c.fillStyle = '#ffffff';
  c.beginPath(); c.ellipse(paneX + PANE.w / 2, PANE.y + PANE.h - 2, PANE.w * 0.38, 6, 0, 0, 7); c.fill();
  c.beginPath(); c.ellipse(paneX + PANE.w / 2, PANE.y + 2, PANE.w * 0.34, 5, 0, 0, 7); c.fill();
  c.restore();
}

const frostCanvas = document.createElement('canvas');
function drawFrost(c, scene, x, y, w, h, strength, game, altered, t) {
  if (strength <= 0.02) return;
  frostCanvas.width = w; frostCanvas.height = h;
  const f = frostCanvas.getContext('2d');
  const g = f.createRadialGradient(w / 2, h / 2, h * 0.18, w / 2, h / 2, w * 0.72);
  g.addColorStop(0, `rgba(225,242,252,${strength * 0.52})`);
  g.addColorStop(0.65, `rgba(210,235,250,${strength * 0.75})`);
  g.addColorStop(1, `rgba(195,228,248,${strength})`);
  f.fillStyle = g; f.fillRect(0, 0, w, h);
  // crystal ferns from edges
  const rnd = mulberry(scene.seed + (altered ? 7 : 3));
  f.strokeStyle = `rgba(255,255,255,${strength * 0.85})`; f.lineCap = 'round';
  for (let i = 0; i < 60; i++) {
    const edge = Math.floor(rnd() * 4);
    let px = edge === 0 ? rnd() * w : edge === 1 ? rnd() * w : edge === 2 ? 0 : w;
    let py = edge === 0 ? 0 : edge === 1 ? h : rnd() * h;
    const ang = Math.atan2(h / 2 - py, w / 2 - px) + (rnd() - 0.5) * 0.9;
    const len = 26 + rnd() * 95 * strength + 20;
    f.lineWidth = 1.6;
    f.beginPath(); f.moveTo(px, py);
    f.lineTo(px + Math.cos(ang) * len, py + Math.sin(ang) * len); f.stroke();
    for (let b = 1; b <= 4; b++) {
      const bx = px + Math.cos(ang) * len * b / 5, by = py + Math.sin(ang) * len * b / 5;
      const bl = len * 0.22 * (1 - b / 6);
      f.lineWidth = 1.1;
      f.beginPath(); f.moveTo(bx, by); f.lineTo(bx + Math.cos(ang + 0.8) * bl, by + Math.sin(ang + 0.8) * bl); f.stroke();
      f.beginPath(); f.moveTo(bx, by); f.lineTo(bx + Math.cos(ang - 0.8) * bl, by + Math.sin(ang - 0.8) * bl); f.stroke();
    }
  }
  // melt holes around found differences (+ revealed one)
  if (game) {
    f.globalCompositeOperation = 'destination-out';
    for (const d of scene.diffs) {
      if (!d.found) continue;
      const ctr = diffCenter(scene, d);
      const mx = ctr.x * w, my = (ctr.y - 0.04) * h;
      const grow = clamp((t - d.foundAt) / 700, 0, 1);
      const r = (d.r * w + 52) * (0.35 + 0.65 * grow);
      const mg = f.createRadialGradient(mx, my, r * 0.25, mx, my, r);
      mg.addColorStop(0, 'rgba(0,0,0,1)'); mg.addColorStop(0.75, 'rgba(0,0,0,0.85)'); mg.addColorStop(1, 'rgba(0,0,0,0)');
      f.fillStyle = mg; f.beginPath(); f.arc(mx, my, r, 0, 7); f.fill();
    }
    f.globalCompositeOperation = 'source-over';
  }
  c.drawImage(frostCanvas, x, y);
  // glossy sheen
  const sg = c.createLinearGradient(x, y, x + w, y + h);
  sg.addColorStop(0, 'rgba(255,255,255,0.13)'); sg.addColorStop(0.35, 'rgba(255,255,255,0)');
  sg.addColorStop(0.75, 'rgba(255,255,255,0.07)'); sg.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = sg; c.fillRect(x, y, w, h);
}

// ---------- game state ----------
const params = new URLSearchParams(location.search);
let screen = 'title'; // title | play | clear | campaign
let difficulty = 1;
let game = null;
let buttons = [];
let toast = null; // {text, until}
let showHow = false;
let paused = false;
let hover = null;

function newGame(sceneIdx, opts) {
  opts = opts || {};
  const scene = buildScene(sceneIdx, difficulty, opts.seed, opts.endless || 0);
  game = {
    scene, sceneIdx, endless: opts.endless || 0,
    startAt: performance.now(), elapsed: 0, penalty: 0, mistakes: 0,
    hintsLeft: DIFFS[difficulty].hints, hintUntil: 0, hintDiff: null,
    thaw: 0, foundCount: 0, revealFlash: null, frostCreepUntil: 0,
    cursor: { x: 0.5, y: 0.55 }, cursorOn: false,
    cleared: false, medal: null, shotMode: !!opts.shot,
  };
  paused = false;
  screen = 'play';
  return game;
}
const remaining = () => game.scene.diffs.filter(d => d.active && !d.found).length;
const reserveLeft = () => game.scene.diffs.filter(d => !d.active).length;
const totalDiffs = () => game.scene.diffs.length;

function medalFor(elapsed, mistakes, par) {
  const score = elapsed + mistakes * 12;
  if (score <= par) return 'gold';
  if (score <= par * 1.7) return 'silver';
  return 'bronze';
}

function tryMark(nx, ny, t) {
  if (!game || game.cleared || paused) return 'ignored';
  const scene = game.scene;
  let best = null, bestDist = 1e9;
  for (const d of scene.diffs) {
    if (!d.active || d.found) continue;
    const ctr = diffCenter(scene, d);
    const dist = Math.hypot((nx - ctr.x) * INNER.w, (ny - (ctr.y - 0.04)) * INNER.h);
    if (dist < Math.max(34, d.r * INNER.w) && dist < bestDist) { best = d; bestDist = dist; }
  }
  if (!best) {
    game.mistakes++;
    game.penalty += DIFFS[difficulty].penalty;
    game.frostCreepUntil = t + 900;
    toast = { text: 'No difference there — +' + DIFFS[difficulty].penalty + 's, frost creeps back…', until: t + 1800 };
    sndWrong();
    return 'mistake';
  }
  best.found = true; best.foundAt = t;
  game.foundCount++;
  game.thaw = game.foundCount / totalDiffs();
  sndFind();
  // thaw reveals a hidden difference every second find
  let revealed = false;
  if (game.foundCount % 2 === 0 && reserveLeft() > 0) {
    const next = scene.diffs.find(d => !d.active);
    next.active = true; next.revealedAt = t;
    game.revealFlash = { diff: next, at: t };
    toast = { text: '❄ The thaw reveals a new difference hiding underneath!', until: t + 2600 };
    sndReveal();
    revealed = true;
  }
  if (remaining() === 0 && reserveLeft() === 0) clearScene(t);
  return revealed ? 'found+revealed' : 'found';
}

function clearScene(t) {
  game.cleared = true;
  game.thaw = 1;
  game.elapsed = (t - game.startAt) / 1000 + game.penalty;
  game.medal = medalFor(game.elapsed, game.mistakes, game.scene.par);
  sndClear();
  if (!game.endless && !game.shotMode) {
    const key = 'scene' + game.sceneIdx;
    const prev = store[key];
    const rank = { gold: 3, silver: 2, bronze: 1 };
    if (!prev || rank[game.medal] > rank[prev.medal] || (game.medal === prev.medal && game.elapsed < prev.time))
      store[key] = { medal: game.medal, time: Math.round(game.elapsed) };
    store.unlocked = Math.max(store.unlocked || 0, Math.min(11, game.sceneIdx + 1));
    saveStore();
  }
  screen = (!game.endless && game.sceneIdx === 11 && !game.shotMode) ? 'campaign' : 'clear';
}

function useHint(t) {
  if (!game || game.hintsLeft <= 0 || game.cleared) return;
  const unfound = game.scene.diffs.filter(d => d.active && !d.found);
  if (!unfound.length) return;
  game.hintsLeft--;
  game.hintDiff = unfound[Math.floor(Math.random() * unfound.length)];
  game.hintUntil = t + 2600;
  beep(1174, 0.25, 'sine', 0.07);
}

// ---------- UI helpers ----------
function rr(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}
function button(id, x, y, w, h, label, opts) {
  opts = opts || {};
  buttons.push({ id, x, y, w, h, label, action: opts.action, disabled: opts.disabled });
  const hov = hover && hover.x >= x && hover.x <= x + w && hover.y >= y && hover.y <= y + h && !opts.disabled;
  ctx.save();
  ctx.fillStyle = opts.disabled ? 'rgba(70,90,115,0.55)' : hov ? (opts.primary ? '#2f7fc4' : 'rgba(70,120,170,0.95)') : (opts.primary ? '#2568a8' : 'rgba(38,66,98,0.92)');
  rr(ctx, x, y, w, h, 10); ctx.fill();
  ctx.strokeStyle = opts.primary ? '#bfe0f7' : 'rgba(180,215,245,0.55)'; ctx.lineWidth = 1.6; ctx.stroke();
  ctx.fillStyle = opts.disabled ? '#9db4c8' : '#f2f8fd';
  ctx.font = (opts.bold ? 'bold ' : '') + (opts.size || 19) + 'px Georgia, serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(label, x + w / 2, y + h / 2 + 1);
  ctx.restore();
}
function text(str, x, y, size, color, align, bold, italic) {
  ctx.save();
  ctx.font = (italic ? 'italic ' : '') + (bold ? 'bold ' : '') + size + 'px Georgia, serif';
  ctx.fillStyle = color; ctx.textAlign = align || 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
  ctx.restore();
}
function drawBackdrop(t) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#10233c'); g.addColorStop(0.6, '#17334f'); g.addColorStop(1, '#1d4258');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  const rnd = mulberry(4242);
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  for (let i = 0; i < 130; i++) {
    const sx = rnd() * W, sy = ((rnd() + t * 0.000016 * (0.4 + rnd())) % 1) * H;
    ctx.globalAlpha = 0.25 + rnd() * 0.65;
    ctx.beginPath(); ctx.arc(sx, sy, 0.8 + rnd() * 2, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;
  // snowy ground silhouette
  ctx.fillStyle = '#e8f2f9';
  ctx.beginPath(); ctx.moveTo(0, H - 22);
  ctx.quadraticCurveTo(W * 0.25, H - 44, W * 0.5, H - 28);
  ctx.quadraticCurveTo(W * 0.78, H - 12, W, H - 34);
  ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath(); ctx.fill();
}
function medalBadge(x, y, medal, r) {
  const colors = { gold: ['#ffe9a3', '#d9a51f'], silver: ['#f2f5f8', '#9fb2c2'], bronze: ['#f3c49b', '#b06a35'] };
  const cc = colors[medal]; if (!cc) return;
  ctx.save();
  ctx.fillStyle = '#b03a3a';
  ctx.beginPath(); ctx.moveTo(x - r * 0.42, y - r * 0.5); ctx.lineTo(x, y - r * 0.05); ctx.lineTo(x + r * 0.42, y - r * 0.5);
  ctx.lineTo(x + r * 0.55, y - r * 1.25); ctx.lineTo(x - r * 0.55, y - r * 1.25); ctx.closePath(); ctx.fill();
  const g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, 2, x, y, r);
  g.addColorStop(0, cc[0]); g.addColorStop(1, cc[1]);
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
  ctx.strokeStyle = 'rgba(90,60,10,0.45)'; ctx.lineWidth = 2; ctx.stroke();
  text('❄', x, y + 1, r * 1.05, 'rgba(70,90,120,0.75)');
  ctx.restore();
}

// ---------- screens ----------
function drawTitle(t) {
  drawBackdrop(t);
  text('❄  FROST & THAW  ❄', W / 2, 74, 58, '#eef7fd', 'center', true);
  text('The right-hand window is frozen over. Every difference you find thaws a patch of frost —', W / 2, 122, 20, '#bcd8ee', 'center', false, true);
  text('and the thaw reveals a new difference hiding underneath.', W / 2, 150, 20, '#bcd8ee', 'center', false, true);
  // difficulty
  text('Difficulty', 210, 196, 17, '#8fb6d4', 'left', true);
  DIFFS.forEach((d, i) => {
    button('diff' + i, 330 + i * 168, 178, 156, 38, d.name, { primary: difficulty === i, size: 18,
      action: () => { difficulty = i; beep(740, 0.12, 'sine', 0.06); } });
  });
  button('how', 1052, 178, 150, 38, 'How to play', { size: 17, action: () => { showHow = true; } });
  // chapters
  const unlocked = store.unlocked || 0;
  CHAPTERS.forEach((ch, ci) => {
    const x = 52 + ci * 302;
    ctx.save();
    ctx.fillStyle = 'rgba(16,38,60,0.72)'; rr(ctx, x, 238, 282, 330, 14); ctx.fill();
    ctx.strokeStyle = 'rgba(150,200,240,0.4)'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.restore();
    text('Chapter ' + (ci + 1), x + 141, 266, 15, '#8fb6d4', 'center', true);
    text(ch.name, x + 141, 294, 24, '#eef7fd', 'center', true);
    for (let s = 0; s < 3; s++) {
      const idx = ci * 3 + s, by = 330 + s * 76;
      const rec = store['scene' + idx];
      const locked = idx > unlocked && !rec;
      button('scene' + idx, x + 18, by, 246, 62,
        (locked ? '🔒 ' : '') + (idx + 1) + '. ' + ch.scenes[s],
        { size: 17, disabled: locked, action: () => newGame(idx) });
      if (rec) { medalBadge(x + 238, by + 34, rec.medal, 15); text(fmtTime(rec.time), x + 238, by + 56, 12, '#bcd8ee'); }
    }
  });
  const clearedCount = Object.keys(store).filter(k => k.startsWith('scene')).length;
  text('Progress: ' + clearedCount + ' / 12 scenes cleared', W / 2, 596, 18, '#bcd8ee');
  button('endless', W / 2 - 170, 618, 340, 46, '♾  Endless Thaw (rising counts)', { primary: true, size: 19,
    action: () => newGame(Math.floor(Math.random() * 12), { endless: 1 }) });
  text(muted ? 'Sound: off (M)' : 'Sound: on (M)   ·   Click either window · Arrows/WASD + Enter · H hint · P pause', W / 2, 686, 15, '#9dc2de');
  if (showHow) drawHow();
}
function drawHow() {
  ctx.save();
  ctx.fillStyle = 'rgba(6,16,30,0.78)'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#f4f9fd'; rr(ctx, 290, 96, 700, 528, 16); ctx.fill();
  ctx.strokeStyle = '#7fb2d9'; ctx.lineWidth = 3; ctx.stroke();
  text('How to play', W / 2, 140, 34, '#17334f', 'center', true);
  const lines = [
    'Two frosted windows look onto the same winter scene.',
    'The right one has been altered — and frozen over.',
    '',
    '• Click a difference on EITHER window to mark it.',
    '• Each find melts a glossy patch of frost and raises',
    '   the THAW meter. Every second find, the thaw reveals',
    '   a NEW difference that was hiding underneath.',
    '• The counter can grow — but the total is finite.',
    '   Clear the scene when it reaches zero.',
    '• Wrong clicks add time and frost creeps back.',
    '• Hints (H) pulse around an unfound difference.',
    '',
    'Keyboard: arrows / WASD move the magnifier ring,',
    'Enter / Space marks, H hint, P pause, R restart, Esc chapters.',
  ];
  lines.forEach((l, i) => text(l, 350, 190 + i * 27, 19, '#2b4a66', 'left'));
  button('closeHow', W / 2 - 90, 548, 180, 44, 'Got it', { primary: true, action: () => { showHow = false; } });
  ctx.restore();
}

function drawPlay(t) {
  drawBackdrop(t);
  const scene = game.scene;
  const elapsed = game.cleared ? game.elapsed : (paused ? game.elapsed : (t - game.startAt) / 1000 + game.penalty);
  if (!paused && !game.cleared) game.elapsed = elapsed;
  // HUD
  text('❄ FROST & THAW', 36, 34, 26, '#eef7fd', 'left', true);
  text(scene.chapterName + ' — ' + scene.name, 36, 66, 18, '#bcd8ee', 'left', false, true);
  const rem = remaining();
  ctx.save();
  ctx.fillStyle = 'rgba(16,38,60,0.8)'; rr(ctx, 428, 14, 424, 74, 14); ctx.fill();
  ctx.strokeStyle = '#7fb2d9'; ctx.lineWidth = 2; ctx.stroke();
  ctx.restore();
  text(rem + (rem === 1 ? ' difference remains' : ' differences remain'), W / 2, 40, 30, '#ffffff', 'center', true);
  text('found ' + game.foundCount + ' of ' + totalDiffs() + (reserveLeft() ? '  ·  more hide under the frost…' : '  ·  nothing left hidden'),
    W / 2, 70, 15, '#a8cbe8');
  text('⏱ ' + fmtTime(elapsed), 900, 34, 26, '#eef7fd', 'left', true);
  text('par ' + fmtTime(scene.par) + ' · mistakes ' + game.mistakes, 900, 66, 15, '#a8cbe8', 'left');
  button('hint', 1096, 14, 148, 38, '💡 Hint × ' + game.hintsLeft, { size: 17, disabled: game.hintsLeft <= 0,
    action: () => useHint(performance.now()) });
  button('pause', 1096, 58, 70, 32, paused ? '▶' : '❚❚', { size: 16, action: () => togglePause() });
  button('mute', 1174, 58, 70, 32, muted ? '🔇' : '🔊', { size: 16, action: () => { muted = !muted; } });
  // thaw meter
  const mx = 36, my = 104, mw = W - 72;
  text('THAW', mx, my + 9, 15, '#8fb6d4', 'left', true);
  ctx.save();
  ctx.fillStyle = 'rgba(16,38,60,0.85)'; rr(ctx, mx + 62, my, mw - 62, 18, 9); ctx.fill();
  const tg = ctx.createLinearGradient(mx + 62, 0, mx + mw, 0);
  tg.addColorStop(0, '#5ec8e8'); tg.addColorStop(0.6, '#8fe3c0'); tg.addColorStop(1, '#ffd873');
  ctx.fillStyle = tg;
  if (game.thaw > 0) { rr(ctx, mx + 62, my, Math.max(18, (mw - 62) * game.thaw), 18, 9); ctx.fill(); }
  ctx.strokeStyle = 'rgba(170,215,250,0.7)'; ctx.lineWidth = 1.5;
  rr(ctx, mx + 62, my, mw - 62, 18, 9); ctx.stroke();
  ctx.restore();
  text(Math.round(game.thaw * 100) + '%', mx + mw - 4, my + 9, 15, '#eef7fd', 'right', true);
  // panes
  drawPane(ctx, scene, PANE.lx, false, t, game);
  drawPane(ctx, scene, PANE.rx, true, t, game);
  text('ORIGINAL', PANE.lx + PANE.w / 2, PANE.y + PANE.h + 24, 16, '#bcd8ee', 'center', true);
  text('FROZEN — altered', PANE.rx + PANE.w / 2, PANE.y + PANE.h + 24, 16, '#9fe0f2', 'center', true);
  // frost creep feedback
  if (game.frostCreepUntil > t) {
    ctx.save();
    ctx.strokeStyle = 'rgba(190,230,255,0.9)'; ctx.lineWidth = 10;
    ctx.strokeRect(PANE.rx + 5, PANE.y + 5, PANE.w - 10, PANE.h - 10);
    ctx.restore();
  }
  // magnifier ring (keyboard)
  if (game.cursorOn && !game.cleared) {
    [PANE.lx, PANE.rx].forEach(px => {
      const cx = px + 14 + game.cursor.x * INNER.w, cy = PANE.y + 14 + game.cursor.y * INNER.h;
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,0.95)'; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.arc(cx, cy, 30, 0, 7); ctx.stroke();
      ctx.strokeStyle = '#ffb43a'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(cx, cy, 30, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx - 42, cy); ctx.lineTo(cx - 36, cy); ctx.moveTo(cx + 36, cy); ctx.lineTo(cx + 42, cy);
      ctx.moveTo(cx, cy - 42); ctx.lineTo(cx, cy - 36); ctx.moveTo(cx, cy + 36); ctx.lineTo(cx, cy + 42); ctx.stroke();
      ctx.restore();
    });
  }
  // bottom controls
  button('restart', 36, 660, 150, 40, '↻ Restart (R)', { size: 16, action: () => restart() });
  button('chapters', 198, 660, 170, 40, '☰ Chapters (Esc)', { size: 16, action: () => { screen = 'title'; } });
  text('Click either window · arrows/WASD + Enter to mark · H hint · P pause', W / 2 + 120, 680, 15, '#7fa5c4');
  if (toast && toast.until > t) {
    ctx.save();
    ctx.font = 'bold 20px Georgia, serif';
    const tw = ctx.measureText(toast.text).width + 48;
    ctx.fillStyle = 'rgba(10,30,52,0.92)'; rr(ctx, W / 2 - tw / 2, 634, tw, 42, 12); ctx.fill();
    ctx.strokeStyle = '#8fe3c0'; ctx.lineWidth = 2; ctx.stroke();
    ctx.restore();
    text(toast.text, W / 2, 656, 20, '#eafff3', 'center', true);
  }
  if (paused) {
    ctx.fillStyle = 'rgba(6,16,30,0.66)'; ctx.fillRect(0, 0, W, H);
    text('Paused — the frost holds its breath', W / 2, 310, 36, '#eef7fd', 'center', true);
    button('resume', W / 2 - 110, 352, 220, 48, 'Resume (P)', { primary: true, action: () => togglePause() });
    button('quit', W / 2 - 110, 414, 220, 48, 'Chapters (Esc)', { action: () => { paused = false; screen = 'title'; } });
  }
}
function togglePause() {
  if (!game || game.cleared) return;
  if (paused) { game.startAt = performance.now() - (game.elapsed - game.penalty) * 1000; paused = false; }
  else paused = true;
}
function restart() {
  if (!game) return;
  newGame(game.sceneIdx, { endless: game.endless });
}

function drawClear(t) {
  drawPlay(t);
  ctx.fillStyle = 'rgba(6,16,30,0.55)'; ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.fillStyle = '#f4f9fd'; rr(ctx, 390, 128, 500, 464, 18); ctx.fill();
  ctx.strokeStyle = '#7fb2d9'; ctx.lineWidth = 3; ctx.stroke();
  ctx.restore();
  const campaign = screen === 'campaign';
  text(campaign ? '🌌 Campaign complete!' : '☀ Window fully thawed!', W / 2, 176, 32, '#17334f', 'center', true);
  text(game.scene.name + ' cleared', W / 2, 212, 19, '#4a6a86', 'center', false, true);
  medalBadge(W / 2, 292, game.medal, 46);
  text(game.medal.toUpperCase() + ' MEDAL', W / 2, 366, 24, '#17334f', 'center', true);
  text('Time ' + fmtTime(game.elapsed) + '   ·   par ' + fmtTime(game.scene.par) +
       '   ·   mistakes ' + game.mistakes, W / 2, 402, 19, '#2b4a66');
  text(game.foundCount + ' differences found — including the ones', W / 2, 432, 17, '#4a6a86');
  text('the thaw revealed underneath.', W / 2, 456, 17, '#4a6a86');
  if (game.endless) {
    button('nextEndless', W / 2 - 150, 482, 300, 46, 'Next endless level →', { primary: true,
      action: () => newGame(Math.floor(Math.random() * 12), { endless: game.endless + 1 }) });
  } else if (!campaign && game.sceneIdx < 11) {
    button('next', W / 2 - 150, 482, 300, 46, 'Next scene →', { primary: true, action: () => newGame(game.sceneIdx + 1) });
  }
  button('replay', W / 2 - 150, 538, 144, 42, '↻ Replay', { action: () => restart() });
  button('toChapters', W / 2 + 6, 538, 144, 42, '☰ Chapters', { action: () => { screen = 'title'; } });
}

// ---------- input ----------
function toLogical(ev) {
  const r = canvas.getBoundingClientRect();
  return { x: (ev.clientX - r.left) / r.width * W, y: (ev.clientY - r.top) / r.height * H };
}
canvas.addEventListener('mousemove', ev => { hover = toLogical(ev); });
canvas.addEventListener('click', ev => {
  const p = toLogical(ev), t = performance.now();
  for (let i = buttons.length - 1; i >= 0; i--) {
    const b = buttons[i];
    if (!b.disabled && p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) {
      if (b.action) b.action();
      return;
    }
  }
  if (screen === 'play' && !paused && game && !game.cleared) {
    for (const px of [PANE.lx, PANE.rx]) {
      const ix = px + 14, iy = PANE.y + 14;
      if (p.x >= ix && p.x <= ix + INNER.w && p.y >= iy && p.y <= iy + INNER.h) {
        tryMark((p.x - ix) / INNER.w, (p.y - iy) / INNER.h, t);
        return;
      }
    }
  }
});
addEventListener('keydown', ev => {
  const k = ev.key.toLowerCase(), t = performance.now();
  if (k === 'm') { muted = !muted; return; }
  if (showHow && (k === 'escape' || k === 'enter')) { showHow = false; return; }
  if (screen === 'title') {
    if (k === 'enter') newGame(store.unlocked || 0);
    return;
  }
  if (!game) return;
  if (k === 'escape') { paused = false; screen = 'title'; return; }
  if (screen !== 'play') {
    if (k === 'enter') {
      if (game.endless) newGame(Math.floor(Math.random() * 12), { endless: game.endless + 1 });
      else if (game.sceneIdx < 11) newGame(game.sceneIdx + 1);
      else screen = 'title';
    }
    return;
  }
  if (k === 'p') { togglePause(); return; }
  if (paused) return;
  if (k === 'r') { restart(); return; }
  if (k === 'h') { useHint(t); return; }
  const step = ev.shiftKey ? 0.012 : 0.045;
  const moves = { arrowleft: [-step, 0], a: [-step, 0], arrowright: [step, 0], d: [step, 0],
                  arrowup: [0, -step], w: [0, -step], arrowdown: [0, step], s: [0, step] };
  if (moves[k]) {
    game.cursorOn = true;
    game.cursor.x = clamp(game.cursor.x + moves[k][0], 0.02, 0.98);
    game.cursor.y = clamp(game.cursor.y + moves[k][1], 0.02, 0.98);
    ev.preventDefault();
    return;
  }
  if (k === 'enter' || k === ' ') {
    game.cursorOn = true;
    tryMark(game.cursor.x, game.cursor.y, t);
    ev.preventDefault();
  }
});

// ---------- screenshot states (?shot=play|chapters|late|clear&seed=N) ----------
function setupShot() {
  const shot = params.get('shot');
  if (!shot) return;
  const seed = parseInt(params.get('seed') || '7', 10);
  const t = performance.now();
  if (shot === 'chapters') {
    // show a lived-in chapter screen: some medals, progress
    store = { unlocked: 7,
      scene0: { medal: 'gold', time: 96 }, scene1: { medal: 'silver', time: 141 },
      scene2: { medal: 'gold', time: 118 }, scene3: { medal: 'bronze', time: 203 },
      scene4: { medal: 'silver', time: 167 }, scene6: { medal: 'gold', time: 154 } };
    screen = 'title';
    return;
  }
  if (shot === 'play') {
    newGame(1, { seed, shot: true });
    game.startAt = t - 47000;
    // mark 3 differences (spread out), leaving several unfound
    const act = game.scene.diffs.filter(d => d.active);
    [act[0], act[2], act[4]].forEach((d, i) => { if (d) tryMarkAt(d, t - 3000 + i * 900); });
    game.cursorOn = false;
    return;
  }
  if (shot === 'late') {
    difficulty = 1;
    newGame(10, { seed: seed + 40, shot: true });
    game.startAt = t - 132000;
    // find several; the last find triggers a reveal toast
    let guard = 0;
    while (game.foundCount < 6 && guard++ < 12) {
      const d = game.scene.diffs.find(dd => dd.active && !dd.found);
      if (!d) break;
      tryMarkAt(d, t - 4000 + guard * 500);
    }
    // make sure the reveal toast + flash are visible in the still
    const rev = game.scene.diffs.filter(d => d.revealedAt > 0).pop();
    if (rev) { game.revealFlash = { diff: rev, at: t - 350 }; }
    toast = { text: '❄ The thaw reveals a new difference hiding underneath!', until: t + 60000 };
    return;
  }
  if (shot === 'clear') {
    newGame(4, { seed: seed + 9, shot: true });
    game.startAt = t - 88000;
    let guard = 0;
    while (!game.cleared && guard++ < 30) {
      const d = game.scene.diffs.find(dd => dd.active && !dd.found);
      if (!d) break;
      tryMarkAt(d, t - 20000 + guard * 1200);
    }
    if (game.cleared) { game.elapsed = 138; game.medal = 'gold'; screen = 'clear'; }
    return;
  }
}
function tryMarkAt(d, t) {
  const ctr = diffCenter(game.scene, d);
  return tryMark(ctr.x, ctr.y - 0.04, t);
}
setupShot();

// ---------- main loop ----------
function frame(t) {
  buttons = [];
  if (screen === 'title') drawTitle(t);
  else if (screen === 'play') drawPlay(t);
  else drawClear(t);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// test hook (read-only state + actions for scripted verification)
window.__game = {
  get screen() { return screen; },
  get game() { return game; },
  remaining: () => game ? remaining() : null,
  reserveLeft: () => game ? reserveLeft() : null,
  diffs: () => game ? game.scene.diffs.map(d => {
    const c = diffCenter(game.scene, d);
    return { x: c.x, y: c.y - 0.04, active: d.active, found: d.found, kind: d.kind };
  }) : [],
  pane: PANE, inner: INNER,
  newGame, tryMark: (x, y) => tryMark(x, y, performance.now()),
  setDifficulty: i => { difficulty = i; },
};
