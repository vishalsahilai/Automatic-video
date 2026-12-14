import React, { useEffect, useRef } from 'react';
import { formatTime, glowFor, isStillMedia, toFileUrl, videoLayout, zoomValue } from '../store.js';

// Playback clock stays the master; hidden video and audio elements follow it.
const DRIFT = 0.08;
const gainRoutes = new WeakMap();
let gainContext;
function releaseGain(element){
  const route=gainRoutes.get(element);
  if(route){route.source.disconnect();route.gain.disconnect();route.meter.disconnect();gainRoutes.delete(element);}
}
function mediaVolume(element,volume,playing){
  volume=Math.max(0,Math.min(4,Number(volume)||0));
  let route=gainRoutes.get(element);
  if(!route && volume<=1){element.volume=volume;return;}
  if(!route){
    gainContext ||= new AudioContext();
    const source=gainContext.createMediaElementSource(element),gain=gainContext.createGain(),meter=gainContext.createAnalyser();
    meter.fftSize=512;source.connect(gain);gain.connect(meter);meter.connect(gainContext.destination);
    route={source,gain,meter};gainRoutes.set(element,route);
  }
  element.volume=1;route.gain.gain.value=volume;
  if(playing && gainContext.state==='suspended')gainContext.resume().catch(()=>{});
  if(!playing && gainContext.state==='running')gainContext.suspend().catch(()=>{});
}
export function audioLevel(element){
  const route=gainRoutes.get(element);if(!route)return {gain:element.volume,state:'media'};
  const data=new Float32Array(route.meter.fftSize);route.meter.getFloatTimeDomainData(data);
  return {gain:route.gain.gain.value,state:gainContext.state,rms:Math.sqrt(data.reduce((sum,value)=>sum+value*value,0)/data.length)};
}

function syncMedia(el, url, localTime, playing, volume) {
  if (el.dataset.src !== url) {
    el.dataset.src = url;
    el.src = url;
  }
  mediaVolume(el,volume,playing);
  if (el.readyState >= 1 && Math.abs(el.currentTime - localTime) > (playing ? DRIFT : 0.01)) {
    el.currentTime = localTime;
  }
  if (playing && el.paused) el.play().catch(() => {});
  if (!playing && !el.paused) el.pause();
}

function outline(w) {
  const shadows = [];
  for (let angle = 0; angle < 360; angle += 45) {
    const rad = (angle * Math.PI) / 180;
    shadows.push(`${(Math.cos(rad) * w).toFixed(2)}px ${(Math.sin(rad) * w).toFixed(2)}px 0 #000`);
  }
  return shadows.join(',');
}

function captionShadow(clip, screenScale) {
  const base = outline(Math.max(0, (clip.outline ?? 2) * screenScale));
  const glow = glowFor(clip);
  if (!glow.enabled || glow.strength <= 0 || glow.blur <= 0) return base;
  const radius = glow.blur * screenScale;
  const glowColor = glow.color + Math.round(glow.strength * glow.opacity * 255).toString(16).padStart(2,'0');
  return [
    `0 0 ${Math.max(1, radius * 0.4).toFixed(1)}px ${glowColor}`,
    `0 0 ${Math.max(1, radius).toFixed(1)}px ${glowColor}`,
    base,
  ].join(',');
}

