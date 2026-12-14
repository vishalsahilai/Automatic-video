// Animated effects and transitions in the style of CapCut's, written from scratch.
//
// Transitions and "pixel" effects are expressions (see expr.js): the export prints them for FFmpeg (xfade custom /
// geq) and the preview compiles the very same text to JavaScript, so both show the same picture. Sizes are always
// relative to W and H so a smaller preview canvas gives the same look. In transitions P goes 0 -> 1, A(x,y) is the
// outgoing clip and B(x,y) the incoming one; in effects T is the time in the clip and S(x,y) the source picture.

// Rounded-rectangle test (1 inside, 0 outside) for centre (cx, cy), half size (hw, hh), corner radius r.
const inRound = (cx, cy, hw, hh, r) =>
  `lt(hypot(max(abs(X-(${cx}))-(${hw})+(${r}),0),max(abs(Y-(${cy}))-(${hh})+(${r}),0))+min(max(abs(X-(${cx}))-(${hw})+(${r}),abs(Y-(${cy}))-(${hh})+(${r})),0)-(${r}),0)`;

// ---- Transitions from Transition Studio (github.com/Rhitottam/transition-studio, MIT, (c) 2025 rhitottaM) ----
// Its license:
//
// MIT License
//
// Copyright (c) 2025 rhitottaM
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.
//
// Its WebGL shaders rewritten in this expression language. Changes: every one starts exactly on the outgoing clip
// and ends exactly on the incoming one (ripple, kaleidoscope and dreamy fade their effect in and out; page curl,
// diamond and crosshatch reach the whole frame), sizes follow the frame height (the same look at any resolution),
// rotations / circles keep the picture's proportions, and computed sample points get half a pixel so rounding never
// lands on the neighbouring pixel. The rise and fall of an effect is 4P(1-P) rather than
// sin(PI*P): it is exactly 0 at both ends, so the last frame is not shifted by a rounding error.
const inFrame = (x, y) => `between(${x}, 0, W)*between(${y}, 0, H)`;
// 9-tap horizontal blur of clip F (A or B) at X, Y, d pixels apart (weights of the original, which add up to 0.98:
// divided by that so the picture keeps its brightness).
const blur9 = (F, d) => `(${[[-4, 0.05], [-3, 0.09], [-2, 0.12], [-1, 0.15], [0, 0.16], [1, 0.15], [2, 0.12], [3, 0.09], [4, 0.05]]
  .map(([k, w]) => `${w}*${F}(X+(${k})*${d}, Y)`).join('+')})/0.98`;
// 3x3 box blur of clip F, d pixels apart (the original's 7x7 dreamy blur, lighter).
const box9 = (F, d) => [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j) => `${F}(X+(${i})*${d}, Y+(${j})*${d})`)).join('+');
// 10 samples towards the center (radial blur), amount a.
const radial10 = (F, a) => Array.from({ length: 10 }, (_, i) => `${F}(W/2+(X-W/2)*(1-(${a})*${i / 20})+0.5, H/2+(Y-H/2)*(1-(${a})*${i / 20})+0.5)`).join('+');

