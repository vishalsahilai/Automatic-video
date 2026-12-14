// Catalog of looks shared by the UI. Filters are GPU looks (src/fx/filters.js), the same in the player and the
// export; the export side (electron/ffmpeg.cjs) maps the remaining keys (classic adjustments, simple effects).
import { FX_TRANSITIONS, OVERLAY_EFFECTS, PIXEL_EFFECTS } from './fx/catalog.js';
import { FILTER_LOOKS } from './fx/filters.js';

export const FILTERS = FILTER_LOOKS.map(({ id, name, cat }) => ({ id, name, cat }));

export const EFFECTS = [
  {id:'camera_zoom_in',name:'Zoom In',icon:'⤡',group:'Motion'},
  {id:'camera_zoom_out',name:'Zoom Out',icon:'⤢',group:'Motion'},
  {id:'camera_glow',name:'Glow',icon:'☀',group:'Particles & light'},
  { id: 'mirror', name: 'Mirror', icon: '⇋' },
  { id: 'flipv', name: 'Flip', icon: '⇵' },
  { id: 'vignette', name: 'Vignette', icon: '◉' },
  { id: 'grain', name: 'Grain', icon: '░' },
  { id: 'blur', name: 'Blur', icon: '◌' },
  { id: 'pixel', name: 'Pixel', icon: '▦' },
  // Animated effects (src/fx/catalog.js): group shows them in the Effects panel.
  ...PIXEL_EFFECTS.map(({ id, name, icon }) => ({ id, name, icon, group: id === 'fx_zoomblast' ? 'Motion' : 'Retro & glitch' })),
  ...OVERLAY_EFFECTS.map(({ id, name, icon }) => ({ id, name, icon, group: 'Particles & light' })),
];

export const TRANSITIONS = [
  { id: 'fade', name: 'Crossfade' },
  { id: 'fadeblack', name: 'Fade to Black' },
  { id: 'fadewhite', name: 'Fade to White' },
  { id: 'wipeleft', name: 'Wipe Left' },
  { id: 'wiperight', name: 'Wipe Right' },
  { id: 'slideleft', name: 'Slide Left' },
  { id: 'slideright', name: 'Slide Right' },
  { id: 'circleopen', name: 'Circle' },
  { id: 'dissolve', name: 'Dissolve' },
  ...FX_TRANSITIONS.map(({ id, name, duration }) => ({ id, name, duration, fx: true })),
];

export const STICKERS = ['😀', '😂', '😍', '😎', '🥳', '😮', '😢', '😡', '👍', '👏', '🙏', '💪', '🔥', '❤️', '💯', '⭐', '✨', '🎉', '🎵', '📌', '✅', '❌', '⚡', '👀', '💥', '🚀', '🌙', '☀️', '🌈', '🍕', '⚽', '🏆'];

export const ANIMATIONS = [
  { id: 'none', name: 'None' },
  { id: 'fade', name: 'Fade' },
  { id: 'pop', name: 'Pop' },
  { id: 'slideup', name: 'Slide Up' },
];

export const RATIOS = { '16:9': [16, 9], '9:16': [9, 16], '1:1': [1, 1], '4:5': [4, 5], '4:3': [4, 3], '21:9': [21, 9] };

export function sizeFor(ratio, shortSide) {
  const [a, b] = RATIOS[ratio] || RATIOS['16:9'];
  const even = (n) => Math.round(n / 2) * 2;
  return a >= b ? { width: even((shortSide * a) / b), height: shortSide } : { width: shortSide, height: even((shortSide * b) / a) };
}

export const DEFAULT_ADJUST = { brightness: 0, contrast: 1, saturation: 1, hue: 0, blur: 0 };

// CSS filter string for a video/image clip (filter preset + adjustments + effects).
export function clipCss(clip) {
  const parts = [];
  const a = { ...DEFAULT_ADJUST, ...clip.adjust };
  if (a.brightness) parts.push(`brightness(${1 + a.brightness})`);
  if (a.contrast !== 1) parts.push(`contrast(${a.contrast})`);
  if (a.saturation !== 1) parts.push(`saturate(${a.saturation})`);
  if (a.hue) parts.push(`hue-rotate(${a.hue}deg)`);
  const blur = a.blur + (clip.effects?.includes('blur') ? 6 : 0);
  if (blur) parts.push(`blur(${blur}px)`);
  return parts.join(' ');
}

// Sticker opacity / transform for in/out animations at local time lt (seconds into the clip).
export function textAnim(clip, lt) {
  const d = Math.min(0.4, clip.duration / 2);
  const kin = Math.min(1, lt / d);
  const kout = Math.min(1, (clip.duration - lt) / d);
  const k = Math.max(0, Math.min(kin, kout));
  switch (clip.anim) {
    case 'fade': return { opacity: k, transform: '' };
    case 'pop': return { opacity: k, transform: `scale(${0.6 + 0.4 * k})` };
    case 'slideup': return { opacity: k, transform: `translateY(${(1 - k) * 40}%)` };
    default: return { opacity: 1, transform: '' };
  }
}
