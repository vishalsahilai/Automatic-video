import React from 'react';
import { formatTime, glowFor, isStillMedia, zoomFor } from '../store.js';

function Num({ label, value, onChange, step = 0.1, min, max }) {
  return (
    <label className="field">
      <span>{label}</span>
      <input type="number" value={Number((Number(value) || 0).toFixed(2))} step={step} min={min} max={max}
        onChange={(e) => e.target.value !== '' && onChange(Number(e.target.value))} />
    </label>
  );
}

function Slider({ label, value, onChange, min = 0, max = 1, step = 0.01, fmt = (v) => v }) {
  return (
    <label className="field">
      <span>{label} <b>{fmt(value)}</b></span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

function GlowControls({ clip, set }) {
  const glow = glowFor(clip);
  const patch = (values) => set({ glow: { ...glow, ...values } });
  return (
    <>
      <div className="panel-title sub">Glow effect</div>
      <label className="field row">
        <span>Enable glow</span>
        <input type="checkbox" checked={glow.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
      </label>
      {glow.enabled && (
        <>
          <label className="field row">
            <span>Glow color</span>
            <input type="color" value={glow.color} onChange={(e) => patch({ color: e.target.value })} />
          </label>
          <Slider label="Intensity" value={glow.strength} onChange={(strength) => patch({ strength })}
            min={0} max={1} step={0.05} fmt={(v) => `${Math.round(v * 100)}%`} />
          <Slider label="Softness" value={glow.blur} onChange={(blur) => patch({ blur })}
            min={0} max={60} step={1} fmt={(v) => `${v}px`} />
          <Slider label="Glow opacity" value={glow.opacity} onChange={opacity => patch({opacity})} />
        </>
      )}
    </>
  );
}

function ZoomControls({ clip, set }) {
  const zoom = zoomFor(clip);
  const patch = (values) => set({ zoom: { ...zoom, ...values } });
  const preset = Math.abs(zoom.start - zoom.end) < 0.001 ? 'still' :
    zoom.start === 1 && zoom.end > 1 ? 'in' :
    zoom.end === 1 && zoom.start > 1 ? 'out' : 'custom';
  return (
    <>
      <div className="panel-title sub">Editable zoom (Ken Burns)</div>
      <label className="field row"><span>Enable zoom</span><input type="checkbox" checked={zoom.enabled} onChange={e => patch({enabled:e.target.checked})} /></label>
      <Num label="Animation duration (0 = whole clip)" value={zoom.duration} min={0} onChange={duration => patch({duration})} />
      <Slider label="Focal X" value={zoom.centerX} onChange={centerX => patch({centerX})} />
      <Slider label="Focal Y" value={zoom.centerY} onChange={centerY => patch({centerY})} />
      <button onClick={() => patch({start:1,end:1,enabled:true,duration:0,centerX:.5,centerY:.5,easing:'cosine'})}>Reset Zoom</button>
      <label className="field">
        <span>Zoom preset</span>
        <select value={preset} style={{ padding: 6, background: '#242428', color: '#e8e8ea' }}
          onChange={(e) => {
            const value = e.target.value;
            if (value === 'still') patch({ start: 1, end: 1 });
            if (value === 'in') patch({ start: 1, end: 1.06 });
            if (value === 'out') patch({ start: 1.06, end: 1 });
            if (value === 'custom') patch({ start: 1.02, end: 1.08 });
          }}>
          <option value="still">No zoom</option>
          <option value="in">Smooth zoom in</option>
          <option value="out">Smooth zoom out</option>
          <option value="custom">Custom start/end</option>
        </select>
      </label>
      <Slider label="Start scale" value={zoom.start} min={1} max={1.5} step={0.01}
        fmt={(v) => `${Math.round(v * 100)}%`} onChange={(start) => patch({ start })} />
      <Slider label="End scale" value={zoom.end} min={1} max={1.5} step={0.01}
        fmt={(v) => `${Math.round(v * 100)}%`} onChange={(end) => patch({ end })} />
      <label className="field">
        <span>Easing</span>
        <select value={zoom.easing} style={{ padding: 6, background: '#242428', color: '#e8e8ea' }}
          onChange={(e) => patch({ easing: e.target.value })}>
          <option value="cosine">Smooth (cosine)</option>
          <option value="linear">Linear</option>
        </select>
      </label>
    </>
  );
}

function Inspector({ project, selection, dispatch }) {
  const track = selection?.track;
  const list = track === 'video' ? project.videoClips : track === 'text' ? project.textClips : track === 'audio' ? project.audioClips : [];
  const clip = list.find((c) => c.id === selection?.id);
  const set = (patch) => { if (clip) dispatch({ type: 'update', track, id: clip.id, patch }); };
  const media = clip?.mediaId && project.media.find((m) => m.id === clip.mediaId);
  const pct = (v) => `${Math.round(v * 100)}%`;

  return (
    <aside className="panel inspector">
      <div className="panel-title">Properties</div>
      {!clip && <div className="empty">Select a clip on the timeline to edit its properties.</div>}
      {!clip && <div className="fields"><div>{project.width} × {project.height} · {project.fps} FPS</div>
        <label className="field"><span>Export encoding speed</span><select value={project.exportPreset || 'veryfast'} onChange={e => dispatch({type:'exportSettings',exportPreset:e.target.value})}>{['ultrafast','veryfast','fast','medium'].map(p => <option key={p}>{p}</option>)}</select></label>
        <Num label="Export CRF (lower = higher quality)" value={project.crf ?? 20} min={0} max={51} step={1} onChange={crf => dispatch({type:'exportSettings',crf:Math.max(0,Math.min(51,Math.round(crf)))})} />
      </div>}
      {clip && media && <label className="field" style={{padding:12}}><span>Replace media</span><select value={clip.mediaId} onChange={e => {
        const replacement=project.media.find(m=>m.id===e.target.value);
        set({mediaId:replacement.id,in:0,out:isStillMedia(replacement)?clip.out-clip.in:Math.min(clip.out-clip.in,replacement.duration)});
      }}>{project.media.filter(m=>track==='audio'?m.type==='audio':m.type!=='audio').map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>}

      {clip && track === 'text' && (
        <div className="fields">
          <label className="field">
            <span>Text</span>
            <textarea rows={3} value={clip.text} onChange={(e) => set({ text: e.target.value })} />
          </label>
          <Slider label="Size" value={clip.size} min={12} max={200} step={1} onChange={(size) => set({ size })} />
          <label className="field row">
            <span>Color</span>
            <input type="color" value={clip.color} onChange={(e) => set({ color: e.target.value })} />
          </label>
          <Slider label="Position X" value={clip.x} fmt={pct} onChange={(x) => set({ x })} />
          <Slider label="Position Y" value={clip.y} fmt={pct} onChange={(y) => set({ y })} />
          <Num label="Start (s)" value={clip.start} min={0} onChange={(start) => set({ start: Math.max(0, start) })} />
          <Num label="Duration (s)" value={clip.duration} min={0.1} onChange={(duration) => set({ duration: Math.max(0.1, duration) })} />
          <Num label="Outline" value={clip.outline ?? 2} min={0} onChange={outline => set({outline})} />
          <Num label="Fade in (s)" value={clip.fadeIn ?? 0} min={0} onChange={fadeIn => set({fadeIn})} />
          <Num label="Fade out (s)" value={clip.fadeOut ?? 0} min={0} onChange={fadeOut => set({fadeOut})} />
          <label className="field"><span>Font family</span><select value={clip.fontFamily || 'Arial'} onChange={e => set({fontFamily:e.target.value})}>{['Arial','Calibri','Verdana','Georgia','Times New Roman'].map(f => <option key={f}>{f}</option>)}</select></label>
          <label className="field row"><span>Bold</span><input type="checkbox" checked={!!clip.bold} onChange={e => set({bold:e.target.checked})} /></label>
          <label className="field row"><span>Italic</span><input type="checkbox" checked={!!clip.italic} onChange={e => set({italic:e.target.checked})} /></label>
          <GlowControls clip={clip} set={set} />
        </div>
      )}

      {clip && track === 'video' && (
        <div className="fields">
          <div className="info">{media?.name}<br />
            <span className="dim">{media?.width}×{media?.height} · {isStillMedia(media) ? 'Still image' : formatTime(media?.duration ?? 0)}</span>
          </div>
          {!isStillMedia(media) && <Num label="Source start (s)" value={clip.in} min={0}
            onChange={(v) => set({ in: Math.max(0, Math.min(v, clip.out - 0.1)) })} />}
          <Num label={isStillMedia(media) ? 'Image duration (s)' : 'Source end (s)'}
            value={isStillMedia(media) ? clip.out - clip.in : clip.out} min={0.1}
            onChange={(v) => isStillMedia(media)
              ? set({ in: 0, out: Math.max(0.1, v) })
              : set({ out: Math.max(clip.in + 0.1, Math.min(v, media?.duration ?? v)) })} />
          {!isStillMedia(media) && <>
            <Slider label="Volume" value={clip.volume ?? 1} max={2} fmt={pct} onChange={(volume) => set({ volume })} />
            <label className="field row">
              <span>Muted</span>
              <input type="checkbox" checked={!!clip.muted} onChange={(e) => set({ muted: e.target.checked })} />
            </label>
          </>}
          <ZoomControls clip={clip} set={set} />
          <label className="field"><span>Image framing</span><select value={clip.fit || (isStillMedia(media)?'cover':'contain')} onChange={e => set({fit:e.target.value})}><option value="cover">Crop to fill</option><option value="contain">Fit with letterbox</option></select></label>
          <GlowControls clip={clip} set={set} />
        </div>
      )}

      {clip && track === 'audio' && (
        <div className="fields">
          <div className="info">{media?.name}</div>
          <Num label="Timeline start (s)" value={clip.start} min={0} onChange={(start) => set({ start: Math.max(0, start) })} />
          <Slider label="Volume" value={clip.volume ?? 1} max={2} fmt={pct} onChange={(volume) => set({ volume })} />
          <label className="field row"><span>Muted</span><input type="checkbox" checked={!!clip.muted} onChange={e => set({muted:e.target.checked})} /></label>
        </div>
      )}
      <div className="shortcuts dim"><b>Shortcuts</b><br />
        Space: play/pause · S / Ctrl+B: split<br />
        Delete: remove · Ctrl+Z / Ctrl+Y: undo/redo<br />
        ← →: frame · Shift+← →: 1s
      </div>
    </aside>
  );
}

export default React.memo(Inspector);
