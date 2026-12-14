// Canvas text renderer shared by the preview and the export, so both look identical.
// Coordinates are project pixels (e.g. 1280x720); callers scale the context for the preview.
import { cssFont } from '../fonts.js';

export const TEXT_DEFAULTS = {
  text: '',
  font: 'montserrat',
  size: 64,
  bold: true,
  italic: false,
  underline: false,
  uppercase: false,
  color: '#ffffff',
  color2: '#ff4fd8',
  glowColor: '#ff2bd6',
  letterSpacing: 0,
  lineHeight: 1.15,
  align: 'center',
  maxWidth: 0.86,
  x: 0.5,
  y: 0.85,
  rotation: 0, // degrees
  opacity: 1,
  stroke: { width: 6, color: '#000000' },
  shadow: { on: true, color: '#000000', blur: 10, x: 0, y: 4, opacity: 0.7 },
  bg: { on: false, color: '#000000', opacity: 0.6, radius: 14, padding: 0.3, mode: 'block' },
  effect: 'none',
  bubble: 'none',
  bubbleColor: '#ffffff',
  highlight: { mode: 'none', color: '#ffd400', bg: '#7c3aed' },
  animIn: { id: 'fade', dur: 0.3 },
  animOut: { id: 'fade', dur: 0.25 },
  animLoop: { id: 'none', speed: 1 },
};

const NESTED = ['stroke', 'shadow', 'bg', 'highlight', 'animIn', 'animOut', 'animLoop'];
const LEGACY_ANIM = { fade: 'fade', pop: 'pop', slideup: 'slideUp', none: 'none' };

// Merges a clip with the defaults and upgrades text clips saved by older versions.
export function resolveStyle(clip) {
  const s = { ...TEXT_DEFAULTS, ...clip };
  if (clip.stroke === undefined && clip.outline !== undefined) {
    s.stroke = { width: clip.outline ? Math.max(2, Math.round((clip.size || 48) / 20)) : 0, color: '#000000' };
  }
  if (clip.bg === undefined && clip.box) {
    s.bg = { on: true, color: clip.boxColor || '#000000', opacity: 0.7, radius: 6, padding: 0.25, mode: 'block' };
  }
  if (clip.animIn === undefined && clip.anim !== undefined) {
    const id = LEGACY_ANIM[clip.anim] || 'none';
    s.animIn = { id, dur: 0.4 };
    s.animOut = { id: id === 'none' ? 'none' : 'fade', dur: 0.4 };
  }
  if (clip.font === 'arialbd') {
    s.font = 'arial';
    s.bold = true;
  }
  NESTED.forEach((k) => {
    s[k] = { ...TEXT_DEFAULTS[k], ...(s[k] || {}) };
  });
  return s;
}

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const easeOut = (t) => 1 - (1 - t) ** 3;
const easeBack = (t) => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2;
const easeBounce = (t) => {
  const n = 7.5625;
  const d = 2.75;
  if (t < 1 / d) return n * t * t;
  if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
  if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
  return n * (t -= 2.625 / d) * t + 0.984375;
};
const RTL = /[֐-ࣿיִ-﷿ﹰ-﻿]/;

