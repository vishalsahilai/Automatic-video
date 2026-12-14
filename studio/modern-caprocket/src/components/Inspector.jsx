import CameraEffectInspector from './CameraEffectInspector.jsx';
import {isCameraEffect} from '../cameraEffects.js';
import React from 'react';
import { ArrowLeftRight, Film, Info, Layers, Music, RotateCcw, Settings2, Smile, Sparkles, Type } from 'lucide-react';
import { clipLen, formatTime, parseEffectKey, videoLayout } from '../store.js';
import { ANIMATIONS, EFFECTS, RATIOS, TRANSITIONS, sizeFor } from '../effects.js';
import Slider from './Slider.jsx';
import TextInspector from './TextInspector.jsx';
import ClipInspector from './ClipInspector.jsx';
import { isLookPatch, lookAction, selectedPictures } from '../look.js';

function Num({ label, value, onChange, step = 0.1, min, max }) {
  return (
    <label className="field">
      <span>{label}</span>
      <input type="number" value={Number(Number(value).toFixed(2))} step={step} min={min} max={max}
        onChange={(e) => e.target.value !== '' && onChange(Number(e.target.value))} />
    </label>
  );
}

function Select({ label, value, options, onChange }) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
    </label>
  );
}

function Color({ label, value, onChange }) {
  return (
    <label className="field row">
      <span>{label}</span>
      <input type="color" value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

const pct = (v) => `${Math.round(v * 100)}%`;

function ProjectDetails({ project, dispatch, duration }) {
  const set = (patch) => dispatch({ type: 'setProject', patch });
  const setFormat = (ratio, resolution) => set({ ratio, resolution, ratioLocked: project.ratioLocked || ratio !== project.ratio, ...sizeFor(ratio, resolution) });
  return (
    <div className="fields">
      <label className="field">
        <span>Name</span>
        <input type="text" value={project.name} onChange={(e) => set({ name: e.target.value })} />
      </label>
      <Select label="Aspect ratio" value={project.ratio}
        options={Object.keys(RATIOS).map((r) => ({ id: r, name: r }))} onChange={(r) => setFormat(r, project.resolution)} />
      <Select label="Resolution" value={String(project.resolution)}
        options={[{ id: '480', name: '480p' }, { id: '720', name: '720p (HD)' }, { id: '1080', name: '1080p (Full HD)' }, { id: '1440', name: '1440p (2K)' }, { id: '2160', name: '2160p (4K)' }]}
        onChange={(r) => setFormat(project.ratio, Number(r))} />
      <Select label="Frame rate" value={String(project.fps)}
        options={[24, 25, 30, 50, 60].map((f) => ({ id: String(f), name: `${f} fps` }))} onChange={(f) => set({ fps: Number(f) })} />
      <Select label="Export quality" value={String(project.crf || 20)}
        options={[{ id: '28', name: 'Light' }, { id: '23', name: 'Standard' }, { id: '20', name: 'High' }, { id: '16', name: 'Very high' }]}
        onChange={(c) => set({ crf: Number(c) })} />
      <Color label="Background" value={project.background} onChange={(background) => set({ background })} />
      <div className="info dim">
        {project.width}×{project.height} · {formatTime(duration)}<br />
        {project.videoClips.length} clips · {project.textClips.length} texts · {project.stickerClips.length} stickers · {project.audioClips.length} audio
      </div>
    </div>
  );
}

// A selected transition (its marker on the timeline), like CapCut's Transition panel.
function TransitionPanel({ project, selection, dispatch }) {
  const clips = project.videoClips;
  const i = clips.findIndex((c) => c.id === selection.id);
  const clip = clips[i];
  const tr = clip && clip.transition;
  if (!tr) return <div className="fields"><div className="info dim">This transition was removed.</div></div>;
  const def = TRANSITIONS.find((t) => t.id === tr.type);
  const set = (transition) => dispatch({ type: 'update', track: 'video', id: clip.id, patch: { transition } });
  // A transition can use at most half of each clip it joins.
  const max = Math.max(0.2, Math.min(clipLen(clip), clipLen(clips[i - 1])) / 2);
  const others = clips.filter((c, k) => k > 0 && !c.gap && !clips[k - 1].gap);
  const applyAll = () => {
    dispatch({ type: 'beginGesture' });
    for (const c of others) dispatch({ type: 'update', track: 'video', id: c.id, patch: { transition: { ...tr } } });
    dispatch({ type: 'endGesture' });
  };
  return (
    <div className="fields">
      <div className="fx-head"><span className="fx-icon"><ArrowLeftRight size={18} /></span>
        <div><b>{def?.name || tr.type}</b><span className="dim">between clip {i} and clip {i + 1}</span></div></div>
      <label className="field">
        <span>Name</span>
        <select value={tr.type} onChange={(e) => {
          const t = TRANSITIONS.find((x) => x.id === e.target.value);
          set({ type: t.id, duration: Math.min(max, t.fx ? t.duration : tr.duration) });
        }}>
          {TRANSITIONS.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </label>
      <Slider dispatch={dispatch} label="Duration" value={Math.min(tr.duration, max)} min={0.1} max={Number(max.toFixed(2))} step={0.05}
        fmt={(v) => `${v.toFixed(2)}s`} onChange={(duration) => set({ ...tr, duration })} />
      <div className="row-btns">
        <button className="btn btn-sm" onClick={() => set({ ...tr, duration: Math.min(max, def?.duration || 0.5) })}><RotateCcw size={13} /> Reset</button>
        <button className="btn btn-sm" onClick={applyAll} disabled={others.length < 2} title="Use this transition between every pair of clips">Apply to all</button>
      </div>
      <button className="btn btn-danger" onClick={() => set(null)}>Remove transition</button>
    </div>
  );
}

function FreeEffectPanel({ project, selection, dispatch }) {
  const c = (project.effectClips || []).find((x) => x.id === selection.id);
  if (!c) return <div className="fields"><div className="info dim">This effect was removed.</div></div>;
  if(isCameraEffect(c.fx))return <CameraEffectInspector effect={c} project={project} dispatch={dispatch}/>;
  const e = EFFECTS.find((x) => x.id === c.fx);
  const set = (patch) => dispatch({ type: 'update', track: 'effect', id: c.id, patch });
  return (
    <div className="fields">
      <div className="fx-head"><span className="fx-icon">{e?.icon || '✨'}</span><div><b>{e?.name || c.fx}</b><span className="dim">on the Effects track</span></div></div>
      <p className="dim small">Acts on every picture under it. Drag it on the timeline, or its edges to change its length.</p>
      <Num label="Start (s)" value={c.start} min={0} onChange={(start) => set({ start: Math.max(0, start) })} />
      <Num label="Duration (s)" value={c.duration} min={0.1} onChange={(d) => set({ duration: Math.max(0.1, d) })} />
      <button className="btn btn-danger" onClick={() => dispatch({ type: 'delete', track: 'effect', id: c.id })}>Remove effect</button>
    </div>
  );
}

function EffectPanel({ project, selection, dispatch }) {
  if (!selection.id.includes('|')) return <FreeEffectPanel project={project} selection={selection} dispatch={dispatch} />;
  const { track, clipId, fx } = parseEffectKey(selection.id);
  const list = track === 'overlay' ? project.overlayClips || [] : project.videoClips;
  const clip = list.find((c) => c.id === clipId);
  const e = EFFECTS.find((x) => x.id === fx);
  const media = clip && project.media.find((m) => m.id === clip.mediaId);
  if (!clip || !(clip.effects || []).includes(fx)) return <div className="fields"><div className="info dim">This effect was removed.</div></div>;
  return (
    <div className="fields">
      <div className="fx-head"><span className="fx-icon">{e?.icon || '✨'}</span><div><b>{e?.name || fx}</b><span className="dim">on {media?.name || 'clip'}</span></div></div>
      <p className="dim small">The effect runs for the whole clip and moves with it. Remove it here, with Delete, or from the right-click menu.</p>
      <button className="btn btn-danger" onClick={() => dispatch({ type: 'removeEffect', id: selection.id })}>Remove effect</button>
    </div>
  );
}

export default function Inspector({ project, selection, dispatch, duration, time = 0, onSeek = () => {} }) {
  const multi = selection?.items && (
    <div className="multi-note" role="status">
      <b>{selection.items.length} clips selected.</b> Delete removes them all; drag one (off the main track) to move them together.
      Below: the first one.
    </div>
  );
  if (selection?.track === 'transition') {
    return (
      <aside className="inspector" aria-label="Properties">
        <div className="panel-head"><ArrowLeftRight size={15} aria-hidden="true" /><span className="panel-title">Transition</span></div>
        <div className="inspector-body">{multi}<TransitionPanel project={project} selection={selection} dispatch={dispatch} /></div>
      </aside>
    );
  }
  if (selection?.track === 'effect') {
    return (
      <aside className="inspector" aria-label="Properties">
        <div className="panel-head"><Sparkles size={15} aria-hidden="true" /><span className="panel-title">Effect</span></div>
        <div className="inspector-body">{multi}<EffectPanel project={project} selection={selection} dispatch={dispatch} /></div>
      </aside>
    );
  }
  const track = selection?.track;
  const key = { video: 'videoClips', overlay: 'overlayClips', text: 'textClips', audio: 'audioClips', sticker: 'stickerClips' }[track];
  const clip = key && project[key].find((c) => c.id === selection.id);
  // With several clips selected, a filter or color change made here goes to all of them (one undo step).
  const set = (patch) => {
    const many = selectedPictures(project, selection);
    if (many.length > 1 && isLookPatch(patch) && (track === 'video' || track === 'overlay')) dispatch(lookAction(many, clip, patch));
    else dispatch({ type: 'update', track, id: clip.id, patch });
  };
  const media = clip?.mediaId && project.media.find((m) => m.id === clip.mediaId);
  const S = (p) => <Slider dispatch={dispatch} {...p} />;

  const title = !clip ? 'Project settings' : clip.gap ? 'Gap' : { video: 'Video clip', overlay: 'Overlay', text: clip?.caption ? 'Caption' : 'Text', audio: 'Audio', sticker: 'Sticker' }[track];
  const Icon = !clip ? Settings2 : { video: Film, overlay: Layers, text: Type, audio: Music, sticker: Smile }[track];

  return (
    <aside className="inspector" aria-label="Properties">
      <div className="panel-head"><Icon size={15} aria-hidden="true" /><span className="panel-title">{title}</span></div>
      <div className="inspector-body">
      {multi}
      {!clip && <ProjectDetails project={project} dispatch={dispatch} duration={duration} />}

      {clip && track === 'text' && <TextInspector key={clip.id} clip={clip} dispatch={dispatch} />}

      {clip && track === 'sticker' && (
        <div className="fields">
          <div className="info">{clip.emoji ? <span style={{ fontSize: 32 }}>{clip.emoji}</span> : media?.name}</div>
          {S({ label: 'Size', value: clip.size, min: 20, max: Math.max(project.width, project.height), step: 1, onChange: (size) => set({ size }) })}
          {S({ label: 'Rotation', value: clip.rotation || 0, min: -180, max: 180, step: 1, fmt: (v) => `${v}°`, onChange: (rotation) => set({ rotation }) })}
          {S({ label: 'Position X', value: clip.x, fmt: pct, onChange: (x) => set({ x }) })}
          {S({ label: 'Position Y', value: clip.y, fmt: pct, onChange: (y) => set({ y }) })}
          <Select label="Animation" value={clip.anim || 'none'} options={ANIMATIONS.filter((a) => a.id !== 'slideup')} onChange={(anim) => set({ anim })} />
          <Num label="Start (s)" value={clip.start} min={0} onChange={(start) => set({ start: Math.max(0, start) })} />
          <Num label="Duration (s)" value={clip.duration} min={0.1} onChange={(d) => set({ duration: Math.max(0.1, d) })} />
        </div>
      )}

      {clip && track === 'video' && clip.gap && (
        <div className="fields">
          <div className="info">Empty space on the main track. It plays the project background in silence.</div>
          <label className="field">
            <span>Length (s)</span>
            <input type="number" step="0.1" min="0.1" value={Number((clip.out - clip.in).toFixed(2))}
              onChange={(e) => e.target.value !== '' && set({ out: Math.max(0.1, Number(e.target.value)) })} />
          </label>
          <button className="btn" onClick={() => { dispatch({ type: 'delete', track: 'video', id: clip.id }); }}>Close gap</button>
        </div>
      )}

      {clip && (track === 'video' || track === 'overlay') && !clip.gap && (
        <ClipInspector key={clip.id} clip={clip} media={media} project={project} set={set} dispatch={dispatch} track={track}
          time={time} onSeek={onSeek}
          start={track === 'overlay' ? clip.start : videoLayout(project.videoClips).find((l) => l.clip.id === clip.id)?.start ?? 0} />
      )}

      {clip && track === 'audio' && (
        <div className="fields">
          <div className="info">{media?.name}</div>
          {S({ label: 'Volume', value: clip.volume ?? 1, max: 2, fmt: pct, onChange: (volume) => set({ volume }) })}
          {S({ label: 'Fade in', value: clip.fadeIn || 0, max: 5, step: 0.1, fmt: (v) => `${v.toFixed(1)}s`, onChange: (fadeIn) => set({ fadeIn }) })}
          {S({ label: 'Fade out', value: clip.fadeOut || 0, max: 5, step: 0.1, fmt: (v) => `${v.toFixed(1)}s`, onChange: (fadeOut) => set({ fadeOut }) })}
          <Num label="Timeline start (s)" value={clip.start} min={0} onChange={(start) => set({ start: Math.max(0, start) })} />
        </div>
      )}

      </div>
      <details className="shortcuts">
        <summary><Info size={13} aria-hidden="true" /> Keyboard shortcuts</summary>
        <dl>
          <dt><kbd>Space</kbd></dt><dd>Play / pause</dd>
          <dt><kbd>S</kbd> <kbd>Ctrl B</kbd></dt><dd>Split</dd>
          <dt><kbd>Ctrl D</kbd></dt><dd>Duplicate</dd>
          <dt><kbd>Delete</kbd></dt><dd>Delete</dd>
          <dt><kbd>Q</kbd> <kbd>W</kbd></dt><dd>Delete left / right of playhead</dd>
          <dt><kbd>B</kbd> <kbd>V</kbd></dt><dd>Razor / select tool</dd>
          <dt><kbd>M</kbd></dt><dd>Marker at playhead</dd>
          <dt><kbd>Ctrl Z</kbd> <kbd>Ctrl Y</kbd></dt><dd>Undo / redo</dd>
          <dt><kbd>←</kbd> <kbd>→</kbd></dt><dd>Step frame (Shift: 1s)</dd>
          <dt><kbd>F</kbd></dt><dd>Full screen player (Esc to leave)</dd>
          <dt><kbd>Ctrl</kbd> + wheel</dt><dd>Zoom the timeline</dd>
        </dl>
      </details>
    </aside>
  );
}