export default function Preview({ project, time, seekVer, playing, duration, onTime, onEnd, onTogglePlay }) {
  const videoRef = useRef(null);
  const imageRef = useRef(null);
  const edgeGlowRef = useRef(null);
  const audioEls = useRef({});
  const audioCallbacks = useRef(new Map());
  const audioRefFor = (id) => {
    if(!audioCallbacks.current.has(id))audioCallbacks.current.set(id,(element)=>{
      const previous=audioEls.current[id];
      if(previous && previous!==element){previous.pause();releaseGain(previous);}
      if(element)audioEls.current[id]=element;
      else {delete audioEls.current[id];audioCallbacks.current.delete(id);}
    });
    return audioCallbacks.current.get(id);
  };
  const stageRef = useRef(null);
  const [screenScale, setScreenScale] = React.useState(1);
  const [loading, setLoading] = React.useState(false);
  useEffect(()=>{if(!playing && gainContext?.state==='running')gainContext.suspend().catch(()=>{});},[playing]);
  useEffect(()=>{const element=videoRef.current;return()=>{element?.pause();releaseGain(element);gainContext?.close().catch(()=>{});gainContext=undefined;};},[]);
  const mediaById = React.useMemo(() => Object.fromEntries(project.media.map((m) => [m.id, m])), [project.media]);
  const layout = React.useMemo(() => videoLayout(project.videoClips), [project.videoClips]);

  const apply = (t, isPlaying) => {
    const video = videoRef.current;
    const img = imageRef.current;
    const edgeGlow = edgeGlowRef.current;
    if (!video || !img || !edgeGlow) return;
    const cur = layout.find((l) => t >= l.start && t < l.end);
    const media = cur && mediaById[cur.clip.mediaId];
    if (media) {
      const clip = cur.clip;
      const still = isStillMedia(media);
      const progress = (t - cur.start) / Math.max(0.001, cur.end - cur.start);
      const zoom = zoomValue(clip, progress, project.fps);
      const active = still ? img : video;
      const inactive = still ? video : img;
      active.style.visibility = 'visible';
      inactive.style.visibility = 'hidden';
      active.style.transformOrigin = `${(clip.zoom?.centerX ?? .5) * 100}% ${(clip.zoom?.centerY ?? .5) * 100}%`;
      active.style.transform = `scale(${zoom})`;
      active.style.objectFit = clip.fit || (still ? 'cover' : 'contain');
      if (still) {
        const url = toFileUrl(media.path);
        if (img.dataset.src !== url) {
          img.dataset.src = url;
          setLoading(true);img.style.opacity='0';
          img.onload=()=>{img.style.opacity='1';setLoading(false);};
          window.api.previewImage(media.path,true).then(proxy=>{
            if(img.dataset.src===url){img.src=proxy;if(img.complete && img.naturalWidth){img.style.opacity='1';setLoading(false);}}
            const next=mediaById[layout[layout.indexOf(cur)+1]?.clip.mediaId];
            if(isStillMedia(next))window.api.previewImage(next.path).catch(()=>{});
          }).catch(()=>{if(img.dataset.src===url)img.src=url;});
        }
        if (!video.paused) video.pause();
      } else {
        syncMedia(video, toFileUrl(media.path), clip.in + (t - cur.start), isPlaying,
          clip.muted ? 0 : clip.volume ?? 1);
      }

      const glow = glowFor(clip);
      edgeGlow.style.visibility = glow.enabled && glow.strength > 0 && glow.blur > 0 ? 'visible' : 'hidden';
      edgeGlow.style.opacity = String(glow.strength * glow.opacity);
      edgeGlow.style.boxShadow = `inset 0 0 ${glow.blur * 2.5 * screenScale}px ${Math.max(1, glow.blur * 0.5) * screenScale}px ${glow.color}`;
    } else {
      video.style.visibility = 'hidden';
      img.style.visibility = 'hidden';
      edgeGlow.style.visibility = 'hidden';
      if (!video.paused) video.pause();
    }

    project.audioClips.forEach((clip) => {
      const el = audioEls.current[clip.id];
      const media = mediaById[clip.mediaId];
      if (!el || !media) return;
      const length = clip.out - clip.in;
      if (t >= clip.start && t < clip.start + length) {
        syncMedia(el, toFileUrl(media.path), clip.in + (t - clip.start), isPlaying, clip.muted ? 0 : clip.volume ?? 1);
      } else if (!el.paused) {
        el.pause();
      }
    });
  };

  useEffect(() => {
    if (!playing) apply(time, false);
  });

  useEffect(() => {
    if (!playing) return;
    const startTime = time;
    const wallStart = performance.now();
    let frame, lastUpdate = 0;
    const tick = () => {
      const t = startTime + (performance.now() - wallStart) / 1000;
      if (t >= duration) {
        onTime(duration);
        onEnd();
        apply(duration, false);
        return;
      }
      apply(t, true);
      if (performance.now() - lastUpdate > 66) { onTime(t); lastUpdate = performance.now(); }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, seekVer, project, duration]);

  useEffect(() => {
    const ro = new ResizeObserver(() => {
      if (stageRef.current) setScreenScale(stageRef.current.clientWidth / project.width);
    });
    if (stageRef.current) ro.observe(stageRef.current);
    return () => ro.disconnect();
  }, [project.width]);

  const texts = project.textClips.filter((c) => time >= c.start && time < c.start + c.duration);

  return (
    <section className="panel preview">
      <div className="stage-wrap">
        <div className="stage" ref={stageRef} style={{
          aspectRatio: `${project.width} / ${project.height}`,
          width: `min(100cqw, calc(100cqh * ${project.width / project.height}))`,
        }}>
          <video ref={videoRef} preload="auto" playsInline style={{ visibility: 'hidden' }} />
          <img ref={imageRef} alt="" draggable={false} style={{
            position: 'absolute', inset: 0, width: '100%', height: '100%',
            objectFit: 'cover', visibility: 'hidden',
          }} />
          <div ref={edgeGlowRef} style={{
            position: 'absolute', inset: 0, pointerEvents: 'none', visibility: 'hidden',
          }} />
          {project.audioClips.map((c) => (
            <audio key={c.id} ref={audioRefFor(c.id)} preload="metadata" />
          ))}
          {texts.map((t) => (
            <div key={t.id} className="overlay-text" style={{
              left: `${t.x * 100}%`, top: `${t.y * 100}%`, color: t.color,
              fontSize: `${t.size * screenScale}px`,
              fontFamily: t.fontFamily || 'Arial', fontWeight: t.bold ? 'bold' : 'normal', fontStyle: t.italic ? 'italic' : 'normal',
              textShadow: captionShadow(t, screenScale),
              opacity: Math.max(0,Math.min(1,t.fadeIn ? (time-t.start)/t.fadeIn : 1,t.fadeOut ? (t.start+t.duration-time)/t.fadeOut : 1)),
            }}>{t.text}</div>
          ))}
          {!project.videoClips.length && <div className="stage-empty">Import images or video to the timeline</div>}
          {loading && <div className="stage-empty">Loading preview…</div>}
        </div>
      </div>
      <div className="transport">
        <span className="tc">{formatTime(time)}</span>
        <button className="play" onClick={onTogglePlay} title="Space">{playing ? '❚❚' : '▶'}</button>
        <span className="tc dim">{formatTime(duration)}</span>
      </div>
    </section>
  );
}