export const STUDIO_TRANSITIONS = [
  { id: 'fx_wipeup', name: 'Wipe Up', duration: 0.6, expr: 'if(gt(Y, H*(1-P)), B(X, Y), A(X, Y))' },
  { id: 'fx_wipedown', name: 'Wipe Down', duration: 0.6, expr: 'if(lt(Y, H*P), B(X, Y), A(X, Y))' },
  {
    id: 'fx_diamond', name: 'Diamond Wipe', duration: 0.8,
    expr: `st(0, abs(X/W-0.5)+abs(Y/H-0.5)); st(1, smooth(P*1.06-0.05, P*1.06-0.01, ld(0)));
      B(X, Y)*(1-ld(1)) + A(X, Y)*ld(1)`,
  },
  { id: 'fx_slideup', name: 'Slide Up', duration: 0.6, expr: 'st(0, H*(1-P)); if(gte(Y, ld(0)), B(X, Y-ld(0)), A(X, Y))' },
  { id: 'fx_slidedown', name: 'Slide Down', duration: 0.6, expr: 'st(0, H*(1-P)); if(lte(Y, H-ld(0)), B(X, Y+ld(0)), A(X, Y))' },
  {
    id: 'fx_zoomin', name: 'Zoom In', duration: 0.7,
    // The next clip grows from the middle over the current one.
    expr: `st(0, max(P, 0.001)); st(1, W/2+(X-W/2)/ld(0)+0.5); st(2, H/2+(Y-H/2)/ld(0)+0.5);
      A(X, Y)*(1-P) + if(${inFrame('ld(1)', 'ld(2)')}, B(ld(1), ld(2)), 0)*P`,
  },
  {
    id: 'fx_zoomout', name: 'Zoom Out', duration: 0.7,
    // The current clip shrinks into the middle, uncovering the next one.
    expr: `st(0, max(1-P, 0.001)); st(1, W/2+(X-W/2)/ld(0)+0.5); st(2, H/2+(Y-H/2)/ld(0)+0.5);
      if(${inFrame('ld(1)', 'ld(2)')}, A(ld(1), ld(2)), 0)*(1-P) + B(X, Y)*P`,
  },
  {
    id: 'fx_spinout', name: 'Scale & Rotate', duration: 0.8,
    // The current clip turns a quarter and shrinks to half while the next one shows through.
    expr: `st(0, P*PI/2); st(1, 1-P*0.5); st(2, X-W/2); st(3, Y-H/2);
      st(4, (ld(2)*cos(ld(0))-ld(3)*sin(ld(0)))/ld(1)+W/2+0.5); st(5, (ld(2)*sin(ld(0))+ld(3)*cos(ld(0)))/ld(1)+H/2+0.5);
      if(${inFrame('ld(4)', 'ld(5)')}, A(ld(4), ld(5)), 0)*(1-P) + B(X, Y)*P`,
  },
  {
    id: 'fx_pixelate', name: 'Pixelate', duration: 0.8,
    expr: `st(0, max(1, (1+49*(4*P*(1-P)))*H/720)); st(1, floor(X/ld(0))*ld(0)+ld(0)/2); st(2, floor(Y/ld(0))*ld(0)+ld(0)/2);
      A(ld(1), ld(2))*(1-P) + B(ld(1), ld(2))*P`,
  },
  {
    id: 'fx_blur', name: 'Blur', duration: 0.8,
    expr: `st(0, (4*P*(1-P))*20*H/720); (${blur9('A', 'ld(0)')})*(1-P) + (${blur9('B', 'ld(0)')})*P`,
  },
  {
    id: 'fx_glitch', name: 'Glitch', duration: 0.6,
    // Rows jump sideways with a red / blue split, strongest in the middle.
    expr: `st(0, (hash(floor(Y/(H*0.015))*1.37+floor(P*30)*7.13)-0.5)*(4*P*(1-P))*0.3*W);
      A(X+ld(0)*C(2, 1, 1), Y)*(1-P) + B(X-ld(0)*C(1, 1, 2), Y)*P`,
  },
  {
    id: 'fx_ripple', name: 'Ripple', duration: 1,
    expr: `st(0, hypot(X-W/2, Y-H/2)/H); st(1, sin((ld(0)-P)*30)*0.02*H*(4*P*(1-P))); st(2, max(ld(0)*H, 0.001));
      st(3, X+(X-W/2)/ld(2)*ld(1)+0.5); st(4, Y+(Y-H/2)/ld(2)*ld(1)+0.5);
      A(ld(3), ld(4))*(1-P) + B(ld(3), ld(4))*P`,
  },
  {
    id: 'fx_swirl', name: 'Swirl', duration: 1,
    // The current clip twists away from the middle; the next one untwists into place.
    expr: `st(0, X-W/2); st(1, Y-H/2); st(2, hypot(ld(0), ld(1))); st(3, atan2(ld(1), ld(0)));
      st(4, 2*PI*max(0, 1-ld(2)/H)); st(5, ld(3)+P*ld(4)); st(6, ld(3)+(1-P)*ld(4));
      A(W/2+ld(2)*cos(ld(5))+0.5, H/2+ld(2)*sin(ld(5))+0.5)*(1-P) + B(W/2+ld(2)*cos(ld(6))+0.5, H/2+ld(2)*sin(ld(6))+0.5)*P`,
  },
  {
    id: 'fx_kaleido', name: 'Kaleidoscope', duration: 1.2,
    // Six mirrored slices around the middle, fading in and out while the clips cross.
    expr: `st(0, hypot(X-W/2, Y-H/2)); st(1, atan2(Y-H/2, X-W/2)+PI); st(2, PI/3);
      st(3, floor(ld(1)/ld(2))); st(4, ld(1)-ld(3)*ld(2)); st(4, if(lt(fract(ld(3)/2), 0.25), ld(2)-ld(4), ld(4)));
      st(5, W/2+ld(0)*cos(ld(4))+0.5); st(6, H/2+ld(0)*sin(ld(4))+0.5); st(7, smooth(0, 1, P)); st(8, (4*P*(1-P)));
      (A(X, Y)*(1-ld(7)) + B(X, Y)*ld(7))*(1-ld(8)) + (A(ld(5), ld(6))*(1-ld(7)) + B(ld(5), ld(6))*ld(7))*ld(8)`,
  },
  {
    id: 'fx_dreamy', name: 'Dreamy', duration: 1.2,
    // A soft glow with a violet tint at the middle of the cross.
    expr: `st(0, (4*P*(1-P))); st(1, 4*H/720);
      st(2, A(X, Y)*(1-ld(0)) + (${box9('A', 'ld(1)')})/9*ld(0)); st(3, B(X, Y)*(1-ld(0)) + (${box9('B', 'ld(1)')})/9*ld(0));
      ld(2)*(1-P) + ld(3)*P + C(26, 13, 38)*ld(0)`,
  },
  {
    id: 'fx_pagecurl', name: 'Page Curl', duration: 1,
    // The page lifts from the right with a shadow on its edge and uncovers the next one.
    expr: `st(0, 1.3-P*1.7); st(1, X/W); st(2, smooth(ld(0)-0.3, ld(0)+0.1, ld(1)));
      st(3, smooth(ld(0), ld(0)+0.2, ld(1))*(1-smooth(ld(0)+0.2, ld(0)+0.4, ld(1))));
      A(X, Y)*(1-ld(3)*0.6)*(1-ld(2)) + B(X, Y)*ld(2)`,
  },
  {
    id: 'fx_warp', name: 'Directional Warp', duration: 0.8,
    expr: `st(0, (4*P*(1-P))*0.1*W*sin(Y/H*10)); A(X+ld(0), Y)*(1-P) + B(X-ld(0), Y)*P`,
  },
  {
    id: 'fx_tiles', name: 'Mosaic Tiles', duration: 1,
    // The frame splits into tiles (largest mid-way, single pixels at both ends) that flip one by one to the next clip.
    expr: `st(0, max(1, H*0.08*(4*P*(1-P)))); st(1, floor(X/ld(0))); st(2, floor(Y/ld(0)));
      st(3, ld(1)*ld(0)+ld(0)/2); st(4, ld(2)*ld(0)+ld(0)/2);
      if(lt(hash(ld(1)*12.9898+ld(2)*78.233), P), B(ld(3), ld(4)), A(ld(3), ld(4)))`,
  },
  {
    id: 'fx_radialblur', name: 'Radial Blur', duration: 0.8,
    expr: `st(0, (4*P*(1-P))*2); (${radial10('A', 'ld(0)')})/10*(1-P) + (${radial10('B', 'ld(0)')})/10*P`,
  },
  {
    id: 'fx_crosshatch', name: 'Crosshatch', duration: 1,
    // Diagonal stripes reveal the next clip, getting finer until it fills the frame.
    expr: `st(0, 5+45*P); st(1, (X*0.7071-Y*0.7071)/100*ld(0)); st(2, gte(fract(ld(1)), 0.5));
      st(3, min(1, ld(2)*smooth(0, 0.6, P) + smooth(0.5, 1, P)));
      A(X, Y)*(1-ld(3)) + B(X, Y)*ld(3)`,
  },
];