export function rgba(hex, a = 1) {
  const n = parseInt((hex || '#000000').slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

// ---------- Layout ----------

function layout(ctx, st, text, W) {
  ctx.font = cssFont(st.font, st.size, st.bold, st.italic);
  ctx.letterSpacing = `${st.letterSpacing || 0}px`;
  const space = ctx.measureText(' ').width;
  const maxW = Math.max(st.size * 2, st.maxWidth * W);
  const lines = [];
  let idx = 0;
  for (const para of text.split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    let cur = [];
    let w = 0;
    for (const word of words) {
      const ww = ctx.measureText(word).width;
      if (cur.length && w + space + ww > maxW) {
        lines.push({ words: cur, width: w });
        cur = [];
        w = 0;
      }
      w += cur.length ? space + ww : ww;
      cur.push({ text: word, w: ww, i: idx++ });
    }
    lines.push({ words: cur, width: w });
  }
  const lineH = st.size * st.lineHeight;
  const width = Math.max(0, ...lines.map((l) => l.width));
  const height = lines.length * lineH;
  const rtl = RTL.test(text);
  lines.forEach((l, li) => {
    l.y = -height / 2 + lineH * (li + 0.5);
    const x0 = st.align === 'left' ? -width / 2 : st.align === 'right' ? width / 2 - l.width : -l.width / 2;
    l.x = x0;
    let x = x0;
    (rtl ? [...l.words].reverse() : l.words).forEach((wd) => {
      wd.x = x;
      x += wd.w + space;
    });
  });
  return { lines, width, height, lineH, count: idx, rtl };
}

// Word timings relative to the clip: auto-caption timings when they match, otherwise an even split.
function wordTimes(st, n) {
  if (st.words && st.words.length === n) return st.words;
  const d = st.duration / Math.max(1, n);
  return Array.from({ length: n }, (_, i) => ({ start: i * d, end: (i + 1) * d }));
}

function activeIndex(times, lt) {
  let a = -1;
  for (let i = 0; i < times.length; i++) if (times[i].start <= lt) a = i;
  return a;
}

// ---------- Animations ----------

const IDENTITY = () => ({ alpha: 1, dx: 0, dy: 0, sx: 1, sy: 1, rot: 0, blur: 0, hue: 0, glitch: 0, unit: null });

// p: 0 → hidden/start, 1 → fully shown. `out` mirrors the motion direction for exit animations.
function animState(id, p, st, W, H, out) {
  const s = IDENTITY();
  const e = easeOut(p);
  const sign = out ? -1 : 1;
  const size = st.size;
  switch (id) {
    case 'fade': s.alpha = p; break;
    case 'pop': s.sx = s.sy = 0.3 + 0.7 * easeBack(p); s.alpha = clamp01(p * 3); break;
    case 'zoomIn': s.sx = s.sy = 1.8 - 0.8 * e; s.alpha = p; break;
    case 'zoomOut': s.sx = s.sy = 0.2 + 0.8 * e; s.alpha = p; break;
    case 'slideUp': s.dy = sign * (1 - e) * size * 1.4; s.alpha = clamp01(p * 2); break;
    case 'slideDown': s.dy = -sign * (1 - e) * size * 1.4; s.alpha = clamp01(p * 2); break;
    case 'slideLeft': s.dx = sign * (1 - e) * W * 0.25; s.alpha = clamp01(p * 2); break;
    case 'slideRight': s.dx = -sign * (1 - e) * W * 0.25; s.alpha = clamp01(p * 2); break;
    case 'blurIn': s.blur = (1 - e) * size * 0.35; s.alpha = p; break;
    case 'drop': s.dy = -(1 - easeBounce(p)) * H * 0.35; s.alpha = clamp01(p * 4); break;
    case 'rotateIn': s.rot = sign * (1 - e) * -0.7; s.sx = s.sy = 0.5 + 0.5 * e; s.alpha = p; break;
    case 'stretch': s.sx = Math.max(0.001, e); s.alpha = clamp01(p * 2); break;
    case 'flip': s.sy = Math.max(0.001, e); s.alpha = clamp01(p * 2); break;
    case 'flicker': s.alpha = p >= 1 ? 1 : (Math.sin(p * 70) > 0 ? 1 : 0.1) * Math.max(0.3, p); break;
    case 'glitchIn': s.dx = (1 - p) * Math.sin(p * 90) * size * 0.4; s.glitch = 1 - p; s.alpha = clamp01(p * 3); break;
    case 'typewriter': s.unit = { kind: 'char', reveal: p }; break;
    case 'wordPop': s.unit = { kind: 'wordpop', reveal: p }; break;
    case 'wordRise': s.unit = { kind: 'wordrise', reveal: p }; break;
    case 'waveIn': s.unit = { kind: 'charwave', reveal: p }; break;
    default: break;
  }
  return s;
}

function loopState(id, t, st) {
  const s = IDENTITY();
  const size = st.size;
  const TAU = Math.PI * 2;
  switch (id) {
    case 'pulse': s.sx = s.sy = 1 + 0.05 * Math.sin(t * TAU * 1.2); break;
    case 'heartbeat': s.sx = s.sy = 1 + 0.14 * Math.max(0, Math.sin(t * TAU * 1.3)) ** 8; break;
    case 'float': s.dy = Math.sin(t * TAU * 0.5) * size * 0.12; break;
    case 'swing': s.rot = Math.sin(t * TAU * 0.7) * 0.08; break;
    case 'shake': s.dx = Math.sin(t * 73) * size * 0.05; s.dy = Math.cos(t * 61) * size * 0.05; break;
    case 'jelly': s.sx = 1 + 0.07 * Math.sin(t * 8); s.sy = 1 - 0.07 * Math.sin(t * 8); break;
    case 'blink': s.alpha = Math.sin(t * TAU * 1.2) > -0.6 ? 1 : 0.2; break;
    case 'rainbow': s.hue = (t * 140) % 360; break;
    case 'glitch': s.glitch = Math.sin(t * 13) > 0.8 ? 1 : 0; s.dx = s.glitch * Math.sin(t * 97) * size * 0.08; break;
    case 'wave': s.unit = { kind: 'wave', t }; break;
    default: break;
  }
  return s;
}

function combine(a, b) {
  return {
    alpha: a.alpha * b.alpha, dx: a.dx + b.dx, dy: a.dy + b.dy, sx: a.sx * b.sx, sy: a.sy * b.sy,
    rot: a.rot + b.rot, blur: a.blur + b.blur, hue: a.hue + b.hue, glitch: Math.max(a.glitch, b.glitch),
    units: [...(a.units || (a.unit ? [a.unit] : [])), ...(b.unit ? [b.unit] : [])],
  };
}

// ---------- Painting ----------

function gradientFor(ctx, st) {
  const h = st.size * 0.5;
  const g = ctx.createLinearGradient(0, -h, 0, h);
  const stops = {
    gradient: [st.color, st.color2],
    chrome: ['#ffffff', '#c9d1dc', '#7d8796', '#f4f6f8'],
    fire: ['#fff6a8', st.color || '#ffb300', st.color2 || '#ff3b0a'],
    ice: ['#ffffff', st.color || '#d8f6ff', st.color2 || '#4fc3ff'],
  }[st.effect];
  if (!stops) return null;
  stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
  return g;
}

// Paints one run of text (left edge at x, vertical middle at y) with the clip's effect stack.
function paintText(ctx, st, str, x, y, fill, glitchAmt) {
  const size = st.size;
  const eff = st.effect;
  const sw = st.stroke.width;
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;
  if (eff === 'shadow3d') {
    ctx.fillStyle = st.color2 || '#000000';
    const depth = Math.max(2, Math.round(size * 0.1));
    for (let k = depth; k > 0; k--) {
      if (sw > 0) {
        ctx.lineWidth = sw * 2;
        ctx.strokeStyle = st.stroke.color;
        ctx.strokeText(str, x + k * 0.6, y + k);
      }
      ctx.fillText(str, x + k * 0.6, y + k);
    }
  }
  if (eff === 'retro') {
    ctx.fillStyle = st.color2 || '#ff5f6d';
    ctx.fillText(str, x + size * 0.07, y + size * 0.07);
  }
  const g = glitchAmt || (eff === 'glitch' ? 0.6 : 0);
  if (g > 0) {
    const d = size * 0.06 * g + 1;
    ctx.save();
    ctx.globalAlpha *= 0.85;
    ctx.fillStyle = '#ff1f5a';
    ctx.fillText(str, x - d, y);
    ctx.fillStyle = '#16e0ff';
    ctx.fillText(str, x + d, y);
    ctx.restore();
  }
  if (eff === 'double') {
    ctx.lineWidth = (sw + size * 0.12) * 2;
    ctx.strokeStyle = st.color2 || '#ffffff';
    ctx.strokeText(str, x, y);
  }
  const glow = eff === 'neon' || eff === 'glow' || eff === 'fire' || eff === 'ice';
  const setShadow = () => {
    if (glow) {
      ctx.shadowColor = st.glowColor || st.color;
      ctx.shadowBlur = size * (eff === 'neon' ? 0.55 : 0.35);
      ctx.shadowOffsetX = ctx.shadowOffsetY = 0;
    } else if (st.shadow.on || eff === 'soft') {
      ctx.shadowColor = rgba(st.shadow.color, st.shadow.opacity);
      ctx.shadowBlur = eff === 'soft' ? Math.max(st.shadow.blur, size * 0.35) : st.shadow.blur;
      ctx.shadowOffsetX = st.shadow.x;
      ctx.shadowOffsetY = st.shadow.y;
    }
  };
  const clearShadow = () => {
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = ctx.shadowOffsetY = 0;
  };
  setShadow();
  if (sw > 0 || eff === 'hollow') {
    ctx.lineWidth = (sw || Math.max(2, size / 25)) * 2;
    ctx.strokeStyle = eff === 'hollow' && !sw ? fill : st.stroke.color;
    ctx.strokeText(str, x, y);
    if (!glow) clearShadow();
  }
  if (eff !== 'hollow') {
    ctx.fillStyle = fill;
    ctx.fillText(str, x, y);
    if (glow) ctx.fillText(str, x, y);
  }
  clearShadow();
  if (eff === 'emboss') {
    ctx.save();
    ctx.globalAlpha *= 0.35;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(str, x - size * 0.02, y - size * 0.02);
    ctx.restore();
  }
  if (st.underline) {
    ctx.fillStyle = fill;
    ctx.fillRect(x, y + size * 0.42, ctx.measureText(str).width, Math.max(2, size * 0.06));
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)));
}

