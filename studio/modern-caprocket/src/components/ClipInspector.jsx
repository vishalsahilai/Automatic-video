import React, { useEffect, useState } from 'react';
import {
  AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignStartHorizontal, AlignStartVertical,
  Pipette, RotateCcw,
} from 'lucide-react';
import { clipLen, formatTime, uid } from '../store.js';
import { FILTERS, TRANSITIONS } from '../effects.js';
import {
  BLEND_MODES, DEFAULT_CHROMA, DEFAULT_MASK, DEFAULT_TRANSFORM, MASK_SHAPES, chromaOf, maskOf, scaleXY, transformOf,
} from '../visual.js';
import Slider from './Slider.jsx';
import KeyNav from './KeyNav.jsx';
import AnimationPanel from './AnimationPanel.jsx';
import GradePanel from './GradePanel.jsx';
import { baseAt, editAt } from '../anim.js';

const pct = (v) => `${Math.round(v * 100)}%`;
const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

function Section({ title, onReset, children, check, keys }) {
  return (
    <section className="ci-section">
      <div className="ci-head">
        {check}
        <b>{title}</b>
        {keys}
        {onReset && <button className="icon-btn sm" aria-label={`Reset ${title}`} title="Reset" onClick={onReset}><RotateCcw size={13} /></button>}
      </div>
      {children}
    </section>
  );
}

function NumBox({ label, value, onChange, step = 1, suffix }) {
  return (
    <label className="numbox">
      <span>{label}</span>
      <input type="number" step={step} value={Number(Number(value).toFixed(2))}
        onChange={(e) => e.target.value !== '' && onChange(Number(e.target.value))} />
      {suffix && <i>{suffix}</i>}
    </label>
  );
}

function MaskIcon({ type }) {
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6 };
  const shapes = {
    none: <path d="M6 6l20 20" {...p} />,
    split: <><rect x="4" y="4" width="24" height="24" rx="2" {...p} /><path d="M4 16h24" {...p} /></>,
    filmstrip: <><rect x="4" y="4" width="24" height="24" rx="2" {...p} /><path d="M4 11h24M4 21h24" {...p} /></>,
    circle: <circle cx="16" cy="16" r="10" {...p} />,
    rectangle: <rect x="7" y="9" width="18" height="14" rx="1" {...p} />,
    star: <path d="M16 5l3.2 7 7.3.6-5.6 4.8 1.8 7.3L16 20.8 9.3 24.7l1.8-7.3-5.6-4.8 7.3-.6z" {...p} />,
    heart: <path d="M16 26C5 18 6 9 11 8c3-.6 4.4 1.6 5 3 .6-1.4 2-3.6 5-3 5 1 6 10-5 18z" {...p} />,
    text: <path d="M9 8h14M16 8v17" {...p} />,
  };
  return <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true">{shapes[type]}</svg>;
}