export const FX_TRANSITIONS = [
  {
    id: 'fx_mosaic', name: 'Mosaic Wipe', duration: 1,
    // Blocks grow towards the middle of the transition while a ragged edge sweeps left to right.
    expr: `st(0, max(1, floor(H*0.07*sin(PI*P))));
      st(1, floor(X/ld(0))*ld(0)+ld(0)/2);
      st(2, floor(Y/ld(0))*ld(0)+ld(0)/2);
      st(3, W*(-0.25+1.5*P)+(hash(floor(Y/ld(0))+0.5)-0.5)*W*0.35);
      if(lt(ld(1), ld(3)), B(ld(1), ld(2)), A(ld(1), ld(2)))`,
  },
  {
    id: 'fx_snapback', name: 'Snap Back', duration: 0.8,
    // The outgoing clip punches in, the incoming one snaps back from the same zoom.
    expr: `st(0, smooth(0, 0.55, P)); st(1, 1-smooth(0.45, 1, P));
      st(2, 1+1.6*ld(0)*ld(0)); st(3, 1+1.6*ld(1)*ld(1));
      st(4, smooth(0.44, 0.56, P));
      A(W/2+(X-W/2)/ld(2), H/2+(Y-H/2)/ld(2))*(1-ld(4)) + B(W/2+(X-W/2)/ld(3), H/2+(Y-H/2)/ld(3))*ld(4)`,
  },
  {
    id: 'fx_flare', name: 'Flare Wipe', duration: 1.2,
    // A warm lens flare sweeps across and washes the picture out while the clips cross.
    expr: `st(0, smooth(0, 0.5, P)*(1-smooth(0.5, 1, P)));
      st(1, smooth(0.38, 0.62, P));
      st(2, A(X, Y)*(1-ld(1)) + B(X, Y)*ld(1));
      st(3, hypot((X-W*(-0.3+1.6*P))/W, (Y-H*0.38)/H*0.7));
      st(4, min(1, ld(0)*(1.3*exp(-ld(3)*ld(3)*9)+0.45)));
      ld(2) + (C(255, 236, 205)-ld(2))*ld(4)`,
  },
  {
    id: 'fx_comic', name: 'Comic Cut', duration: 0.8,
    // A torn diagonal cut with halftone dots along the tear reveals the next clip.
    expr: `st(0, W*(1.5*P-0.25) + (Y-H/2)*0.35 + (abs(fract(Y/(H*0.07))-0.5)-0.25)*W*0.06);
      st(1, W*0.05*sin(PI*P));
      st(2, X-ld(0));
      st(3, lt(hypot(fract(X/(W*0.014))-0.5, fract(Y/(W*0.014))-0.5), 0.32));
      if(lt(ld(2), -ld(1)), B(X, Y), if(gt(ld(2), ld(1)), A(X, Y), if(ld(3), 25, 245)))`,
  },
  {
    id: 'fx_brush', name: 'Brush Cuts', duration: 1.2,
    // Diagonal brush strokes paint the next clip in, one after another, with ragged ends.
    expr: `st(0, (X*0.8+Y*0.6)/W);
      st(1, floor(((Y*0.8-X*0.6)/H+1.2)*3.2));
      st(2, P*2.1-hash(ld(1)*1.7)*0.8-0.1);
      st(3, (hash(floor(ld(0)*55)+ld(1)*13.1)-0.5)*0.06 + (hash(floor((Y*0.8-X*0.6)/H*90))-0.5)*0.05);
      if(lt(ld(0)+ld(3), ld(2)), B(X, Y), A(X, Y))`,
  },
  {
    id: 'fx_phone', name: 'Phone Reveal', duration: 1.6,
    // A phone rises with the next clip on its screen, then zooms until the screen fills the frame.
    expr: `st(0, smooth(0, 0.5, P)); st(1, smooth(0.55, 1, P));
      st(2, H*0.42+(H*0.08+1)*ld(1)); st(3, H*0.2016+(W*0.5+1-H*0.2016)*ld(1));
      st(4, H*1.6-H*1.1*ld(0)); st(5, H*0.03*(1-ld(1)));
      st(6, ${inRound('W/2', 'ld(4)', 'ld(3)', 'ld(2)', 'H*0.06*(1-ld(1))+0.001')});
      st(7, ${inRound('W/2', 'ld(4)', 'ld(3)-ld(5)', 'ld(2)-ld(5)', 'H*0.05*(1-ld(1))+0.001')});
      st(8, max(2*(ld(3)-ld(5)-ld(1))/W, 2*(ld(2)-ld(5)-ld(1))/H));
      if(ld(7), B(W/2+(X-W/2)/ld(8), H/2+(Y-ld(4))/ld(8)), if(ld(6), C(18, 18, 22), A(X, Y)))`,
  },
  {
    id: 'fx_swipe', name: 'Finger Swipe', duration: 1.6,
    // The clip shrinks into a card, a finger swipes it away and the next card slides in and opens up.
    expr: `st(0, 1-0.38*smooth(0, 0.3, P)); st(1, -W*1.05*smooth(0.32, 0.68, P));
      st(2, 0.62+0.38*smooth(0.72, 1, P)); st(3, W*1.05*(1-smooth(0.32, 0.68, P)));
      st(4, ${inRound('W/2+ld(3)', 'H/2', 'W/2*ld(2)+1', 'H/2*ld(2)+1', 'H*0.07*(1-smooth(0.72, 1, P))+0.001')});
      st(5, ${inRound('W/2+ld(1)', 'H/2', 'W/2*ld(0)+1', 'H/2*ld(0)+1', 'H*0.07*smooth(0, 0.3, P)+0.001')});
      st(6, lt(hypot(X-(W/2+ld(3)+W*0.2*ld(2)), Y-H*0.7), H*0.055)*between(P, 0.28, 0.74));
      if(ld(6), C(238, 192, 160), if(ld(4), B(W/2+(X-W/2-ld(3))/ld(2), H/2+(Y-H/2)/ld(2)), if(ld(5), A(W/2+(X-W/2-ld(1))/ld(0), H/2+(Y-H/2)/ld(0)), 236)))`,
  },
  // From Transition Studio (above).
  ...STUDIO_TRANSITIONS,
];

