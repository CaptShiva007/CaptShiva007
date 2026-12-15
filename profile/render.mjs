// Draws every profile card as an animated SVG (light + dark) into profile/cards/
// and writes README.md. Edit profile/config.json, not this file.
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import subsetFont from 'subset-font';
import * as simpleIcons from 'simple-icons';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.dirname(ROOT);
const OUT = path.join(ROOT, 'cards');
const cfg = JSON.parse(await fs.readFile(path.join(ROOT, 'config.json'), 'utf8'));

const FONT_DIR = path.join(REPO, 'node_modules', '@fontsource', 'jetbrains-mono', 'files');
const FONT = {
  400: await fs.readFile(path.join(FONT_DIR, 'jetbrains-mono-latin-400-normal.woff2')),
  700: await fs.readFile(path.join(FONT_DIR, 'jetbrains-mono-latin-700-normal.woff2')),
};
const CW = 0.6; // JetBrains Mono advance width, in em

const T = 14; // seconds per loop: build, hold, clear, build again
const FULL = 1280;
const HALF = 630;

// ---------------------------------------------------------------- helpers
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const r2 = (n) => Math.round(n * 100) / 100;
const fmt = (n) => n >= 10000 ? `${r2(n / 1000).toFixed(1)}k` : n.toLocaleString('en-US');

