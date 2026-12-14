// Text styles: templates (complete looks), bubbles, effects, animations and caption highlight modes.
// Every entry is pure data interpreted by src/text/render.js.

export const TEXT_EFFECTS = [
  { id: 'none', name: 'None' },
  { id: 'glow', name: 'Glow' },
  { id: 'neon', name: 'Neon' },
  { id: 'gradient', name: 'Gradient' },
  { id: 'chrome', name: 'Chrome' },
  { id: 'fire', name: 'Fire' },
  { id: 'ice', name: 'Ice' },
  { id: 'shadow3d', name: '3D' },
  { id: 'retro', name: 'Retro' },
  { id: 'double', name: 'Double Outline' },
  { id: 'hollow', name: 'Hollow' },
  { id: 'glitch', name: 'Glitch' },
  { id: 'soft', name: 'Soft Shadow' },
  { id: 'emboss', name: 'Emboss' },
];

export const BUBBLES = [
  { id: 'none', name: 'None' },
  { id: 'rounded', name: 'Rounded' },
  { id: 'pill', name: 'Pill' },
  { id: 'speech', name: 'Speech' },
  { id: 'thought', name: 'Thought' },
  { id: 'tag', name: 'Tag' },
  { id: 'ribbon', name: 'Ribbon' },
  { id: 'sticky', name: 'Sticky Note' },
  { id: 'frame', name: 'Frame' },
  { id: 'marker', name: 'Marker' },
  { id: 'underline', name: 'Underline' },
  { id: 'brackets', name: 'Brackets' },
];

export const ANIM_IN = [
  { id: 'none', name: 'None' },
  { id: 'fade', name: 'Fade In' },
  { id: 'pop', name: 'Pop' },
  { id: 'zoomIn', name: 'Zoom In' },
  { id: 'zoomOut', name: 'Zoom Out' },
  { id: 'slideUp', name: 'Slide Up' },
  { id: 'slideDown', name: 'Slide Down' },
  { id: 'slideLeft', name: 'Slide Left' },
  { id: 'slideRight', name: 'Slide Right' },
  { id: 'blurIn', name: 'Blur In' },
  { id: 'drop', name: 'Drop' },
  { id: 'rotateIn', name: 'Rotate In' },
  { id: 'stretch', name: 'Stretch' },
  { id: 'flip', name: 'Flip' },
  { id: 'typewriter', name: 'Typewriter' },
  { id: 'wordPop', name: 'Word Pop' },
  { id: 'wordRise', name: 'Word Rise' },
  { id: 'waveIn', name: 'Wave In' },
  { id: 'flicker', name: 'Flicker' },
  { id: 'glitchIn', name: 'Glitch In' },
];

export const ANIM_OUT = [
  { id: 'none', name: 'None' },
  { id: 'fade', name: 'Fade Out' },
  { id: 'pop', name: 'Pop Out' },
  { id: 'zoomIn', name: 'Zoom Out' },
  { id: 'zoomOut', name: 'Shrink' },
  { id: 'slideUp', name: 'Slide Up' },
  { id: 'slideDown', name: 'Slide Down' },
  { id: 'slideLeft', name: 'Slide Left' },
  { id: 'slideRight', name: 'Slide Right' },
  { id: 'blurIn', name: 'Blur Out' },
  { id: 'rotateIn', name: 'Rotate Out' },
  { id: 'stretch', name: 'Squeeze' },
  { id: 'typewriter', name: 'Erase' },
  { id: 'wordPop', name: 'Word Pop Out' },
  { id: 'flicker', name: 'Flicker' },
  { id: 'glitchIn', name: 'Glitch Out' },
];

export const ANIM_LOOP = [
  { id: 'none', name: 'None' },
  { id: 'pulse', name: 'Pulse' },
  { id: 'heartbeat', name: 'Heartbeat' },
  { id: 'float', name: 'Float' },
  { id: 'swing', name: 'Swing' },
  { id: 'shake', name: 'Shake' },
  { id: 'wave', name: 'Wave' },
  { id: 'jelly', name: 'Jelly' },
  { id: 'blink', name: 'Blink' },
  { id: 'rainbow', name: 'Rainbow' },
  { id: 'glitch', name: 'Glitch' },
];