// Effects that change the picture itself (geq in the export, canvas pixels in the preview).
export const PIXEL_EFFECTS = [
  {
    id: 'fx_vhs', name: 'VHS Noise', icon: '📼',
    // Colour bleed, scan lines and grain all the time; every couple of seconds a tracking burst bends the lines.
    expr: `st(0, lt(fract(T/2.3), 0.12) + gt(hash(floor(T*5)+0.3), 0.93));
      st(1, (sin(Y/H*34+T*42)*0.014 + (hash(floor(Y/(H*0.025))+floor(T*30)*0.37)-0.5)*0.05)*W*min(ld(0), 1) + sin(Y/H*7+T*3)*W*0.0016);
      st(2, W*(0.0035+0.006*min(ld(0), 1)));
      st(3, S(X+ld(1)+C(ld(2), 0, -ld(2)), Y));
      (ld(3)*(1-0.22*min(ld(0), 1)) + 40*min(ld(0), 1) + C(-6, 0, 12) + (hash(X*0.37+Y*1.31+floor(T*30)*7.1)-0.5)*30)
        * (1-0.12*fract(floor(Y/max(1, H/240))/2)*2)`,
  },
  {
    id: 'fx_striped', name: 'Striped Erosion', icon: '▤',
    // Glitch bursts: horizontal bands tear sideways, with magenta streaks and colour fringes.
    expr: `st(0, gt(hash(floor(T*6)+0.7), 0.55));
      st(1, hash(floor(Y/(H/22))*3.1+floor(T*12)*0.77));
      st(2, if(gt(ld(1), 0.7), (ld(1)-0.85)*W*0.7, 0)*ld(0));
      if(ld(0)*gt(ld(1), 0.955), C(205, 70, 255), S(X+ld(2)+C(W*0.006, 0, -W*0.006)*ld(0), Y))`,
  },
  {
    id: 'fx_bwgrit', name: 'BW Grit', icon: '🎞',
    // Hard black-and-white film: contrast, grain, flicker, frame jitter, scratches and dust.
    expr: `st(0, (hash(floor(T*12)+0.2)-0.5)*W*0.005);
      st(1, (L(X+ld(0), Y)-128)*1.4+128);
      st(1, ld(1)*(0.9+0.1*hash(floor(T*24)+3.3)) + (hash(X*0.71+Y*1.93+floor(T*24)*3.3)-0.5)*44);
      st(2, lt(abs(X-W*hash(floor(T*8)+11.1)), W*0.0016)*gt(hash(floor(T*8)+5.5), 0.35));
      st(3, gt(hash(floor(X/(W*0.005))*7.7+floor(Y/(W*0.005))*3.1+floor(T*12)*1.3), 0.9986));
      if(ld(2), 232, if(ld(3), 18, ld(1)))`,
  },
  {
    id: 'fx_zoomblast', name: 'Zoom Blast', icon: '💥',
    // The clip starts zoomed in and rushes back with a radial blur (first 0.7 s).
    expr: `if(gt(T, 0.7), S(X, Y),
      st(0, 1+2.2*(1-smooth(0, 0.7, T))^2);
      (S(W/2+(X-W/2)/ld(0), H/2+(Y-H/2)/ld(0)) + S(W/2+(X-W/2)/(ld(0)*1.05), H/2+(Y-H/2)/(ld(0)*1.05))
        + S(W/2+(X-W/2)/(ld(0)*1.1), H/2+(Y-H/2)/(ld(0)*1.1)) + S(W/2+(X-W/2)/(ld(0)*1.15), H/2+(Y-H/2)/(ld(0)*1.15)))/4)`,
  },
];