function seeded(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) { h = Math.imul(h ^ str.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  let a = h >>> 0;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function hex2rgb(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function rgb2hex([r, g, b]) { return '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase(); }
function mix(a, b, t) { const A = hex2rgb(a), B = hex2rgb(b); return rgb2hex(A.map((v, i) => v + (B[i] - v) * t)); }

// A square as a path that gets rounded corners from its own round-joined stroke.
const sq = (x, y, s) => `M${r2(x)} ${r2(y)}h${r2(s)}v${r2(s)}h${-r2(s)}z`;

function wrap(text, maxChars) {
  const words = text.split(/\s+/); const lines = []; let line = '';
  for (const w of words) {
    if ((line + ' ' + w).trim().length > maxChars) { if (line) lines.push(line); line = w; } else line = (line + ' ' + w).trim();
  }
  if (line) lines.push(line);
  return lines;
}

// ---------------------------------------------------------------- data
const dataFile = path.join(ROOT, 'data', 'github.json');
const real = existsSync(dataFile) ? JSON.parse(await fs.readFile(dataFile, 'utf8')) : null;
const data = real ?? sampleData();
const SAMPLE = !real;

function sampleData() {
  const rnd = seeded(cfg.username + ':sample');
  const end = new Date(); end.setUTCHours(0, 0, 0, 0);
  const start = new Date(end); start.setUTCDate(start.getUTCDate() - 364 - start.getUTCDay());
  const calendar = [];
  let streakLeft = 0;
  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    if (streakLeft <= 0 && rnd() < 0.02) streakLeft = 8 + Math.floor(rnd() * 20);
    let count = 0;
    if (streakLeft > 0) { count = 1 + Math.floor(rnd() * 9); streakLeft--; }
    else if (rnd() < 0.42) count = 1 + Math.floor(rnd() * rnd() * 12);
    calendar.push({ date: d.toISOString().slice(0, 10), count });
  }
  return {
    stats: { commits: 412, prs: 18, issues: 9, stars: 24, repos: 14, followers: 12 },
    totalContributions: calendar.reduce((s, d) => s + d.count, 0),
    calendar,
    languages: [
      { name: 'Python', bytes: 420000 }, { name: 'Rust', bytes: 260000 }, { name: 'QML', bytes: 150000 },
      { name: 'Shell', bytes: 90000 }, { name: 'PowerShell', bytes: 40000 }, { name: 'HTML', bytes: 30000 },
    ],
    repos: {},
  };
}

// ---------------------------------------------------------------- icons
const LINE_ICONS = {
  globe: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18M4.6 7.5h14.8M4.6 16.5h14.8"/>',
  cloud: '<path d="M7 18.5h10.2a4.3 4.3 0 0 0 .6-8.55A6.2 6.2 0 0 0 6 9.2a4.7 4.7 0 0 0 1 9.3z"/>',
  shield: '<path d="M12 2.8l7.5 3v5.6c0 4.6-3.2 8.6-7.5 10-4.3-1.4-7.5-5.4-7.5-10V5.8z"/><path d="M8.6 12.2l2.4 2.4 4.6-4.8"/>',
  terminal: '<rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="M7 9.5l3 2.5-3 2.5M12.5 15h4.5"/>',
};
const iconCache = new Map();
async function iconPath(spec) {
  if (iconCache.has(spec)) return iconCache.get(spec);
  let out;
  if (spec.startsWith('line:')) {
    out = { line: LINE_ICONS[spec.slice(5)] ?? LINE_ICONS.terminal };
  } else if (spec.startsWith('file:')) {
    const svg = await fs.readFile(path.join(ROOT, 'icons', spec.slice(5)), 'utf8');
    const d = [...svg.matchAll(/\sd="([^"]+)"/g)].map((m) => m[1]).join(' ');
    out = d ? { d } : { line: LINE_ICONS.terminal };
  } else {
    const key = 'si' + spec.charAt(0).toUpperCase() + spec.slice(1).toLowerCase();
    const icon = simpleIcons[key];
    out = icon ? { d: icon.path } : { line: LINE_ICONS.terminal };
  }
  iconCache.set(spec, out);
  return out;
}
function drawIcon(ic, x, y, size, color, extra = '') {
  const s = r2(size / 24);
  if (ic.d) return `<path transform="translate(${r2(x)} ${r2(y)}) scale(${s})" d="${ic.d}" fill="${color}"${extra}/>`;
  return `<g transform="translate(${r2(x)} ${r2(y)}) scale(${s})" fill="none" stroke="${color}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"${extra}>${ic.line}</g>`;
}

// ---------------------------------------------------------------- card builder
class Card {
  constructor(id, w, h, mode, title) {
    Object.assign(this, { id, w, h, mode, title });
    this.c = cfg.colors[mode];
    this.parts = [];
    this.kf = new Map();
    this.rules = [];
    this.chars = { 400: new Set(), 700: new Set() };
  }
  add(s) { this.parts.push(s); return this; }
  // text, recording the characters so the font can be cut down to them
  text(x, y, str, { size = 16, weight = 400, fill = this.c.text, anchor = 'start', cls = '', style = '', extra = '' } = {}) {
    for (const ch of String(str)) this.chars[weight].add(ch);
    return `<text x="${r2(x)}" y="${r2(y)}" font-size="${size}" font-weight="${weight}" fill="${fill}"${anchor !== 'start' ? ` text-anchor="${anchor}"` : ''}${cls ? ` class="${cls}"` : ''}${style ? ` style="${style}"` : ''}${extra}>${esc(str)}</text>`;
  }
  // register an animation class: hidden -> shown between inA..inB (s), shown -> hidden between outA..outB
  anim(cls, { hidden, shown, inA, inB, outA = 11.2, outB = 11.6, ease = 'cubic-bezier(.2,.8,.2,1)', origin = 'center', base = '' }) {
    if (this.kf.has(cls)) return cls;
    const p = (s) => `${r2((s / T) * 100)}%`;
    const frames = outA == null
      ? `0%,${p(inA)}{${hidden}}${p(inB)},100%{${shown}}`
      : `0%,${p(inA)}{${hidden}}${p(inB)},${p(outA)}{${shown}}${p(outB)},100%{${hidden}}`;
    this.kf.set(cls, `@keyframes k-${cls}{${frames}}`);
    this.rules.push(`.${cls}{animation:k-${cls} ${T}s ${ease} infinite both;transform-box:fill-box;transform-origin:${origin}}`);
    if (base) this.baseRules = (this.baseRules ?? '') + `.${cls}{${base}}`;
    return cls;
  }
  header(label, right) {
    const c = this.c;
    this.add(`<path d="${sq(40, 30, 12)}" fill="${c.squares[3]}" stroke="${c.squares[3]}" stroke-width="2" stroke-linejoin="round"/>`);
    this.add(this.text(64, 43, label, { size: 22, weight: 700 }));
    if (right) this.add(this.text(this.w - 40, 43, right, { size: 17, fill: c.sub, anchor: 'end' }));
  }
  sampleBadge(x, y) {
    if (!SAMPLE) return;
    const label = 'Sample data'; const w = label.length * 14 * CW + 20;
    this.add(`<g><rect x="${r2(x - w)}" y="${y}" width="${r2(w)}" height="24" rx="6" fill="none" stroke="${this.c.squares[3]}" stroke-dasharray="3 3"/>${this.text(x - w / 2, y + 16.5, label, { size: 14, fill: this.c.squares[3], anchor: 'middle' })}</g>`);
  }
  async svg(alt) {
    const c = this.c;
    let fonts = '';
    for (const wt of [400, 700]) {
      const txt = [...this.chars[wt]].join('');
      if (!txt) continue;
      const sub = await subsetFont(FONT[wt], txt, { targetFormat: 'woff2' });
      fonts += `@font-face{font-family:JBM;font-weight:${wt};src:url(data:font/woff2;base64,${sub.toString('base64')}) format('woff2')}`;
    }
    const css = `${fonts}text{font-family:JBM,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre}${this.baseRules ?? ''}`
      + `@media (prefers-reduced-motion:no-preference){${[...this.kf.values()].join('')}${this.rules.join('')}}`;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${this.w}" height="${this.h}" viewBox="0 0 ${this.w} ${this.h}" role="img" aria-label="${esc(alt)}">`
      + `<title>${esc(alt)}</title><style>${css}</style>`
      + `<rect x="1" y="1" width="${this.w - 2}" height="${this.h - 2}" rx="14" fill="${c.card}" stroke="${c.border}" stroke-width="2"/>`
      + this.parts.join('') + '</svg>';
  }
}
const D = (s) => `animation-delay:${r2(s)}s`;

// ---------------------------------------------------------------- 5x7 pixel font
const GLYPHS = {
  A: '01110 10001 10001 11111 10001 10001 10001', B: '11110 10001 10001 11110 10001 10001 11110',
  C: '01110 10001 10000 10000 10000 10001 01110', D: '11110 10001 10001 10001 10001 10001 11110',
  E: '11111 10000 10000 11110 10000 10000 11111', F: '11111 10000 10000 11110 10000 10000 10000',
  G: '01110 10001 10000 10111 10001 10001 01111', H: '10001 10001 10001 11111 10001 10001 10001',
  I: '01110 00100 00100 00100 00100 00100 01110', J: '00111 00010 00010 00010 00010 10010 01100',
  K: '10001 10010 10100 11000 10100 10010 10001', L: '10000 10000 10000 10000 10000 10000 11111',
  M: '10001 11011 10101 10101 10001 10001 10001', N: '10001 10001 11001 10101 10011 10001 10001',
  O: '01110 10001 10001 10001 10001 10001 01110', P: '11110 10001 10001 11110 10000 10000 10000',
  Q: '01110 10001 10001 10001 10101 10010 01101', R: '11110 10001 10001 11110 10100 10010 10001',
  S: '01111 10000 10000 01110 00001 00001 11110', T: '11111 00100 00100 00100 00100 00100 00100',
  U: '10001 10001 10001 10001 10001 10001 01110', V: '10001 10001 10001 10001 10001 01010 00100',
  W: '10001 10001 10001 10101 10101 10101 01010', X: '10001 10001 01010 00100 01010 10001 10001',
  Y: '10001 10001 01010 00100 00100 00100 00100', Z: '11111 00001 00010 00100 01000 10000 11111',
  0: '01110 10001 10011 10101 11001 10001 01110', 1: '00100 01100 00100 00100 00100 00100 01110',
  2: '01110 10001 00001 00010 00100 01000 11111', 3: '11110 00001 00001 01110 00001 00001 11110',
  4: '00010 00110 01010 10010 11111 00010 00010', 5: '11111 10000 11110 00001 00001 10001 01110',
  6: '00110 01000 10000 11110 10001 10001 01110', 7: '11111 00001 00010 00100 01000 01000 01000',
  8: '01110 10001 10001 01110 10001 10001 01110', 9: '01110 10001 10001 01111 00001 00010 01100',
  ' ': '00000 00000 00000 00000 00000 00000 00000',
};

// ---------------------------------------------------------------- avatar
async function loadAvatar() {
  const file = AVATAR_FILE;
  if (!file || !existsSync(file)) return null;
  const G = cfg.avatar?.grid ?? 40; const N = G * 2;
  const src = await sharp(file).rotate().toBuffer();
  const meta = await sharp(src).metadata();
  let img = sharp(src);
  const crop = cfg.avatar?.crop; // { "x": 0.2, "y": 0.05, "size": 0.6 } as fractions of the photo
  if (crop) {
    const side = Math.round(Math.min(meta.width, meta.height) * crop.size);
    img = sharp(await img.extract({ left: Math.round(meta.width * crop.x), top: Math.round(meta.height * crop.y), width: side, height: side }).blur(1.2).toBuffer()).resize(N, N);
  } else {
    img = sharp(await img.blur(0.8).toBuffer()).resize(N, N, { fit: 'cover', position: sharp.strategy.attention });
  }
  const { data: px } = await img.removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (x, y) => { const i = (y * N + x) * 3; return [px[i], px[i + 1], px[i + 2]]; };
  // background = whatever touches the edge and looks like the edge colour
  const edge = [];
  for (let i = 0; i < N; i++) edge.push(at(i, 0), at(0, i), at(N - 1, i));
  const med = [0, 1, 2].map((k) => edge.map((e) => e[k]).sort((a, b) => a - b)[edge.length >> 1]);
  const close = (p) => Math.hypot(p[0] - med[0], p[1] - med[1], p[2] - med[2]) < 42;
  const bg = new Uint8Array(N * N);
  const stack = [];
  if (cfg.avatar?.mask === 'circle') {
    // round badge/logo: everything outside the circle is background
    const r = (N / 2) * (cfg.avatar.maskScale ?? 0.98);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (Math.hypot(x + 0.5 - N / 2, y + 0.5 - N / 2) > r) bg[y * N + x] = 1;
  } else for (let i = 0; i < N; i++) stack.push([i, 0], [0, i], [N - 1, i]);
  while (stack.length) {
    const [x, y] = stack.pop();
    if (x < 0 || y < 0 || x >= N || y >= N || bg[y * N + x] || !close(at(x, y))) continue;
    bg[y * N + x] = 1;
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  const cells = [];
  for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
    let nb = 0, L = 0, n = 0;
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
      const X = x * 2 + dx, Y = y * 2 + dy;
      if (bg[Y * N + X]) nb++; else { const p = at(X, Y); L += 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]; n++; }
    }
    cells.push(nb >= 3 ? null : L / n / 255);
  }
  const vals = cells.filter((v) => v != null).sort((a, b) => a - b);
  const lo = vals[Math.floor(vals.length * 0.03)] ?? 0, hi = vals[Math.floor(vals.length * 0.97)] ?? 1;
  const gamma = cfg.avatar?.gamma ?? 1;
  return cells.map((v) => v == null ? null : Math.min(1, Math.max(0, (v - lo) / (hi - lo || 1))) ** gamma);
}
function emblem() {
  // original pixel emblem: a shield with a terminal prompt, used when there is no photo
  const cells = Array(1600).fill(null);
  const set = (x, y, v) => { if (x >= 0 && y >= 0 && x < 40 && y < 40) cells[y * 40 + x] = v; };
  const half = (y) => y < 4 ? -1 : y <= 21 ? 15.5 : 15.5 * Math.sqrt(Math.max(0, 1 - ((y - 21) / 16) ** 2));
  for (let y = 3; y < 38; y++) {
    const hw = half(y) - (y === 4 ? Math.abs(0) : 0);
    for (let x = 0; x < 40; x++) {
      const dx = Math.abs(x - 19.5);
      if (dx > hw) continue;
      const edge = hw - dx < 2 || y < 6 || half(y + 2) < dx;
      set(x, y, edge ? 0.92 : (y < 20 ? 0.42 : 0.3));
    }
  }
  const gt = ['10000', '01000', '00100', '00010', '00100', '01000', '10000'];
  gt.forEach((row, ry) => [...row].forEach((b, rx) => { if (b === '1') for (let a = 0; a < 2; a++) for (let c = 0; c < 2; c++) set(9 + rx * 2 + a, 11 + ry * 2 + c, 1); }));
  for (let x = 21; x < 30; x++) for (let y = 23; y < 25; y++) set(x, y, 1);
  return cells;
}
const AVATAR_FILE = cfg.avatar?.file ? path.join(ROOT, cfg.avatar.file) : null;
const HAVE_PHOTO = !!AVATAR_FILE && existsSync(AVATAR_FILE);
const avatarCells = (HAVE_PHOTO ? await loadAvatar() : null) ?? emblem();
const AG = Math.round(Math.sqrt(avatarCells.length));

// ---------------------------------------------------------------- 1. header
function cardHeader(mode) {
  const k = new Card('header', FULL, 420, mode);
  const c = k.c; const S = c.squares;
  const top = mix(S[4], c.text, 0.45);
  const ramp = [S[0], S[1], mix(S[1], S[2], 0.5), S[2], S[3], S[4], top]; // 7 shades
  // avatar: 40x40 squares in a 340px box
  const box = 372, ax = 30, ay = (420 - box) / 2, cell = box / AG, s = cell * 0.74;
  k.anim('av', { hidden: 'opacity:0;transform:scale(.3)', shown: 'opacity:1;transform:scale(1)', inA: 0.1, inB: 0.5 });
  const byDiag = new Map();
  avatarCells.forEach((v, i) => {
    const x = i % AG, y = Math.floor(i / AG);
    const shade = v == null ? 0 : 1 + Math.round((mode === 'light' && HAVE_PHOTO && cfg.avatar?.invertLight !== false ? 1 - v : v) * 5);
    const g = byDiag.get(x + y) ?? new Map(); byDiag.set(x + y, g);
    g.set(shade, (g.get(shade) ?? '') + sq(ax + x * cell + 1, ay + y * cell + 1, s));
  });
  for (const [dg, g] of [...byDiag].sort((a, b) => a[0] - b[0])) {
    k.add(`<g class="av" style="${D((dg / (2 * AG - 2)) * 1.8)}">`);
    for (const [shade, d] of g) k.add(`<path d="${d}" fill="${ramp[shade]}" stroke="${ramp[shade]}" stroke-width="${r2(cell * 0.19)}" stroke-linejoin="round"/>`);
    k.add('</g>');
  }

  // name: a contribution graph that turns into letters
  const name = String(cfg.name).toUpperCase().slice(0, 8);
  const nameCols = name.length * 6 - 1;
  const cols = Math.max(41, nameCols + 6), rows = 9;
  const gx0 = 420, gw = 820, gcell = Math.floor(gw / cols), gs = gcell - 4, gy0 = 46;
  const off = Math.floor((cols - nameCols) / 2);
  const on = new Set();
  [...name].forEach((ch, li) => {
    const rowsBits = (GLYPHS[ch] ?? GLYPHS[' ']).split(' ');
    rowsBits.forEach((bits, ry) => [...bits].forEach((b, rx) => { if (b === '1') on.add(`${off + li * 6 + rx},${ry + 1}`); }));
  });
  const rnd = seeded(cfg.username + ':header');
  let empty = '';
  const randCols = [], nameColsD = [];
  for (let x = 0; x < cols; x++) {
    const byLvl = ['', '', '', '', '']; let nm = '';
    for (let y = 0; y < rows; y++) {
      const d = sq(gx0 + x * gcell + 2, gy0 + y * gcell + 2, gs);
      empty += d;
      const r = rnd(); const lvl = r < 0.45 ? 0 : r < 0.7 ? 1 : r < 0.85 ? 2 : r < 0.95 ? 3 : 4;
      if (lvl) byLvl[lvl] += d;
      if (on.has(`${x},${y}`)) nm += d;
    }
    randCols.push(byLvl); nameColsD.push(nm);
  }
  k.add(`<path d="${empty}" fill="${S[0]}" stroke="${S[0]}" stroke-width="2" stroke-linejoin="round"/>`);
  k.anim('rg', { hidden: 'opacity:0', shown: 'opacity:1', inA: 0.2, inB: 0.45, outA: 3.0, outB: 3.6, base: 'opacity:0' });
  randCols.forEach((byLvl, x) => {
    const parts = byLvl.map((d, l) => d ? `<path d="${d}" fill="${S[l]}" stroke="${S[l]}" stroke-width="2" stroke-linejoin="round"/>` : '').join('');
    if (parts) k.add(`<g class="rg" style="${D(x * 0.025)}">${parts}</g>`);
  });
  k.anim('nm', { hidden: 'opacity:0;transform:scale(.4)', shown: 'opacity:1;transform:scale(1)', inA: 2.9, inB: 3.3 });
  nameColsD.forEach((d, x) => {
    if (d) k.add(`<path class="nm" style="${D((x - off) * 0.045)}" d="${d}" fill="${S[3]}" stroke="${S[3]}" stroke-width="2" stroke-linejoin="round"/>`);
  });
  // soft light sweeping across the lit squares
  const nameD = nameColsD.join('');
  const sw = gcell * 8;
  k.add(`<defs><clipPath id="nmclip-${mode}"><path d="${nameD}"/></clipPath><linearGradient id="sweep-${mode}" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity="${mode === 'dark' ? 0.55 : 0.6}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>`);
  k.anim('sw', { hidden: 'transform:translateX(0)', shown: `transform:translateX(${gx0 + gw - (gx0 + off * gcell) + sw}px)`, inA: 4.6, inB: 6.4, outA: null, ease: 'ease-in-out', base: 'opacity:0' });
  k.rules.push('.sw{opacity:1}');
  k.add(`<g clip-path="url(#nmclip-${mode})"><rect class="sw" x="${gx0 + off * gcell - sw}" y="${gy0}" width="${sw}" height="${rows * gcell}" fill="url(#sweep-${mode})"/></g>`);

  // role, location, handle
  k.anim('tx', { hidden: 'opacity:0;transform:translateY(8px)', shown: 'opacity:1;transform:translateY(0)', inA: 1.0, inB: 1.5 });
  const ty = gy0 + rows * gcell + 56;
  k.add(k.text(gx0 + 4, ty, cfg.role, { size: 26, weight: 700, cls: 'tx' }));
  k.add(k.text(gx0 + 4, ty + 40, `${cfg.location}`, { size: 19, fill: c.sub, cls: 'tx', style: D(0.15) }));
  k.add(k.text(gx0 + 4, ty + 76, `github.com/${cfg.username}${cfg.alias ? '  ·  aka ' + cfg.alias : ''}`, { size: 17, fill: S[3], cls: 'tx', style: D(0.3) }));
  return k.svg(`${cfg.name}: ${cfg.role}, ${cfg.location}`);
}

// ---------------------------------------------------------------- 2. about (git log)
function cardAbout(mode) {
  const items = cfg.about;
  const lh = 50; const top = 108;
  const k = new Card('about', FULL, top + (items.length - 1) * lh + 42, mode);
  const c = k.c; const S = c.squares;
  k.header('about', '$ git log --graph --oneline whoami');
  k.add(`<line x1="40" y1="64" x2="${FULL - 40}" y2="64" stroke="${c.border}" stroke-width="2"/>`);
  const gx = 62;
  const len = (items.length - 1) * lh + 10;
  k.anim('br', { hidden: `stroke-dashoffset:${len}`, shown: 'stroke-dashoffset:0', inA: 0.2, inB: 0.2 + items.length * 0.35, ease: 'linear', origin: 'top' });
  k.add(`<line class="br" x1="${gx}" y1="${top - 12}" x2="${gx}" y2="${top - 12 + len}" stroke="${S[2]}" stroke-width="3" stroke-dasharray="${len}" stroke-linecap="round"/>`);
  k.anim('cm', { hidden: 'opacity:0;transform:translateX(-14px)', shown: 'opacity:1;transform:translateX(0)', inA: 0.2, inB: 0.55 });
  k.anim('dt', { hidden: 'opacity:0;transform:scale(0)', shown: 'opacity:1;transform:scale(1)', inA: 0.2, inB: 0.45 });
  items.forEach((it, i) => {
    const y = top + i * lh; const d = i * 0.35;
    const hash = crypto.createHash('sha1').update(it.message + it.date).digest('hex').slice(0, 7);
    k.add(`<path class="dt" style="${D(d)}" d="${sq(gx - 8, y - 20, 16)}" fill="${i === 0 ? S[4] : S[3]}" stroke="${i === 0 ? S[4] : S[3]}" stroke-width="2" stroke-linejoin="round"/>`);
    let x = gx + 34;
    const parts = [k.text(x, y - 6, hash, { size: 19, fill: S[3] })];
    x += 8 * 19 * CW + 6;
    if (i === 0) {
      const head = '(HEAD -> main)';
      parts.push(k.text(x, y - 6, head, { size: 19, weight: 700, fill: S[4] }));
      x += (head.length + 1) * 19 * CW;
    }
    parts.push(k.text(x, y - 6, it.message, { size: 19, weight: i === 0 ? 700 : 400 }));
    parts.push(k.text(FULL - 40, y - 6, it.date, { size: 18, fill: c.sub, anchor: 'end' }));
    k.add(`<g class="cm" style="${D(d + 0.05)}">${parts.join('')}</g>`);
  });
  return k.svg(`About: ${items.map((i) => `${i.message} (${i.date})`).join('; ')}`);
}

// ---------------------------------------------------------------- 3. stack
async function cardStack(mode) {
  const items = cfg.stack.slice(0, 16);
  const per = 8, gap = 16, tw = (FULL - 80 - gap * (per - 1)) / per, th = 112;
  const rows = Math.ceil(items.length / per);
  const k = new Card('stack', FULL, 84 + rows * th + (rows - 1) * gap + 32, mode);
  const c = k.c; const S = c.squares;
  k.header('stack', `${items.length} tools`);
  k.anim('tl', { hidden: 'opacity:0;transform:perspective(400px) rotateY(90deg)', shown: 'opacity:1;transform:perspective(400px) rotateY(0deg)', inA: 0.2, inB: 0.65 });
  for (const [i, it] of items.entries()) {
    const col = i % per, row = Math.floor(i / per);
    const x = 40 + col * (tw + gap), y = 72 + row * (th + gap);
    const ic = await iconPath(it.icon);
    const fs_ = it.name.length > 10 ? 15 : 17;
    k.add(`<g class="tl" style="${D(i * 0.1)}"><rect x="${r2(x)}" y="${y}" width="${r2(tw)}" height="${th}" rx="10" fill="${S[0]}" stroke="${c.border}"/>`
      + drawIcon(ic, x + tw / 2 - 20, y + 16, 40, c.text)
      + k.text(x + tw / 2, y + th - 18, it.name, { size: fs_, anchor: 'middle', fill: c.text })
      + `<path d="${sq(x + tw - 16, y + 8, 6)}" fill="${S[3]}" stroke="${S[3]}" stroke-linejoin="round"/></g>`);
  }
  return k.svg(`Stack: ${items.map((i) => i.name).join(', ')}`);
}

// ---------------------------------------------------------------- 4. stats
function cardStats(mode) {
  const k = new Card('stats', HALF, 380, mode);
  const c = k.c; const S = c.squares;
  k.header('stats');
  k.sampleBadge(HALF - 40, 26);
  const st = data.stats;
  const items = [['commits', st.commits], ['PRs', st.prs], ['issues', st.issues], ['stars', st.stars], ['repos', st.repos]];
  const slot = (HALF - 80) / items.length, bw = 64, bh = 15, bg = 4, base = 318;
  k.anim('bk', { hidden: 'opacity:0;transform:translateY(-60px)', shown: 'opacity:1;transform:translateY(0)', inA: 0.2, inB: 0.55, ease: 'cubic-bezier(.3,1.4,.6,1)' });
  k.anim('nu', { hidden: 'opacity:0', shown: 'opacity:1', inA: 0.2, inB: 0.5 });
  k.add(`<line x1="40" y1="${base + 2}" x2="${HALF - 40}" y2="${base + 2}" stroke="${c.border}" stroke-width="2"/>`);
  items.forEach(([label, n], i) => {
    const blocks = Math.min(11, 1 + Math.floor(Math.log2(n + 1)));
    const cx = 40 + slot * i + slot / 2;
    for (let b = 0; b < blocks; b++) {
      const y = base - (b + 1) * (bh + bg) + bg;
      const lvl = Math.min(4, 1 + Math.floor((b / 11) * 4));
      k.add(`<rect class="bk" style="${D(i * 0.18 + b * 0.09)}" x="${r2(cx - bw / 2)}" y="${y}" width="${bw}" height="${bh}" rx="3" fill="${S[lvl]}"/>`);
    }
    const topY = base - blocks * (bh + bg) + bg;
    k.add(k.text(cx, topY - 12, fmt(n), { size: 22, weight: 700, anchor: 'middle', cls: 'nu', style: D(i * 0.18 + blocks * 0.09 + 0.2) }));
    k.add(k.text(cx, base + 30, label, { size: 17, fill: c.sub, anchor: 'middle' }));
  });
  k.add(k.text(HALF - 40, 368, 'commits: last 12 months · log scale', { size: 13, fill: c.sub, anchor: 'end' }));
  return k.svg(`GitHub stats: ${items.map(([l, n]) => `${n} ${l}`).join(', ')}${SAMPLE ? ' (sample data)' : ''}`);
}

// ---------------------------------------------------------------- 5. languages
function cardLanguages(mode) {
  const k = new Card('languages', HALF, 380, mode);
  const c = k.c; const S = c.squares;
  k.header('languages');
  k.sampleBadge(HALF - 40, 26);
  const langs = data.languages.filter((l) => l.bytes > 0);
  const total = langs.reduce((s, l) => s + l.bytes, 0) || 1;
  const top = langs.slice(0, 4).map((l) => ({ name: l.name, v: (l.bytes / total) * 100 }));
  const rest = 100 - top.reduce((s, l) => s + l.v, 0);
  if (rest > 0.5) top.push({ name: 'Other', v: rest });
  // largest remainder so the squares add up to exactly 100
  const fl = top.map((l) => Math.floor(l.v)); let left = 100 - fl.reduce((a, b) => a + b, 0);
  top.map((l, i) => [l.v - fl[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0) { fl[i]++; left--; } });
  const colors = [S[4], S[3], S[2], S[1], mix(c.sub, c.card, 0.4)];
  const cell = 24, s = 19, gx = 40, gy = 80;
  k.anim('lq', { hidden: 'opacity:0;transform:scale(0)', shown: 'opacity:1;transform:scale(1)', inA: 0.2, inB: 0.45 });
  let idx = 0;
  fl.forEach((n, li) => {
    for (let j = 0; j < n; j++, idx++) {
      const x = idx % 10, y = Math.floor(idx / 10);
      k.add(`<path class="lq" style="${D(idx * 0.022)}" d="${sq(gx + x * cell + 1, gy + y * cell + 1, s)}" fill="${colors[li]}" stroke="${colors[li]}" stroke-width="2" stroke-linejoin="round"/>`);
    }
  });
  k.anim('lg', { hidden: 'opacity:0;transform:translateX(10px)', shown: 'opacity:1;transform:translateX(0)', inA: 0.4, inB: 0.8 });
  top.forEach((l, i) => {
    const y = 104 + i * 46;
    k.add(`<g class="lg" style="${D(i * 0.15)}"><path d="${sq(320, y - 15, 16)}" fill="${colors[i]}" stroke="${colors[i]}" stroke-width="2" stroke-linejoin="round"/>`
      + k.text(348, y, l.name, { size: 19 }) + k.text(HALF - 40, y, `${fl[i]}%`, { size: 19, weight: 700, anchor: 'end' }) + '</g>');
  });
  k.add(k.text(HALF - 40, 368, '1 square = 1% of code', { size: 13, fill: c.sub, anchor: 'end' }));
  return k.svg(`Languages: ${top.map((l, i) => `${l.name} ${fl[i]}%`).join(', ')}${SAMPLE ? ' (sample data)' : ''}`);
}

// ---------------------------------------------------------------- 6. streak
function streaks(cal) {
  let longest = { len: 0, start: null, end: null }, cur = 0, curStart = null;
  cal.forEach((d) => {
    if (d.count > 0) { if (!cur) curStart = d.date; cur++; if (cur > longest.len) longest = { len: cur, start: curStart, end: d.date }; } else cur = 0;
  });
  // current streak: counting back from today (a quiet today doesn't break it yet)
  let i = cal.length - 1; if (i >= 0 && cal[i].count === 0) i--;
  let current = 0, cs = null, ce = i >= 0 ? cal[i].date : null;
  for (; i >= 0 && cal[i].count > 0; i--) { current++; cs = cal[i].date; }
  return { longest, current: { len: current, start: cs, end: current ? ce : null } };
}
function cardStreak(mode) {
  const k = new Card('streak', FULL, 316, mode);
  const c = k.c; const S = c.squares;
  const cal = data.calendar;
  const { longest, current } = streaks(cal);
  k.header('streak', '');
  k.sampleBadge(FULL - 40, 26);
  const cell = 17, s = 13, gx = 40, gy = 96;
  const first = new Date(cal[0].date + 'T00:00:00Z');
  const pad = first.getUTCDay();
  const max = Math.max(1, ...cal.map((d) => d.count));
  const lvl = (n) => n === 0 ? 0 : Math.min(4, 1 + Math.floor((n / max) * 3.999));
  const byWeek = new Map();
  const pos = cal.map((d, i) => { const j = i + pad; return { x: Math.floor(j / 7), y: j % 7 }; });
  cal.forEach((d, i) => {
    const { x, y } = pos[i];
    const g = byWeek.get(x) ?? ['', '', '', '', '']; byWeek.set(x, g);
    g[lvl(d.count)] += sq(gx + x * cell + 1, gy + y * cell + 1, s);
  });
  k.anim('wk', { hidden: 'opacity:0', shown: 'opacity:1', inA: 0.2, inB: 0.4 });
  for (const [x, g] of byWeek) {
    k.add(`<g class="wk" style="${D(x * 0.02)}">${g.map((d, l) => d ? `<path d="${d}" fill="${S[l]}" stroke="${S[l]}" stroke-width="2" stroke-linejoin="round"/>` : '').join('')}</g>`);
  }
  // month labels
  let lastM = -1;
  cal.forEach((d, i) => {
    const m = new Date(d.date + 'T00:00:00Z').getUTCMonth();
    if (m !== lastM && pos[i].y === 0 && pos[i].x < 52) { k.add(k.text(gx + pos[i].x * cell, gy - 10, ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m], { size: 14, fill: c.sub })); lastM = m; }
  });
  // spotlight: dim the year, then light the longest streak day by day
  const weeks = Math.max(...pos.map((p) => p.x)) + 1;
  k.anim('dim', { hidden: 'opacity:0', shown: 'opacity:.62', inA: 2.4, inB: 2.9, outA: 11.0, outB: 11.4, base: 'opacity:.62' });
  k.add(`<rect class="dim" x="${gx - 4}" y="${gy - 4}" width="${weeks * cell + 6}" height="${7 * cell + 6}" fill="${c.card}"/>`);
  if (longest.len) {
    const si = cal.findIndex((d) => d.date === longest.start);
    const step = Math.min(0.12, 4 / longest.len);
    k.anim('lit', { hidden: 'opacity:0;transform:scale(.2)', shown: 'opacity:1;transform:scale(1)', inA: 3.0, inB: 3.25, outA: 11.0, outB: 11.4 });
    for (let j = 0; j < longest.len; j++) {
      const { x, y } = pos[si + j];
      k.add(`<path class="lit" style="${D(j * step)}" d="${sq(gx + x * cell + 1, gy + y * cell + 1, s)}" fill="${S[4]}" stroke="${mode === 'dark' ? S[4] : S[3]}" stroke-width="2.5" stroke-linejoin="round"/>`);
    }
  }
  // numbers
  const px = gx + weeks * cell + 36;
  const dfmt = (s) => s ? new Date(s + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '–';
  const blocks = [
    ['contributions', fmt(data.totalContributions), 'in the last year'],
    ['current streak', `${current.len} days`, current.len ? `${dfmt(current.start)} – ${dfmt(current.end)}` : 'start one today'],
    ['longest streak', `${longest.len} days`, longest.len ? `${dfmt(longest.start)} – ${dfmt(longest.end)}` : '–'],
  ];
  k.anim('sn', { hidden: 'opacity:0;transform:translateY(8px)', shown: 'opacity:1;transform:translateY(0)', inA: 0.8, inB: 1.2 });
  blocks.forEach(([label, big, small], i) => {
    const y = 76 + i * 80;
    k.add(`<g class="sn" style="${D(i * 0.25)}">${k.text(px, y, label, { size: 15, fill: c.sub })}${k.text(px, y + 30, big, { size: 28, weight: 700, fill: i === 2 ? S[3] : c.text })}${k.text(px, y + 51, small, { size: 13, fill: c.sub })}</g>`);
  });
  return k.svg(`Contributions: ${data.totalContributions} in the last year, current streak ${current.len} days, longest streak ${longest.len} days${SAMPLE ? ' (sample data)' : ''}`);
}

// ---------------------------------------------------------------- 7. projects
function cardProjectsHead(mode) {
  const k = new Card('projects', FULL, 96, mode);
  const c = k.c; const S = c.squares;
  k.header('projects', `github.com/${cfg.username}?tab=repositories`);
  k.anim('pr', { hidden: 'opacity:0;transform:scale(0)', shown: 'opacity:1;transform:scale(1)', inA: 0.2, inB: 0.4 });
  const n = 72, cell = (FULL - 80) / n;
  for (let i = 0; i < n; i++) {
    const l = [1, 2, 3, 4, 3, 2][i % 6];
    k.add(`<path class="pr" style="${D(i * 0.02)}" d="${sq(40 + i * cell + 2, 64, cell - 6)}" fill="${S[l]}" stroke="${S[l]}" stroke-width="2" stroke-linejoin="round"/>`);
  }
  return k.svg('Projects');
}
function cardProject(mode, p, i) {
  const k = new Card(`project-${i + 1}`, HALF, 210, mode);
  const c = k.c; const S = c.squares;
  const lang = data.repos?.[p.repo]?.language ?? p.language;
  k.anim('pi', { hidden: 'opacity:0;transform:translateY(10px)', shown: 'opacity:1;transform:translateY(0)', inA: 0.3, inB: 0.75 });
  k.anim('pc', { hidden: 'opacity:0;transform:scale(0)', shown: 'opacity:1;transform:scale(1)', inA: 0.15, inB: 0.4 });
  // corner squares
  [[0, 0, 4], [1, 0, 3], [2, 0, 2], [1, 1, 2], [2, 1, 1], [2, 2, 1]].forEach(([x, y, l], j) =>
    k.add(`<path class="pc" style="${D(j * 0.08)}" d="${sq(HALF - 92 + x * 18, 26 + y * 18, 12)}" fill="${S[l]}" stroke="${S[l]}" stroke-width="2" stroke-linejoin="round"/>`));
  k.add(`<g class="pi">${k.text(40, 58, p.repo, { size: 24, weight: 700 })}</g>`);
  wrap(p.description, 48).slice(0, 3).forEach((ln, j) => k.add(k.text(40, 96 + j * 25, ln, { size: 18, fill: c.sub, cls: 'pi', style: D(0.12 + j * 0.06) })));
  let x = 40; const y = 178;
  const bits = [];
  if (lang) {
    bits.push(`<path d="${sq(x, y - 12, 12)}" fill="${S[3]}" stroke="${S[3]}" stroke-width="2" stroke-linejoin="round"/>`, k.text(x + 20, y, lang, { size: 17 }));
    x += 20 + lang.length * 17 * CW + 18;
  }
  for (const t of p.tags.slice(0, 3)) {
    const w = t.length * 15 * CW + 20;
    if (x + w > HALF - 30) break;
    bits.push(`<rect x="${r2(x)}" y="${y - 18}" width="${r2(w)}" height="24" rx="12" fill="${S[0]}" stroke="${c.border}"/>`, k.text(x + w / 2, y - 1, t, { size: 15, anchor: 'middle', fill: c.sub }));
    x += w + 8;
  }
  k.add(`<g class="pi" style="${D(0.35)}">${bits.join('')}</g>`);
  return k.svg(`${p.repo}: ${p.description}`);
}

// ---------------------------------------------------------------- 8. links
async function cardLink(mode, l, i) {
  const k = new Card(`link-${i + 1}`, 300, 84, mode);
  const c = k.c; const S = c.squares;
  const ic = await iconPath(l.icon);
  k.anim('li', { hidden: 'opacity:0;transform:scale(.3)', shown: 'opacity:1;transform:scale(1)', inA: 0.2, inB: 0.55 });
  k.anim('lt', { hidden: 'opacity:0;transform:translateX(-8px)', shown: 'opacity:1;transform:translateX(0)', inA: 0.4, inB: 0.8 });
  k.add(`<g class="li" style="${D(i * 0.15)}">${drawIcon(ic, 30, 26, 32, S[3])}</g>`);
  k.add(k.text(80, 50, l.label, { size: 22, weight: 700, cls: 'lt', style: D(i * 0.15) }));
  k.add(k.text(284, 50, '->', { size: 18, fill: c.sub, anchor: 'end', cls: 'lt', style: D(i * 0.15 + 0.2) }));
  return k.svg(l.label);
}

// ---------------------------------------------------------------- 9. footer
function cardFooter(mode) {
  const k = new Card('footer', FULL, 210, mode);
  const c = k.c; const S = c.squares;
  const cmd = '$ git push origin main'; const size = 22; const cw = size * CW;
  k.add(k.text(40, 62, cmd, { size, weight: 700 }));
  // typing: a cover slides off the command one character at a time
  k.anim('ty', { hidden: 'transform:translateX(0)', shown: `transform:translateX(${r2(cmd.length * cw)}px)`, inA: 0.3, inB: 0.3 + cmd.length * 0.06, outA: 11.3, outB: 11.4, ease: `steps(${cmd.length})`, base: 'opacity:0' });
  k.rules.push('.ty{opacity:1}');
  k.add(`<rect class="ty" x="38" y="36" width="${r2(cmd.length * cw + 6)}" height="36" fill="${c.card}"/>`);
  k.anim('f1', { hidden: 'opacity:0', shown: 'opacity:1', inA: 1.9, inB: 2.1 });
  k.add(k.text(40, 98, 'Enumerating objects: done.  Writing objects: 100%', { size: 17, fill: c.sub, cls: 'f1' }));
  const n = 48, cell = (FULL - 80 - 90) / n;
  k.add(`<path d="${Array.from({ length: n }, (_, i) => sq(40 + i * cell + 1, 118, cell - 5)).join('')}" fill="${S[0]}" stroke="${S[0]}" stroke-width="2" stroke-linejoin="round"/>`);
  k.anim('pb', { hidden: 'opacity:0;transform:scale(.2)', shown: 'opacity:1;transform:scale(1)', inA: 2.2, inB: 2.35 });
  for (let i = 0; i < n; i++) {
    const l = 1 + Math.min(3, Math.floor((i / n) * 4));
    k.add(`<path class="pb" style="${D(i * 0.045)}" d="${sq(40 + i * cell + 1, 118, cell - 5)}" fill="${S[l]}" stroke="${S[l]}" stroke-width="2" stroke-linejoin="round"/>`);
  }
  k.anim('f2', { hidden: 'opacity:0', shown: 'opacity:1', inA: 4.4, inB: 4.6 });
  k.add(k.text(FULL - 40, 134, '100%', { size: 16, weight: 700, anchor: 'end', cls: 'f2' }));
  k.anim('f3', { hidden: 'opacity:0;transform:translateY(6px)', shown: 'opacity:1;transform:translateY(0)', inA: 4.6, inB: 5.0 });
  k.add(k.text(40, 182, 'Everything up-to-date', { size: 20, weight: 700, fill: S[3], cls: 'f3' }));
  k.anim('cu', { hidden: 'opacity:1', shown: 'opacity:0', inA: 5.4, inB: 5.41, outA: 5.9, outB: 5.91 });
  k.add(`<rect class="cu" x="${40 + 22 * 20 * CW + 8}" y="166" width="11" height="20" fill="${S[3]}"/>`);
  return k.svg('git push origin main: Everything up-to-date');
}

// ---------------------------------------------------------------- write everything
await fs.rm(OUT, { recursive: true, force: true });
await fs.mkdir(OUT, { recursive: true });
const written = [];
async function put(name, mode, svgPromise) {
  const f = `${name}-${mode}.svg`;
  await fs.writeFile(path.join(OUT, f), await svgPromise);
  written.push(f);
}
for (const mode of ['light', 'dark']) {
  await put('header', mode, cardHeader(mode));
  await put('about', mode, cardAbout(mode));
  await put('stack', mode, cardStack(mode));
  await put('stats', mode, cardStats(mode));
  await put('languages', mode, cardLanguages(mode));
  await put('streak', mode, cardStreak(mode));
  await put('projects', mode, cardProjectsHead(mode));
  for (const [i, p] of cfg.projects.slice(0, 4).entries()) await put(`project-${i + 1}`, mode, cardProject(mode, p, i));
  for (const [i, l] of cfg.links.slice(0, 4).entries()) await put(`link-${i + 1}`, mode, cardLink(mode, l, i));
  await put('footer', mode, cardFooter(mode));
}

// ---------------------------------------------------------------- README.md
const pic = (name, alt, width) => `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${name}-dark.svg"><source media="(prefers-color-scheme: light)" srcset="profile/cards/${name}-light.svg"><img src="profile/cards/${name}-light.svg" width="${width}" alt="${esc(alt)}"></picture>`;
const projects = cfg.projects.slice(0, 4);
const links = cfg.links.slice(0, 4);
const readme = `<!-- Generated by profile/render.mjs. Edit profile/config.json instead, then push. -->
<div align="center">

${pic('header', `${cfg.name}: ${cfg.role}, ${cfg.location}`, '100%')}

${pic('about', 'About me, as a git log', '100%')}

${pic('stack', `Stack: ${cfg.stack.map((s) => s.name).join(', ')}`, '100%')}

${pic('stats', 'GitHub stats', '49%')} ${pic('languages', 'Top languages', '49%')}

${pic('streak', 'Contribution streak', '100%')}

${pic('projects', 'Projects', '100%')}

${projects.map((p, i) => `<a href="${p.url}">${pic(`project-${i + 1}`, `${p.repo}: ${p.description}`, '49%')}</a>`).reduce((acc, s, i) => acc + s + (i % 2 ? '\n\n' : ' '), '')}${links.map((l, i) => `<a href="${l.url}">${pic(`link-${i + 1}`, l.label, '23%')}</a>`).join(' ')}

${pic('footer', 'git push origin main: Everything up-to-date', '100%')}

</div>
`;
await fs.writeFile(path.join(REPO, 'README.md'), readme);

// ---------------------------------------------------------------- local preview
const prevRows = (mode) => {
  const img = (n, w) => `<img src="../cards/${n}-${mode}.svg" style="width:${w}">`;
  return [img('header', '100%'), img('about', '100%'), img('stack', '100%'),
    `<div class="row">${img('stats', '49%')}${img('languages', '49%')}</div>`, img('streak', '100%'), img('projects', '100%'),
    `<div class="row">${img('project-1', '49%')}${img('project-2', '49%')}</div>`, `<div class="row">${img('project-3', '49%')}${img('project-4', '49%')}</div>`,
    `<div class="row">${[1, 2, 3, 4].map((i) => img(`link-${i}`, '23%')).join('')}</div>`, img('footer', '100%')].join('\n');
};
const preview = `<!doctype html><meta charset="utf-8"><title>Profile preview</title>
<style>body{margin:0;font:14px system-ui;display:flex;gap:24px;padding:24px;background:#888}
.col{width:830px;padding:24px;border-radius:8px;display:flex;flex-direction:column;gap:10px}
.light{background:#fff}.dark{background:#0d1117}.row{display:flex;justify-content:space-between;gap:2%}img{display:block}
h2{margin:0 0 6px;font-size:13px;color:#888}</style>
<div class="col light"><h2>light</h2>${prevRows('light')}</div>
<div class="col dark"><h2>dark</h2>${prevRows('dark')}</div>`;
await fs.mkdir(path.join(ROOT, 'preview'), { recursive: true });
await fs.writeFile(path.join(ROOT, 'preview', 'index.html'), preview);

console.log(`Rendered ${written.length} cards${SAMPLE ? ' with SAMPLE data (no profile/data/github.json)' : ''}${HAVE_PHOTO ? '' : ', pixel emblem instead of a photo'}.`);