function drawBubble(ctx, st, L) {
  const size = st.size;
  const px = size * 0.45;
  const py = size * 0.3;
  const x = -L.width / 2 - px;
  const y = -L.height / 2 - py;
  const w = L.width + px * 2;
  const h = L.height + py * 2;
  const c = st.bubbleColor;
  ctx.save();
  ctx.fillStyle = c;
  ctx.strokeStyle = c;
  switch (st.bubble) {
    case 'rounded': roundRect(ctx, x, y, w, h, size * 0.3); ctx.fill(); break;
    case 'pill': roundRect(ctx, x - px * 0.3, y, w + px * 0.6, h, h / 2); ctx.fill(); break;
    case 'speech':
      roundRect(ctx, x, y, w, h, size * 0.35); ctx.fill();
      ctx.beginPath(); ctx.moveTo(x + w * 0.18, y + h - 1); ctx.lineTo(x + w * 0.1, y + h + size * 0.55); ctx.lineTo(x + w * 0.34, y + h - 1); ctx.fill();
      break;
    case 'thought':
      roundRect(ctx, x, y, w, h, h * 0.45); ctx.fill();
      [[0.16, 0.32, 0.22], [0.08, 0.62, 0.12]].forEach(([fx, fy, r]) => {
        ctx.beginPath(); ctx.arc(x + w * fx, y + h + size * fy, size * r, 0, Math.PI * 2); ctx.fill();
      });
      break;
    case 'tag':
      ctx.beginPath(); ctx.moveTo(x - h * 0.45, 0); ctx.lineTo(x, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + h); ctx.lineTo(x, y + h); ctx.closePath(); ctx.fill();
      ctx.globalCompositeOperation = 'destination-out';
      ctx.beginPath(); ctx.arc(x - h * 0.12, 0, size * 0.09, 0, Math.PI * 2); ctx.fill();
      break;
    case 'ribbon': {
      const n = h * 0.35;
      ctx.beginPath(); ctx.moveTo(x - n * 1.6, y); ctx.lineTo(x + w + n * 1.6, y); ctx.lineTo(x + w + n * 0.6, 0); ctx.lineTo(x + w + n * 1.6, y + h);
      ctx.lineTo(x - n * 1.6, y + h); ctx.lineTo(x - n * 0.6, 0); ctx.closePath(); ctx.fill();
      break;
    }
    case 'sticky':
      ctx.rotate(-0.03);
      ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = size * 0.3; ctx.shadowOffsetY = size * 0.12;
      ctx.fillRect(x - px * 0.3, y - py * 0.5, w + px * 0.6, h + py);
      break;
    case 'frame': ctx.lineWidth = Math.max(2, size * 0.06); ctx.strokeRect(x, y, w, h); break;
    case 'marker':
      ctx.globalAlpha *= 0.9; ctx.beginPath();
      ctx.moveTo(x + size * 0.1, y + h * 0.35); ctx.lineTo(x + w, y + h * 0.3); ctx.lineTo(x + w - size * 0.1, y + h * 0.95); ctx.lineTo(x, y + h * 0.98); ctx.closePath(); ctx.fill();
      break;
    case 'underline': roundRect(ctx, x + px * 0.5, y + h - py * 0.6, w - px, size * 0.14, size * 0.07); ctx.fill(); break;
    case 'brackets': {
      const a = size * 0.35;
      ctx.lineWidth = Math.max(2, size * 0.07); ctx.lineCap = 'round'; ctx.beginPath();
      ctx.moveTo(x + a, y); ctx.lineTo(x, y); ctx.lineTo(x, y + h); ctx.lineTo(x + a, y + h);
      ctx.moveTo(x + w - a, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w - a, y + h);
      ctx.stroke();
      break;
    }
    default: break;
  }
  ctx.restore();
}