// Auto removal (AI, like CapCut's): the people in a video are found on this PC (the model downloads once, about
// 15 MB) and a matte is made once per video; then the background is transparent in the preview and the export.
function AutoRemoval({ clip, media, set, dispatch }) {
  const [job, setJob] = useState(null); // { stage: 'download' | 'matte', fraction } while working
  const [error, setError] = useState('');
  useEffect(() => window.api.onMattingProgress((p) => { if (p.path === media.path) setJob({ stage: p.stage, fraction: p.fraction }); }), [media.path]);
  const isVideo = media.type === 'video';
  const ready = !!media.matte;
  const on = !!clip.bgRemove && ready;
  const run = async () => {
    setError('');
    setJob({ stage: 'matte', fraction: 0 });
    const { path, width, height, duration, fps, hdr } = media;
    const res = await window.api.mattingRun({ path, width, height, duration, fps, hdr });
    setJob(null);
    if (res.matte) {
      dispatch({ type: 'mediaVisuals', path, patch: { matte: res.matte } });
      set({ bgRemove: true });
    } else if (res.error) setError(res.error);
  };
  const toggle = (checked) => {
    if (!checked) return set({ bgRemove: false });
    if (ready) return set({ bgRemove: true });
    return run();
  };
  const pctOf = (f) => `${Math.round((f || 0) * 100)}%`;
  return (
    <Section title="Auto removal"
      check={<input type="checkbox" aria-label="Auto removal" checked={on || !!job} disabled={!isVideo || !!job} onChange={(e) => toggle(e.target.checked)} />}>
      <p className="dim small">
        {isVideo ? 'AI finds the people in the video and removes the background, without a green screen. Runs on this PC.' : 'Auto removal works on videos.'}
      </p>
      {job && (
        <div className="progress-block" aria-live="polite">
          <span>{job.stage === 'download' ? `Downloading the AI model (15 MB)… ${pctOf(job.fraction)}` : `Removing the background… ${pctOf(job.fraction)}`}</span>
          <div className="progress"><div style={{ width: pctOf(job.fraction) }} /></div>
          <button className="btn btn-sm" onClick={() => window.api.mattingCancel()}>Cancel</button>
        </div>
      )}
      {!job && isVideo && !ready && <p className="dim small">The first time takes a while (about 3 times the video's length on a laptop); then it is instant.</p>}
      {error && <p className="error-text">{error}</p>}
    </Section>
  );
}

// Stabilize (like CapCut): the clip's part of the video is steadied by the main process (vid.stab) into a new file,
// which the clip then plays. clip.stabilize keeps the level and the original { mediaId, in, out }, so Off (or
// another level) starts again from the original.
const STAB_LEVELS = [['off', 'Off'], ['minimal', 'Minimal crop'], ['recommended', 'Recommended'], ['most', 'Most stable']];
function Stabilize({ clip, media, project, set, dispatch }) {
  const [job, setJob] = useState(null); // { fraction } while working
  const [error, setError] = useState('');
  const st = clip.stabilize || null;
  const orig = st ? project.media.find((m) => m.id === st.mediaId) : media;
  useEffect(() => window.api.onStabilizeProgress((p) => { if (p.path === orig?.path) setJob({ fraction: p.fraction }); }), [orig?.path]);
  if (!orig || orig.type !== 'video') return null;
  const choose = async (level) => {
    setError('');
    if (level === 'off') {
      if (st) set({ mediaId: st.mediaId, in: st.in, out: st.out, stabilize: null });
      return;
    }
    const from = st ? st.in : clip.in;
    const to = st ? st.out : clip.out;
    setJob({ fraction: 0 });
    const res = await window.api.stabilizeRun({ path: orig.path, duration: orig.duration, hdr: orig.hdr }, from, to, level);
    setJob(null);
    if (res.canceled) return;
    if (res.error) return setError(res.error);
    let m = project.media.find((x) => x.path === res.path);
    if (!m) {
      m = { ...res, id: uid() };
      dispatch({ type: 'addMedia', items: [m] });
    }
    set({ mediaId: m.id, in: 0, out: m.duration, stabilize: { level, mediaId: st ? st.mediaId : clip.mediaId, in: from, out: to } });
  };
  return (
    <Section title="Stabilize">
      <p className="dim small">Steadies shaky camera footage, like a gimbal. The picture is zoomed in a little to hide the moving edges.</p>
      <div className="seg-tabs small stab-levels" role="radiogroup" aria-label="Stabilize">
        {STAB_LEVELS.map(([id, name]) => (
          <button key={id} role="radio" aria-checked={(st?.level || 'off') === id} className={(st?.level || 'off') === id ? 'on' : ''}
            disabled={!!job} onClick={() => choose(id)}>{name}</button>
        ))}
      </div>
      {job && (
        <div className="progress-block" aria-live="polite">
          <span>{job.fraction < 0.5 ? 'Analyzing the camera shake…' : 'Stabilizing…'} {Math.round(job.fraction * 100)}%</span>
          <div className="progress"><div style={{ width: `${Math.round(job.fraction * 100)}%` }} /></div>
          <button className="btn btn-sm" onClick={() => window.api.stabilizeCancel()}>Cancel</button>
        </div>
      )}
      {error && <p className="error-text">{error}</p>}
    </Section>
  );
}

// Properties of a picture clip (main track or overlay), laid out like CapCut's clip panel.
// time: playhead; start: where the clip starts on the timeline (values and keyframes follow the playhead).
export default function ClipInspector({ clip, media, project, set, dispatch, track, time = 0, start = 0, onSeek = () => {} }) {
  const [tab, setTab] = useState('video');
  const [sub, setSub] = useState('basic');
  const S = (p) => <Slider dispatch={dispatch} {...p} />;
  const W = project.width;
  const H = project.height;
  const isVideo = media?.type === 'video';

  const len = clipLen(clip);
  const fps = project.fps || 30;
  const inside = time >= start - 1e-6 && time <= start + len + 1e-6;
  const lt = inside ? Math.min(len, Math.max(0, time - start)) : null;
  // Values at the playhead (keyframes applied); an edit of a keyframed value adds a keyframe there.
  const at = baseAt(clip, lt ?? 0);
  const t = { ...transformOf(clip), scale: at.scale, x: at.x, y: at.y, rot: at.rot };
  const { sx } = scaleXY(t);
  const setT = (patch) => set(editAt(clip, patch, lt ?? 0));
  const keys = (props, label) => (
    <KeyNav clip={clip} props={props} lt={lt} start={start} fps={fps} set={set} onSeek={onSeek} label={label} />
  );
  const dropKeys = (props) => {
    const k = { ...(clip.keyframes || {}) };
    props.forEach((p) => delete k[p]);
    return k;
  };
  const chroma = chromaOf(clip);
  const setC = (patch) => set({ chroma: { ...chroma, ...patch } });
  const mask = maskOf(clip);
  const setM = (patch) => set({ mask: { ...mask, ...patch } });

  // Align the scaled picture to a frame edge or center (rotation ignored, as in CapCut).
  const fitW = media?.width ? Math.min(1, (media.width / media.height) / (W / H)) : 1;
  const fitH = media?.width ? Math.min(1, (media.height / media.width) / (H / W)) : 1;
  const { sx: ex, sy: ey } = scaleXY(t);
  const edgeX = (1 - fitW * ex) / 2;
  const edgeY = (1 - fitH * ey) / 2;
  const align = [
    ['Align left', AlignStartVertical, { x: -edgeX }],
    ['Align center horizontally', AlignCenterVertical, { x: 0 }],
    ['Align right', AlignEndVertical, { x: edgeX }],
    ['Align top', AlignStartHorizontal, { y: -edgeY }],
    ['Align center vertically', AlignCenterHorizontal, { y: 0 }],
    ['Align bottom', AlignEndHorizontal, { y: edgeY }],
  ];

  const pickColor = async () => {
    if (!window.EyeDropper) return;
    try {
      const r = await new window.EyeDropper().open();
      setC({ on: true, color: r.sRGBHex });
    } catch {
      // canceled
    }
  };

  const tabs = [['video', 'Video'], ['animation', 'Animation'], ...(isVideo ? [['audio', 'Audio'], ['speed', 'Speed']] : []), ['adjust', 'Adjust']];

  return (
    <div className="clip-inspector">
      <div className="ci-tabs" role="tablist">
        {tabs.map(([id, name]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{name}</button>
        ))}
      </div>
      <div className="info">{media?.name}<br />
        <span className="dim">{media?.width}×{media?.height}{isVideo ? ` · ${formatTime(media.duration)}` : ' · photo'} · on timeline: {clipLen(clip).toFixed(2)}s</span>
      </div>

      {tab === 'video' && (
        <>
          <div className="seg-tabs small" role="tablist">
            {[['basic', 'Basic'], ['removebg', 'Remove BG'], ['mask', 'Mask']].map(([id, name]) => (
              <button key={id} role="tab" aria-selected={sub === id} className={sub === id ? 'on' : ''} onClick={() => setSub(id)}>{name}</button>
            ))}
          </div>

          {sub === 'basic' && (
            <>
              <Section title="Transform" keys={keys(['scale', 'x', 'y', 'rot'], 'transform')}
                onReset={() => set({ transform: { ...DEFAULT_TRANSFORM }, keyframes: dropKeys(['scale', 'x', 'y', 'rot']) })}>
                {S({ label: 'Scale', value: t.scale, min: 0.05, max: 4, step: 0.01, fmt: pct, onChange: (scale) => setT({ scale }), extra: keys(['scale'], 'scale') })}
                <label className="field row">
                  <span>Uniform scale</span>
                  <input type="checkbox" className="switch" checked={t.uniform} onChange={(e) => setT({ uniform: e.target.checked })} />
                </label>
                {!t.uniform && (
                  <>
                    {S({ label: 'Scale width', value: t.scaleX, min: 0.05, max: 4, step: 0.01, fmt: pct, onChange: (scaleX) => setT({ scaleX }) })}
                    {S({ label: 'Scale height', value: t.scaleY, min: 0.05, max: 4, step: 0.01, fmt: pct, onChange: (scaleY) => setT({ scaleY }) })}
                  </>
                )}
                <div className="numrow keyed">
                  <span className="numrow-label">Position</span>
                  <NumBox label="X" value={Math.round(t.x * W)} onChange={(v) => setT({ x: v / W })} />
                  <NumBox label="Y" value={Math.round(t.y * H)} onChange={(v) => setT({ y: v / H })} />
                  {keys(['x', 'y'], 'position')}
                </div>
                <div className="numrow keyed">
                  <span className="numrow-label">Rotate</span>
                  <NumBox label="" value={t.rot} step={1} suffix="°" onChange={(rot) => setT({ rot })} />
                  <input type="range" className="rot-range" min="-180" max="180" step="1" value={t.rot} aria-label="Rotate"
                    onPointerDown={() => dispatch({ type: 'beginGesture' })} onPointerUp={() => dispatch({ type: 'endGesture' })}
                    onChange={(e) => setT({ rot: Number(e.target.value) })} />
                  {keys(['rot'], 'rotation')}
                </div>
                <div className="align-row" role="group" aria-label="Align">
                  {align.map(([label, Icon, patch]) => (
                    <button key={label} className="icon-btn" aria-label={label} title={label} onClick={() => setT(patch)}><Icon size={15} /></button>
                  ))}
                </div>
                <span className="dim small">Scale {pct(sx)} · ◇ adds a keyframe at the playhead: the clip moves from one keyframe to the next</span>
              </Section>
              {media && <Stabilize clip={clip} media={media} project={project} set={set} dispatch={dispatch} />}
              <Section title="Blend" onReset={() => set({ blend: 'normal', opacity: 1, keyframes: dropKeys(['opacity']) })}>
                <label className="field">
                  <span>Mode</span>
                  <select value={clip.blend || 'normal'} onChange={(e) => set({ blend: e.target.value })}>
                    {BLEND_MODES.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </label>
                {S({ label: 'Opacity', value: at.opacity, min: 0, max: 1, step: 0.01, fmt: pct, onChange: (opacity) => setT({ opacity }), extra: keys(['opacity'], 'opacity') })}
              </Section>
            </>
          )}

          {sub === 'removebg' && media && <AutoRemoval clip={clip} media={media} set={set} dispatch={dispatch} />}
          {sub === 'removebg' && (
            <Section title="Chroma key" onReset={() => set({ chroma: { ...DEFAULT_CHROMA } })}
              check={<input type="checkbox" aria-label="Chroma key" checked={chroma.on} onChange={(e) => setC({ on: e.target.checked })} />}>
              <p className="dim small">Removes a solid background color, such as a green screen.</p>
              <div className="numrow">
                <span className="numrow-label">Color</span>
                <input type="color" value={chroma.color} aria-label="Key color" onChange={(e) => setC({ on: true, color: e.target.value })} />
                {window.EyeDropper && (
                  <button className="btn btn-sm" onClick={pickColor} title="Pick a color from the screen"><Pipette size={13} /> Pick</button>
                )}
                <span className="chips">
                  {['#00ff00', '#00b140', '#0047bb', '#ffffff', '#000000'].map((c) => (
                    <button key={c} className="swatch" style={{ background: c }} aria-label={`Key ${c}`} onClick={() => setC({ on: true, color: c })} />
                  ))}
                </span>
              </div>
              {S({ label: 'Intensity', value: chroma.intensity, min: 0, max: 100, step: 1, onChange: (intensity) => setC({ intensity }) })}
              {S({ label: 'Feather edge', value: chroma.feather, min: 0, max: 100, step: 1, onChange: (feather) => setC({ feather }) })}
              {S({ label: 'Remove color spill', value: chroma.spill, min: 0, max: 100, step: 1, onChange: (spill) => setC({ spill }) })}
            </Section>
          )}

          {sub === 'mask' && (
            <>
              <Section title="Mask" onReset={() => set({ mask: { ...DEFAULT_MASK } })}>
                <div className="mask-grid">
                  {[{ id: 'none', name: 'None' }, ...MASK_SHAPES].map((m) => (
                    <button key={m.id} className={`mask-tile ${mask.type === m.id ? 'on' : ''}`} aria-pressed={mask.type === m.id}
                      onClick={() => setM(['circle', 'star', 'heart'].includes(m.id)
                        ? { type: m.id, h: Math.min(2, (mask.w * W) / H) } // square in pixels, like CapCut
                        : { type: m.id })}>
                      <MaskIcon type={m.id} /><span>{m.name}</span>
                    </button>
                  ))}
                </div>
              </Section>
              {mask.type !== 'none' && (
                <Section title="Mask settings">
                  {mask.type === 'text' && (
                    <label className="field">
                      <span>Text</span>
                      <input type="text" value={mask.text} onChange={(e) => setM({ text: e.target.value })} />
                    </label>
                  )}
                  <div className="numrow">
                    <span className="numrow-label">Position</span>
                    <NumBox label="X" value={Math.round(mask.x * W)} onChange={(v) => setM({ x: v / W })} />
                    <NumBox label="Y" value={Math.round(mask.y * H)} onChange={(v) => setM({ y: v / H })} />
                  </div>
                  {S({ label: 'Rotate', value: mask.rot, min: -180, max: 180, step: 1, fmt: (v) => `${v}°`, onChange: (rot) => setM({ rot }) })}
                  {mask.type !== 'split' && S({ label: mask.type === 'filmstrip' ? 'Band height' : 'Height', value: mask.h, min: 0.02, max: 2, step: 0.01, fmt: pct, onChange: (h) => setM({ h }) })}
                  {!['split', 'filmstrip', 'text'].includes(mask.type) && S({ label: 'Width', value: mask.w, min: 0.02, max: 2, step: 0.01, fmt: pct, onChange: (w) => setM({ w }) })}
                  {mask.type === 'rectangle' && S({ label: 'Round corners', value: mask.round, min: 0, max: 1, step: 0.01, fmt: pct, onChange: (round) => setM({ round }) })}
                  {S({ label: 'Feather', value: mask.feather, min: 0, max: 100, step: 1, onChange: (feather) => setM({ feather }) })}
                  <label className="field row">
                    <span>Invert</span>
                    <input type="checkbox" checked={mask.invert} onChange={(e) => setM({ invert: e.target.checked })} />
                  </label>
                </Section>
              )}
              {mask.type !== 'none' && (
                <Section title="Outline and glow" onReset={() => setM({ stroke: 0, strokeColor: DEFAULT_MASK.strokeColor, glow: 0, glowColor: DEFAULT_MASK.glowColor, glowStrength: DEFAULT_MASK.glowStrength })}>
                  <div className="numrow">
                    <span className="numrow-label">Stroke</span>
                    <input type="color" value={mask.strokeColor} aria-label="Stroke color" onChange={(e) => setM({ strokeColor: e.target.value, stroke: mask.stroke || 6 })} />
                    <span className="chips">
                      {['#ffffff', '#000000', '#ec4899', '#facc15', '#22d3ee'].map((c) => (
                        <button key={c} className="chip-color" style={{ background: c }} aria-label={`Stroke ${c}`} onClick={() => setM({ strokeColor: c, stroke: mask.stroke || 6 })} />
                      ))}
                    </span>
                  </div>
                  {S({ label: 'Stroke width', value: mask.stroke, min: 0, max: 40, step: 1, fmt: (v) => (v ? `${v}px` : 'Off'), onChange: (stroke) => setM({ stroke }) })}
                  <div className="numrow">
                    <span className="numrow-label">Glow</span>
                    <input type="color" value={mask.glowColor} aria-label="Glow color" onChange={(e) => setM({ glowColor: e.target.value, glow: mask.glow || 20 })} />
                    <span className="chips">
                      {['#ec4899', '#a855f7', '#22d3ee', '#22c55e', '#facc15', '#ffffff'].map((c) => (
                        <button key={c} className="chip-color" style={{ background: c }} aria-label={`Glow ${c}`} onClick={() => setM({ glowColor: c, glow: mask.glow || 20 })} />
                      ))}
                    </span>
                  </div>
                  {S({ label: 'Glow size', value: mask.glow, min: 0, max: 80, step: 1, fmt: (v) => (v ? `${v}px` : 'Off'), onChange: (glow) => setM({ glow }) })}
                  {mask.glow > 0 && S({ label: 'Glow strength', value: mask.glowStrength, min: 5, max: 100, step: 1, fmt: (v) => `${v}%`, onChange: (glowStrength) => setM({ glowStrength }) })}
                </Section>
              )}
            </>
          )}
        </>
      )}

      {tab === 'animation' && <AnimationPanel clip={clip} len={len} set={set} dispatch={dispatch} />}

      {tab === 'audio' && (
        <Section title="Basic">
          {S({ label: 'Volume', value: clip.volume ?? 1, max: 2, fmt: pct, onChange: (volume) => set({ volume }) })}
          <label className="field row">
            <span>Mute</span>
            <input type="checkbox" checked={!!clip.muted} onChange={(e) => set({ muted: e.target.checked })} />
          </label>
        </Section>
      )}

      {tab === 'speed' && (
        <Section title="Standard">
          <label className="field">
            <span>Speed <b>{clip.speed || 1}×</b></span>
            <div className="chips">
              {SPEEDS.map((s) => (
                <button key={s} className={`chip ${(clip.speed || 1) === s ? 'on' : ''}`} onClick={() => set({ speed: s })}>{s}×</button>
              ))}
            </div>
          </label>
          <div className="numrow">
            <span className="numrow-label">Source</span>
            <NumBox label="In" step={0.1} value={clip.in} onChange={(v) => set({ in: Math.max(0, Math.min(v, clip.out - 0.1)) })} />
            <NumBox label="Out" step={0.1} value={clip.out} onChange={(v) => set({ out: Math.max(clip.in + 0.1, Math.min(v, media?.duration ?? v)) })} />
          </div>
        </Section>
      )}

      {tab === 'adjust' && (
        <>
          {track === 'overlay' && (
            <Section title="Timeline">
              <div className="numrow">
                <span className="numrow-label">Start</span>
                <NumBox label="" step={0.1} suffix="s" value={clip.start} onChange={(v) => set({ start: Math.max(0, v) })} />
              </div>
            </Section>
          )}
          {!isVideo && (
            <Section title="Photo">
              <div className="numrow">
                <span className="numrow-label">Duration</span>
                <NumBox label="" step={0.1} suffix="s" value={clip.out} onChange={(v) => set({ in: 0, out: Math.max(0.1, v) })} />
              </div>
            </Section>
          )}
          <Section title="Filter" onReset={() => set({ filter: 'none' })}>
            <select value={clip.filter || 'none'} aria-label="Filter" onChange={(e) => set({ filter: e.target.value })}>
              {FILTERS.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          </Section>
          <Section title="Basic">
            <GradePanel grade={clip.grade} adjust={clip.adjust} dispatch={dispatch} autoFrom={media ? { media, clip } : undefined}
              onGrade={(grade) => set({ grade })} onAdjust={(adjust) => set({ adjust })}
              onApplyAll={() => dispatch({ type: 'updateMany', updates: [
                ...project.videoClips.filter((c) => !c.gap).map((c) => ({ track: 'video', id: c.id, patch: { grade: { ...(clip.grade || {}) }, adjust: { ...(clip.adjust || {}) } } })),
                ...(project.overlayClips || []).map((c) => ({ track: 'overlay', id: c.id, patch: { grade: { ...(clip.grade || {}) }, adjust: { ...(clip.adjust || {}) } } })),
              ] })} />
          </Section>
          {track === 'video' && (
            <Section title="Transition in">
              <select value={clip.transition?.type || 'none'} aria-label="Transition in"
                onChange={(e) => set({ transition: e.target.value === 'none' ? null : { type: e.target.value, duration: clip.transition?.duration || 0.5 } })}>
                {[{ id: 'none', name: 'None' }, ...TRANSITIONS].map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
              {clip.transition && S({
                label: 'Duration', value: clip.transition.duration, min: 0.2, max: 2, step: 0.1, fmt: (v) => `${v.toFixed(1)}s`,
                onChange: (d) => set({ transition: { ...clip.transition, duration: d } }),
              })}
            </Section>
          )}
          {!!clip.effects?.length && <div className="dim">Effects: {clip.effects.join(', ')}</div>}
        </>
      )}
    </div>
  );
}