// ---- Effects drawn on top of the clip (canvas; the export renders them with the text layer). ----
const rnd = (n) => { const s = Math.sin(n * 12.9898 + 78.233) * 43758.5453; return s - Math.floor(s); };

function drawSnow(ctx, W, H, t) {
  ctx.save();
  ctx.lineCap = 'round';
  for (let i = 0; i < 170; i++) {
    const depth = 0.35 + rnd(i * 3.7) * 0.65; // nearer flakes are bigger, faster and blurrier
    const speed = (0.18 + 0.35 * depth) * H;
    const y = ((rnd(i * 1.3) * H + t * speed) % (H * 1.1)) - H * 0.05;
    const x = ((rnd(i * 7.1) * W + t * W * 0.06 * depth + Math.sin(t * 1.7 + i) * W * 0.01) % (W * 1.05)) - W * 0.02;
    const r = Math.max(1, H * 0.0035 * depth);
    ctx.strokeStyle = `rgba(255,255,255,${0.35 + 0.55 * depth})`;
    ctx.lineWidth = r;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - W * 0.004 * depth, y - speed * 0.02);
    ctx.stroke();
  }
  ctx.restore();
}

function star(ctx, x, y, s, a) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, s);
  g.addColorStop(0, `rgba(255,255,255,${a})`);
  g.addColorStop(0.15, `rgba(225,240,255,${a * 0.8})`);
  g.addColorStop(1, 'rgba(160,200,255,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, s, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = `rgba(255,255,255,${a * 0.9})`;
  ctx.lineWidth = Math.max(1, s * 0.05);
  for (const [dx, dy, k] of [[1, 0, 2.2], [0, 1, 2.2], [0.7, 0.7, 1], [0.7, -0.7, 1]]) {
    ctx.beginPath();
    ctx.moveTo(x - dx * s * k, y - dy * s * k);
    ctx.lineTo(x + dx * s * k, y + dy * s * k);
    ctx.stroke();
  }
}