function drawBackground(ctx, st, L) {
  const b = st.bg;
  const pad = st.size * b.padding;
  ctx.save();
  ctx.fillStyle = rgba(b.color, b.opacity);
  if (b.mode === 'line') {
    L.lines.forEach((l) => {
      if (!l.words.length) return;
      roundRect(ctx, l.x - pad, l.y - L.lineH / 2 - pad * 0.15, l.width + pad * 2, L.lineH + pad * 0.3, b.radius);
      ctx.fill();
    });
  } else {
    roundRect(ctx, -L.width / 2 - pad, -L.height / 2 - pad * 0.6, L.width + pad * 2, L.height + pad * 1.2, b.radius);
    ctx.fill();
  }
  ctx.restore();
}

// Is the clip on screen at timeline time t?
// Box of a text clip in project pixels, without its animation: { cx, cy, w, h, rot } (degrees). Used by the
// player's move / resize / rotate handles.
let measureCtx = null;
export function textBox(clip, W, H) {
  const st = resolveStyle(clip);
  const text = st.uppercase ? (st.text || '').toLocaleUpperCase() : st.text || '';
  measureCtx ||= document.createElement('canvas').getContext('2d');
  const L = layout(measureCtx, st, text.trim() ? text : ' ', W);
  const pad = st.size * 0.18 + (st.stroke.width || 0) / 2 + (st.bg.on ? st.size * (st.bg.padding || 0) : 0);
  return { cx: st.x * W, cy: st.y * H, w: L.width + pad * 2, h: L.height + pad, rot: st.rotation || 0 };
}