// How the spoken word is emphasised in captions (uses word timings from auto captions,
// or an even split of the clip duration for typed text).
export const HIGHLIGHTS = [
  { id: 'none', name: 'None' },
  { id: 'color', name: 'Color' },
  { id: 'box', name: 'Box' },
  { id: 'scale', name: 'Scale Up' },
  { id: 'karaoke', name: 'Karaoke' },
  { id: 'marker', name: 'Marker' },
  { id: 'reveal', name: 'Word Reveal' },
  { id: 'single', name: 'One Word' },
];

const stroke = (width, color = '#000000') => ({ width, color });
const shadow = (color = '#000000', blur = 10, y = 4, opacity = 0.7) => ({ on: true, color, blur, x: 0, y, opacity });
const bg = (color = '#000000', opacity = 0.6, radius = 14, mode = 'block') => ({ on: true, color, opacity, radius, padding: 0.3, mode });
const NO_BG = { on: false };
const NO_SHADOW = { on: false };
const anim = (inId, outId = 'fade', loop = 'none') => ({ animIn: { id: inId, dur: 0.35 }, animOut: { id: outId, dur: 0.25 }, animLoop: { id: loop, speed: 1 } });

// Templates set a complete look. `caption: true` ones are tuned for auto captions.
export const TEXT_TEMPLATES = [
  // Captions
  { id: 'cap-classic', name: 'Classic', cat: 'Captions', caption: true, patch: { font: 'montserrat', bold: true, color: '#ffffff', stroke: stroke(6), shadow: shadow(), bg: NO_BG, effect: 'none', bubble: 'none', highlight: { mode: 'none' }, ...anim('fade') } },
  { id: 'cap-hormozi', name: 'Hormozi', cat: 'Captions', caption: true, patch: { font: 'montserrat', bold: true, uppercase: true, color: '#ffffff', stroke: stroke(9), shadow: shadow('#000000', 0, 6, 1), bg: NO_BG, effect: 'none', bubble: 'none', highlight: { mode: 'scale', color: '#ffd400' }, ...anim('pop', 'none') } },
  { id: 'cap-beast', name: 'Beast', cat: 'Captions', caption: true, patch: { font: 'luckiest', bold: false, uppercase: true, color: '#ffffff', stroke: stroke(10), shadow: shadow('#000000', 0, 8, 1), effect: 'none', bubble: 'none', bg: NO_BG, highlight: { mode: 'color', color: '#22e55b' }, ...anim('pop', 'none', 'none') } },
  { id: 'cap-karaoke', name: 'Karaoke', cat: 'Captions', caption: true, patch: { font: 'poppins', bold: true, color: '#ffffff', stroke: stroke(5), shadow: shadow(), effect: 'none', bubble: 'none', bg: NO_BG, highlight: { mode: 'karaoke', color: '#ff3df2' }, ...anim('fade') } },
  { id: 'cap-boxed', name: 'Word Box', cat: 'Captions', caption: true, patch: { font: 'montserrat', bold: true, uppercase: true, color: '#ffffff', stroke: stroke(0), shadow: shadow('#000000', 8, 2, 0.6), effect: 'none', bubble: 'none', bg: NO_BG, highlight: { mode: 'box', color: '#ffffff', bg: '#7c3aed' }, ...anim('pop', 'fade') } },
  { id: 'cap-marker', name: 'Highlighter', cat: 'Captions', caption: true, patch: { font: 'poppins', bold: true, color: '#111111', stroke: stroke(0), shadow: NO_SHADOW, effect: 'none', bubble: 'rounded', bubbleColor: '#ffffff', bg: NO_BG, highlight: { mode: 'marker', color: '#111111', bg: '#ffe14d' }, ...anim('pop', 'fade') } },
  { id: 'cap-oneword', name: 'One Word', cat: 'Captions', caption: true, patch: { font: 'anton', bold: false, uppercase: true, size: 110, color: '#ffffff', stroke: stroke(8), shadow: shadow('#000000', 0, 7, 1), effect: 'none', bubble: 'none', bg: NO_BG, highlight: { mode: 'single', color: '#ffd400' }, y: 0.62, ...anim('pop', 'none') } },
  { id: 'cap-reveal', name: 'Word Reveal', cat: 'Captions', caption: true, patch: { font: 'oswald', bold: true, uppercase: true, color: '#ffffff', stroke: stroke(6), shadow: shadow(), effect: 'none', bubble: 'none', bg: NO_BG, highlight: { mode: 'reveal', color: '#ffffff' }, ...anim('none', 'fade') } },
  { id: 'cap-subtitle', name: 'Subtitle', cat: 'Captions', caption: true, patch: { font: 'segoe', bold: true, color: '#ffffff', stroke: stroke(0), shadow: NO_SHADOW, effect: 'none', bubble: 'none', bg: bg('#000000', 0.65, 8, 'line'), highlight: { mode: 'none' }, ...anim('none', 'none') } },
  { id: 'cap-neon', name: 'Neon', cat: 'Captions', caption: true, patch: { font: 'righteous', bold: false, color: '#ffffff', stroke: stroke(3, '#ff2bd6'), shadow: NO_SHADOW, effect: 'neon', glowColor: '#ff2bd6', bubble: 'none', bg: NO_BG, highlight: { mode: 'color', color: '#7df9ff' }, ...anim('flicker', 'fade') } },
  { id: 'cap-gradient', name: 'Gradient', cat: 'Captions', caption: true, patch: { font: 'poppins', bold: true, color: '#ffd400', color2: '#ff3d81', stroke: stroke(5), shadow: shadow(), effect: 'gradient', bubble: 'none', bg: NO_BG, highlight: { mode: 'scale', color: '#ffffff' }, ...anim('pop') } },
  { id: 'cap-y2k', name: 'Y2K', cat: 'Captions', caption: true, patch: { font: 'bangers', bold: false, uppercase: true, color: '#ffffff', stroke: stroke(6, '#ff4fd8'), shadow: shadow('#4f2bff', 0, 6, 1), effect: 'chrome', bubble: 'none', bg: NO_BG, highlight: { mode: 'color', color: '#c6ff3d' }, ...anim('pop', 'pop', 'none') } },
  { id: 'cap-minimal', name: 'Minimal', cat: 'Captions', caption: true, patch: { font: 'poppins', bold: false, color: '#ffffff', stroke: stroke(0), shadow: shadow('#000000', 14, 2, 0.8), effect: 'soft', bubble: 'none', bg: NO_BG, highlight: { mode: 'none' }, ...anim('blurIn', 'fade') } },
  { id: 'cap-arabic', name: 'Arabic Bold', cat: 'Captions', caption: true, patch: { font: 'cairo', bold: true, color: '#ffffff', stroke: stroke(6), shadow: shadow(), effect: 'none', bubble: 'none', bg: NO_BG, highlight: { mode: 'color', color: '#ffd400' }, ...anim('pop') } },
  { id: 'cap-arabic-box', name: 'Arabic Box', cat: 'Captions', caption: true, patch: { font: 'tajawal', bold: true, color: '#ffffff', stroke: stroke(0), shadow: NO_SHADOW, effect: 'none', bubble: 'none', bg: bg('#000000', 0.7, 12, 'line'), highlight: { mode: 'box', color: '#111111', bg: '#ffd400' }, ...anim('fade') } },
  // Titles
  { id: 'title-bold', name: 'Big Title', cat: 'Titles', patch: { font: 'anton', bold: false, uppercase: true, size: 120, color: '#ffffff', stroke: stroke(0), shadow: shadow('#000000', 20, 6, 0.7), effect: 'none', bubble: 'none', bg: NO_BG, y: 0.5, ...anim('zoomOut', 'fade') } },
  { id: 'title-3d', name: '3D Pop', cat: 'Titles', patch: { font: 'luckiest', uppercase: true, size: 110, color: '#ffd400', color2: '#c2410c', stroke: stroke(5, '#3b1d00'), shadow: NO_SHADOW, effect: 'shadow3d', bubble: 'none', bg: NO_BG, y: 0.5, ...anim('drop', 'pop', 'float') } },
  { id: 'title-retro', name: 'Retro', cat: 'Titles', patch: { font: 'righteous', uppercase: true, size: 100, color: '#ffe08a', color2: '#ff5f6d', stroke: stroke(0), shadow: NO_SHADOW, effect: 'retro', bubble: 'none', bg: NO_BG, y: 0.5, ...anim('slideUp', 'fade') } },
  { id: 'title-fire', name: 'Fire', cat: 'Titles', patch: { font: 'bebas', size: 130, color: '#ffe66b', color2: '#ff3b0a', stroke: stroke(0), shadow: NO_SHADOW, effect: 'fire', glowColor: '#ff6a00', bubble: 'none', bg: NO_BG, y: 0.5, ...anim('blurIn', 'fade', 'pulse') } },
  { id: 'title-ice', name: 'Ice', cat: 'Titles', patch: { font: 'montserrat', bold: true, uppercase: true, size: 96, color: '#ffffff', color2: '#4fc3ff', stroke: stroke(0), shadow: NO_SHADOW, effect: 'ice', glowColor: '#7fdcff', bubble: 'none', bg: NO_BG, y: 0.5, ...anim('zoomIn', 'fade') } },
  { id: 'title-glitch', name: 'Glitch', cat: 'Titles', patch: { font: 'oswald', bold: true, uppercase: true, size: 110, color: '#ffffff', stroke: stroke(0), shadow: NO_SHADOW, effect: 'glitch', bubble: 'none', bg: NO_BG, y: 0.5, ...anim('glitchIn', 'glitchIn', 'glitch') } },
  { id: 'title-elegant', name: 'Elegant', cat: 'Titles', patch: { font: 'playfair', bold: false, italic: true, size: 96, color: '#f5e6c8', stroke: stroke(0), shadow: shadow('#000000', 18, 3, 0.6), effect: 'soft', bubble: 'none', bg: NO_BG, letterSpacing: 2, y: 0.5, ...anim('fade', 'fade') } },
  { id: 'title-hollow', name: 'Outline', cat: 'Titles', patch: { font: 'anton', uppercase: true, size: 130, color: '#ffffff', stroke: stroke(4, '#ffffff'), shadow: NO_SHADOW, effect: 'hollow', bubble: 'none', bg: NO_BG, letterSpacing: 4, y: 0.5, ...anim('stretch', 'fade') } },
  { id: 'title-neon', name: 'Neon Sign', cat: 'Titles', patch: { font: 'pacifico', size: 100, color: '#ffffff', stroke: stroke(2, '#00e5ff'), shadow: NO_SHADOW, effect: 'neon', glowColor: '#00e5ff', bubble: 'none', bg: NO_BG, y: 0.5, ...anim('flicker', 'flicker', 'blink') } },
  { id: 'title-typewriter', name: 'Typewriter', cat: 'Titles', patch: { font: 'consolas', size: 64, color: '#ffffff', stroke: stroke(0), shadow: shadow('#000000', 6, 2, 0.8), effect: 'none', bubble: 'none', bg: NO_BG, y: 0.5, animIn: { id: 'typewriter', dur: 1.2 }, animOut: { id: 'fade', dur: 0.3 }, animLoop: { id: 'none', speed: 1 } } },
  { id: 'title-arabic', name: 'Arabic Title', cat: 'Titles', patch: { font: 'lalezar', size: 120, color: '#ffffff', color2: '#ffb300', stroke: stroke(0), shadow: shadow('#000000', 16, 5, 0.7), effect: 'gradient', bubble: 'none', bg: NO_BG, y: 0.5, text: 'عنوان رائع', ...anim('pop', 'fade') } },
  // Labels & social
  { id: 'label-speech', name: 'Speech', cat: 'Labels', patch: { font: 'poppins', bold: true, size: 56, color: '#111111', stroke: stroke(0), shadow: NO_SHADOW, effect: 'none', bubble: 'speech', bubbleColor: '#ffffff', bg: NO_BG, y: 0.3, ...anim('pop', 'pop', 'float') } },
  { id: 'label-thought', name: 'Thought', cat: 'Labels', patch: { font: 'caveat', bold: true, size: 64, color: '#222222', stroke: stroke(0), shadow: NO_SHADOW, effect: 'none', bubble: 'thought', bubbleColor: '#ffffff', bg: NO_BG, y: 0.3, ...anim('pop', 'fade', 'float') } },
  { id: 'label-tag', name: 'Tag', cat: 'Labels', patch: { font: 'montserrat', bold: true, uppercase: true, size: 48, color: '#ffffff', stroke: stroke(0), shadow: NO_SHADOW, effect: 'none', bubble: 'tag', bubbleColor: '#ef4444', bg: NO_BG, x: 0.3, y: 0.2, ...anim('slideRight', 'slideLeft') } },
  { id: 'label-ribbon', name: 'Ribbon', cat: 'Labels', patch: { font: 'oswald', bold: true, uppercase: true, size: 54, color: '#ffffff', stroke: stroke(0), shadow: NO_SHADOW, effect: 'none', bubble: 'ribbon', bubbleColor: '#2563eb', bg: NO_BG, y: 0.2, ...anim('stretch', 'fade') } },
  { id: 'label-sticky', name: 'Sticky Note', cat: 'Labels', patch: { font: 'marker', size: 52, color: '#1f2937', stroke: stroke(0), shadow: NO_SHADOW, effect: 'none', bubble: 'sticky', bubbleColor: '#fde047', bg: NO_BG, y: 0.35, ...anim('drop', 'fade', 'swing') } },
  { id: 'label-subscribe', name: 'Subscribe', cat: 'Labels', patch: { text: 'SUBSCRIBE', font: 'montserrat', bold: true, size: 54, color: '#ffffff', stroke: stroke(0), shadow: NO_SHADOW, effect: 'none', bubble: 'pill', bubbleColor: '#ff0000', bg: NO_BG, y: 0.8, ...anim('pop', 'pop', 'heartbeat') } },
  { id: 'label-frame', name: 'Frame', cat: 'Labels', patch: { font: 'bebas', size: 70, letterSpacing: 6, color: '#ffffff', stroke: stroke(0), shadow: NO_SHADOW, effect: 'none', bubble: 'frame', bubbleColor: '#ffffff', bg: NO_BG, y: 0.5, ...anim('zoomIn', 'fade') } },
  { id: 'label-brackets', name: 'Brackets', cat: 'Labels', patch: { font: 'poppins', bold: true, size: 60, color: '#ffffff', stroke: stroke(0), shadow: shadow(), effect: 'none', bubble: 'brackets', bubbleColor: '#ffd400', bg: NO_BG, y: 0.5, ...anim('stretch', 'fade') } },
  { id: 'label-comic', name: 'Comic', cat: 'Labels', patch: { font: 'bangers', uppercase: true, size: 80, color: '#ffe600', stroke: stroke(6, '#111111'), shadow: shadow('#111111', 0, 6, 1), effect: 'none', bubble: 'none', bg: NO_BG, y: 0.4, ...anim('pop', 'pop', 'shake') } },
];

// Browsing categories (like CapCut's Trending / Classic / Word / Glow rows). A template can be in several.
const TAGS = {
  Trending: ['cap-hormozi', 'cap-beast', 'cap-karaoke', 'cap-boxed', 'cap-oneword', 'cap-y2k', 'title-3d', 'label-subscribe'],
  Classic: ['cap-classic', 'cap-subtitle', 'cap-minimal', 'title-bold', 'title-elegant', 'title-typewriter'],
  Word: ['cap-karaoke', 'cap-boxed', 'cap-marker', 'cap-oneword', 'cap-reveal', 'cap-hormozi', 'cap-beast'],
  Glow: ['cap-neon', 'cap-gradient', 'title-fire', 'title-ice', 'title-neon', 'title-glitch'],
  Arabic: ['cap-arabic', 'cap-arabic-box', 'title-arabic'],
};
TEXT_TEMPLATES.forEach((t) => {
  t.tags = [t.cat, ...Object.keys(TAGS).filter((k) => TAGS[k].includes(t.id))];
});

export const TEMPLATE_CATEGORIES = ['All', 'Favorites', 'Trending', 'Classic', 'Word', 'Glow', 'Captions', 'Titles', 'Labels', 'Arabic'];