function drawLimelight(ctx, W, H, t) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 16; i++) {
    const period = 1.6 + rnd(i * 2.3) * 1.8;
    const phase = ((t + rnd(i * 5.1) * period) % period) / period;
    const a = Math.sin(Math.PI * phase) ** 2;
    if (a < 0.02) continue;
    const x = W * rnd(i * 9.7 + Math.floor((t + rnd(i * 5.1) * period) / period) * 0.37);
    const y = H * rnd(i * 4.4 + Math.floor((t + rnd(i * 5.1) * period) / period) * 0.91) * 0.85;
    star(ctx, x, y, H * (0.012 + 0.03 * rnd(i * 1.9)) * (0.6 + 0.4 * a), a);
  }
  ctx.restore();
}

function drawFire(ctx, W, H, t, heat = 1) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const glow = ctx.createLinearGradient(0, H, 0, H * 0.55);
  glow.addColorStop(0, `rgba(255,110,20,${0.55 * heat})`);
  glow.addColorStop(1, 'rgba(255,60,0,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, H * 0.55, W, H * 0.45);
  for (let i = 0; i < 260; i++) {
    const life = 0.7 + rnd(i * 2.9) * 0.8;
    const age = ((t + rnd(i * 6.1) * life) % life) / life; // 0 just born .. 1 gone
    const x = W * rnd(i * 3.3) + Math.sin(t * 3 + i) * W * 0.01 * age;
    const y = H * (1.02 - age * (0.22 + 0.25 * rnd(i * 8.8)) * heat);
    const r = H * (0.05 + 0.05 * rnd(i * 1.1)) * (1 - age * 0.7);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const a = (1 - age) * 0.5;
    g.addColorStop(0, `rgba(255,${200 - age * 120},${60 - age * 50},${a})`);
    g.addColorStop(1, 'rgba(255,40,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawBurning(ctx, W, H, t) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const f = 0.75 + 0.25 * Math.sin(t * 9) * Math.sin(t * 5.3 + 1);
  for (const [cx, cy, r] of [[0, H, H * 0.9], [W, H * 0.9, H * 0.8], [W * 0.5, H * 1.1, H * 0.7]]) {
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, `rgba(255,150,40,${0.6 * f})`);
    g.addColorStop(0.5, `rgba(255,80,10,${0.25 * f})`);
    g.addColorStop(1, 'rgba(255,40,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
  for (let i = 0; i < 60; i++) { // embers
    const life = 1.5 + rnd(i * 4.1) * 1.5;
    const age = ((t + rnd(i * 7.3) * life) % life) / life;
    const x = W * rnd(i * 2.2) + Math.sin(t * 2 + i) * W * 0.03;
    const y = H * (1 - age * 0.9);
    ctx.fillStyle = `rgba(255,${170 + 60 * rnd(i)},80,${(1 - age) * 0.9})`;
    ctx.beginPath();
    ctx.arc(x, y, Math.max(1, H * 0.003 * (1 + rnd(i * 9))), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export const OVERLAY_EFFECTS = [
  { id: 'fx_snow', name: 'Snow Storm', icon: '❄', draw: drawSnow },
  { id: 'fx_limelight', name: 'Limelight', icon: '✦', draw: drawLimelight },
  { id: 'fx_fire', name: 'Fire Burn', icon: '🔥', draw: (c, W, H, t) => drawFire(c, W, H, t, 1) },
  { id: 'fx_burning', name: 'Burning Glow', icon: '🌅', draw: drawBurning },
];

export const isPixelFx = (id) => PIXEL_EFFECTS.some((e) => e.id === id);
export const isOverlayFx = (id) => OVERLAY_EFFECTS.some((e) => e.id === id);
export const fxTransition = (id) => FX_TRANSITIONS.find((t) => t.id === id);