export function textVisible(clip, t) {
  return t >= clip.start && t < clip.start + clip.duration;
}

// Draws a text clip at local time lt (seconds since clip start) onto ctx (project pixel space W x H).
export function drawTextClip(ctx, clip, lt, W, H) {
  const st = resolveStyle(clip);
  let text = st.text || '';
  if (st.uppercase) text = text.toLocaleUpperCase();
  const allWords = text.split(/\s+/).filter(Boolean);
  if (!allWords.length) return;
  const times = wordTimes(st, allWords.length);
  const active = activeIndex(times, lt);
  const hl = st.highlight;
  let shownText = text;
  let indexOffset = 0;
  if (hl.mode === 'single') {
    if (active < 0) return;
    shownText = allWords[active];
    indexOffset = active;
  }

  const dur = st.duration;
  const pIn = st.animIn.dur > 0 ? clamp01(lt / st.animIn.dur) : 1;
  const pOut = st.animOut.dur > 0 ? clamp01((dur - lt) / st.animOut.dur) : 1;
  let A = combine(animState(st.animIn.id, pIn, st, W, H, false), animState(st.animOut.id, pOut, st, W, H, true));
  A = combine(A, loopState(st.animLoop.id, lt * (st.animLoop.speed || 1), st));
  if (A.alpha <= 0.001) return;

  ctx.save();
  const L = layout(ctx, st, shownText, W);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.translate(st.x * W + A.dx, st.y * H + A.dy);
  if (st.rotation) ctx.rotate((st.rotation * Math.PI) / 180);
  if (A.rot) ctx.rotate(A.rot);
  ctx.scale(A.sx, A.sy);
  ctx.globalAlpha *= A.alpha * clamp01(st.opacity ?? 1);
  const filters = [];
  if (A.blur > 0.3) filters.push(`blur(${A.blur.toFixed(1)}px)`);
  if (A.hue) filters.push(`hue-rotate(${A.hue.toFixed(0)}deg)`);
  if (filters.length) ctx.filter = filters.join(' ');

  if (st.bubble !== 'none') drawBubble(ctx, st, L);
  if (st.bg.on) drawBackground(ctx, st, L);

  const baseFill = gradientFor(ctx, st) || st.color;
  const totalChars = allWords.reduce((n, w) => n + [...w].length, 0);
  const nWords = allWords.length;
  let charBase = 0;
  // Characters before each word, for character-level animations.
  const charsBefore = [];
  allWords.forEach((w, i) => {
    charsBefore[i] = charBase;
    charBase += [...w].length;
  });

  for (const line of L.lines) {
    for (const wd of line.words) {
      const i = wd.i + indexOffset;
      let alpha = 1;
      let scale = 1;
      let dy = 0;
      let fill = baseFill;
      let visibleChars = Infinity;
      let charWave = null;

      for (const u of A.units) {
        if (u.kind === 'char') {
          visibleChars = Math.min(visibleChars, Math.floor(u.reveal * totalChars + 0.0001) - charsBefore[i]);
        } else if (u.kind === 'wordpop' || u.kind === 'wordrise') {
          const local = clamp01(u.reveal * nWords - i);
          if (local <= 0) alpha = 0;
          if (u.kind === 'wordpop') scale *= 0.4 + 0.6 * easeBack(local);
          else { dy += (1 - easeOut(local)) * st.size * 0.6; alpha *= local; }
        } else if (u.kind === 'charwave') {
          charWave = { reveal: u.reveal };
        } else if (u.kind === 'wave') {
          charWave = { t: u.t };
        }
      }
      if (alpha <= 0 || visibleChars <= 0) continue;

      // Caption highlight of the spoken word.
      const isActive = i === active;
      const lt0 = times[i] || { start: 0, end: 0 };
      if (hl.mode === 'reveal') {
        if (lt0.start > lt) continue;
        scale *= 0.7 + 0.3 * easeBack(clamp01((lt - lt0.start) / 0.15));
      } else if (hl.mode === 'single') {
        scale *= 0.7 + 0.3 * easeBack(clamp01((lt - lt0.start) / 0.12));
      } else if (isActive && (hl.mode === 'color' || hl.mode === 'scale' || hl.mode === 'box' || hl.mode === 'marker')) {
        fill = hl.color;
        if (hl.mode === 'scale') scale *= 1.14;
      } else if (hl.mode === 'karaoke' && lt0.end <= lt) {
        fill = hl.color;
      }

      ctx.save();
      ctx.translate(wd.x + wd.w / 2, line.y + dy);
      ctx.scale(scale, scale);
      ctx.globalAlpha *= alpha;
      const x0 = -wd.w / 2;
      if (isActive && (hl.mode === 'box' || hl.mode === 'marker')) {
        ctx.save();
        ctx.fillStyle = hl.bg;
        const pad = st.size * 0.14;
        if (hl.mode === 'box') roundRect(ctx, x0 - pad, -L.lineH * 0.48, wd.w + pad * 2, L.lineH * 0.96, st.size * 0.16);
        else {
          ctx.beginPath();
          ctx.moveTo(x0 - pad, -st.size * 0.12); ctx.lineTo(x0 + wd.w + pad, -st.size * 0.2);
          ctx.lineTo(x0 + wd.w + pad * 0.6, st.size * 0.45); ctx.lineTo(x0 - pad * 0.6, st.size * 0.5); ctx.closePath();
        }
        ctx.fill();
        ctx.restore();
      }

      const chars = [...wd.text];
      const perChar = !L.rtl && (charWave || visibleChars < chars.length);
      if (!perChar) {
        paintText(ctx, st, wd.text, x0, 0, fill, A.glitch);
      } else {
        let cx = x0;
        for (let c = 0; c < chars.length && c < visibleChars; c++) {
          const ch = chars[c];
          const cw = ctx.measureText(ch).width;
          let cy = 0;
          let ca = 1;
          if (charWave) {
            const gi = charsBefore[i] + c;
            if (charWave.t !== undefined) cy = Math.sin(charWave.t * 6 + gi * 0.55) * st.size * 0.12;
            else {
              const local = clamp01(charWave.reveal * totalChars * 1.2 - gi);
              cy = (1 - easeOut(local)) * st.size * 0.7;
              ca = local;
            }
          }
          if (ca > 0) {
            ctx.save();
            ctx.globalAlpha *= ca;
            paintText(ctx, st, ch, cx, cy, fill, A.glitch);
            ctx.restore();
          }
          cx += cw;
        }
      }

      if (hl.mode === 'karaoke' && isActive && lt0.end > lt0.start) {
        const prog = clamp01((lt - lt0.start) / (lt0.end - lt0.start));
        ctx.save();
        ctx.beginPath();
        // The color sweeps the way the word reads: from the right for Arabic and Hebrew.
        if (L.rtl) ctx.rect(x0 + wd.w * (1 - prog), -L.lineH, wd.w * prog + st.size * 0.3, L.lineH * 2);
        else ctx.rect(x0 - st.size * 0.3, -L.lineH, st.size * 0.3 + wd.w * prog, L.lineH * 2);
        ctx.clip();
        paintText(ctx, { ...st, shadow: { ...st.shadow, on: false } }, wd.text, x0, 0, hl.color, 0);
        ctx.restore();
      }
      ctx.restore();
    }
  }
  ctx.restore();
}

// Draws every text clip visible at timeline time t (bottom to top in track order).
export function drawTextLayer(ctx, textClips, t, W, H) {
  for (const c of textClips) {
    if (textVisible(c, t)) drawTextClip(ctx, c, t - c.start, W, H);
  }
}
