import React, { useEffect, useState } from 'react';
import {
  CircleAlert, Clapperboard, Crown, ExternalLink, Image as ImageIcon, KeyRound, Layers, Loader2, Plus, RefreshCw, Square,
  Trash2, UserRound, UserRoundPlus, Wand2, X,
} from 'lucide-react';
import { toFileUrl } from '../store.js';
import { ELEVENLABS_SIGNUP_URL } from './TextToSpeech.jsx';

// Generate > Video / Photo / Talking avatar / My avatars / Generated: AI media made with the user's ElevenLabs key
// (its image and video API needs a Pro plan). Results are saved on this PC, then added to the timeline or as an
// overlay. The models and their options come from electron/gen.cjs.
const STAGES = {
  voicing: 'Recording the voice…',
  sending: 'Sending…',
  pending: 'Waiting in line…',
  generating: 'Generating…',
  saving: 'Saving…',
};
const QUALITY = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' };

// Jobs, avatars and the model list live outside the component so switching tabs keeps them.
const store = { jobs: [], subs: new Set(), hooked: false, models: null, avatars: [], avatarSubs: new Set() };
const setJobs = (fn) => {
  store.jobs = fn(store.jobs);
  store.subs.forEach((f) => f(store.jobs));
};
const patchJob = (id, patch) => setJobs((list) => list.map((j) => (j.id === id ? { ...j, ...patch } : j)));
function useJobs() {
  const [jobs, set] = useState(store.jobs);
  useEffect(() => {
    if (!store.hooked) {
      store.hooked = true;
      window.api.onGenProgress(({ jobId, stage }) => patchJob(jobId, { stage }));
    }
    store.subs.add(set);
    return () => store.subs.delete(set);
  }, []);
  return jobs;
}
const setAvatars = (list) => {
  store.avatars = list || [];
  store.avatarSubs.forEach((f) => f(store.avatars));
};
function useAvatars() {
  const [list, set] = useState(store.avatars);
  useEffect(() => {
    store.avatarSubs.add(set);
    window.api.avatarsList().then(setAvatars);
    return () => store.avatarSubs.delete(set);
  }, []);
  return list;
}
async function addAvatars(file) {
  const r = await window.api.avatarsAdd(file);
  setAvatars(r.list);
  return r;
}

function Seg({ value, options, onChange, label }) {
  return (
    <div className="seg-tabs small" role="radiogroup" aria-label={label}>
      {options.map(([id, name]) => (
        <button key={id} type="button" role="radio" aria-checked={value === id} className={value === id ? 'on' : ''} onClick={() => onChange(id)}>{name}</button>
      ))}
    </div>
  );
}

function Chips({ value, options, onChange }) {
  return (
    <div className="chips">
      {options.map((r) => <button key={r} type="button" className={`chip ${value === r ? 'on' : ''}`} onClick={() => onChange(r)}>{r === 'auto' ? 'Auto' : r}</button>)}
    </div>
  );
}

// A photo from My avatars or the project, or a new file (kept in My avatars).
function PhotoPick({ value, onChange, photos, label, none = 'None', onRemove }) {
  const avatars = useAvatars();
  const browse = async () => {
    const r = await addAvatars();
    if (r.added?.[0]) onChange(r.added[0]);
  };
  return (
    <div className="gen-pick">
      {value && <img src={toFileUrl(value)} alt="" draggable={false} />}
      <select value={value || ''} aria-label={label} onChange={(e) => (e.target.value === '+' ? browse() : onChange(e.target.value))}>
        <option value="">{none}</option>
        {avatars.length > 0 && <optgroup label="My avatars">{avatars.map((a) => <option key={a.path} value={a.path}>{a.name}</option>)}</optgroup>}
        {photos.length > 0 && <optgroup label="This project">{photos.map((m) => <option key={m.id} value={m.path}>{m.name}</option>)}</optgroup>}
        <option value="+">Add a photo from this PC…</option>
      </select>
      {onRemove && <button className="icon-btn" type="button" onClick={onRemove} aria-label={`Remove ${label}`}><X size={14} /></button>}
    </div>
  );
}

function Result({ item, onAddFile, onError, onAnimate }) {
  const [busy, setBusy] = useState(null);
  const [saved, setSaved] = useState(false);
  const add = async (where) => {
    setBusy(where);
    const r = await onAddFile(item.path, where);
    setBusy(null);
    if (r?.error) onError(r.error);
  };
  const isVideo = /\.mp4$/i.test(item.path);
  return (
    <div className="gen-result">
      {isVideo ? <video src={toFileUrl(item.path)} controls loop preload="metadata" /> : <img src={toFileUrl(item.path)} alt={item.prompt} draggable={false} />}
      <div className="row-btns wrap">
        <button className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => add('main')}>
          {busy === 'main' ? <Loader2 size={13} className="spin" /> : <Plus size={13} />} Add to timeline
        </button>
        <button className="btn btn-sm" disabled={!!busy} onClick={() => add('overlay')} title="Add as overlay (picture in picture)">
          {busy === 'overlay' ? <Loader2 size={13} className="spin" /> : <Layers size={13} />} Overlay
        </button>
        {!isVideo && onAnimate && <button className="btn btn-sm" onClick={() => onAnimate(item.path)} title="Make a video that starts from this photo"><Clapperboard size={13} /> Animate</button>}
        {!isVideo && (
          <button className="btn btn-sm" disabled={saved} onClick={async () => { const r = await addAvatars(item.path); if (r.error) onError(r.error); else setSaved(true); }}
            title="Keep this photo in My avatars to reuse it">
            <UserRoundPlus size={13} /> {saved ? 'Saved' : 'Save as avatar'}
          </button>
        )}
      </div>
    </div>
  );
}

function History({ onAddFile, onAnimate }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const jobs = useJobs();
  const done = jobs.filter((j) => j.result).length;
  useEffect(() => { window.api.genList().then(setItems); }, [done]);
  const icon = (k) => (k === 'video' ? <Clapperboard size={13} /> : k === 'avatar' ? <UserRound size={13} /> : <ImageIcon size={13} />);
  return (
    <>
      <div className="tab-title">Generated</div>
      {error && <p className="error-text">{error}</p>}
      {items && !items.length && <p className="empty-note">Videos, photos and avatars you generate are kept here, on this PC.</p>}
      <div className="gen-list">
        {(items || []).map((it) => (
          <div key={it.path} className="gen-job">
            <p className="gen-prompt" title={it.prompt}>{icon(it.kind)} {it.prompt}</p>
            <Result item={it} onAddFile={onAddFile} onError={setError} onAnimate={onAnimate} />
          </div>
        ))}
      </div>
    </>
  );
}

function Avatars({ onUse }) {
  const avatars = useAvatars();
  const [error, setError] = useState('');
  return (
    <>
      <div className="tab-title">
        <span className="gen-title"><UserRound size={14} /> My avatars</span>
        <button className="btn btn-primary btn-sm" onClick={async () => { const r = await addAvatars(); setError(r.error || ''); }}><UserRoundPlus size={14} /> Add photos</button>
      </div>
      <p className="lib-src-note">Photos of people (you, a presenter, a character) kept on this PC for every project. Make them talk, start a video from them, or use them as references so the same face comes back.</p>
      {error && <p className="error-text">{error}</p>}
      {!avatars.length && <p className="empty-note">No avatar yet. Add a clear, front-facing photo, or generate one in Photo and save it.</p>}
      <div className="gen-avatars">
        {avatars.map((a) => (
          <div key={a.path} className="gen-avatar">
            <img src={toFileUrl(a.path)} alt={a.name} draggable={false} />
            <span title={a.name}>{a.name}</span>
            <div className="row-btns">
              <button className="btn btn-sm" onClick={() => onUse(a.path)} title="Make this person talk"><UserRound size={13} /> Talk</button>
              <button className="icon-btn" onClick={async () => setAvatars(await window.api.avatarsRemove(a.path))} aria-label={`Remove ${a.name}`} title="Remove"><Trash2 size={13} /></button>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

export default function Generate({ view, onView, media, onAddFile, onOpenSettings }) {
  const [status, setStatus] = useState(null); // { hasKey, tier, pro, left, limit, proUrl }
  const [models, setModels] = useState(store.models);
  const [voices, setVoices] = useState(null);
  const refresh = () => window.api.genStatus().then(setStatus);
  useEffect(() => {
    refresh();
    if (!store.models) window.api.genModels().then((m) => { store.models = m; setModels(m); });
  }, []);
  const jobs = useJobs();
  const [addError, setAddError] = useState('');
  const [opts, setOpts] = useState({
    video: { prompt: '', model: 'veo-3.1-fast-generate-001', mode: 'text', ratio: '9:16', duration: 8, resolution: '720p', audio: true, negative: '', start: '', end: '', refs: [], videoRefs: [] },
    image: { prompt: '', model: 'gemini-3.1-flash-image', ratio: '1:1', resolution: '1K', quality: '', background: 'auto', refs: [] },
    avatar: { photo: '', speech: 'text', text: '', voiceId: '', audio: '', resolution: '720p' },
  });
  const kind = view === 'image' ? 'image' : view === 'avatar' ? 'avatar' : 'video';
  const o = opts[kind];
  const set = (patch, k = kind) => setOpts((s) => ({ ...s, [k]: { ...s[k], ...patch } }));
  const photos = media.filter((m) => m.type === 'image' && /\.(jpe?g|png|webp)$/i.test(m.path));
  const videos = media.filter((m) => m.type === 'video' && /\.(mp4|mov|webm)$/i.test(m.path));
  const audios = media.filter((m) => m.type === 'audio');
  useEffect(() => {
    if (kind !== 'avatar' || voices || !status?.hasKey) return;
    window.api.ttsElevenVoices().then((r) => {
      setVoices(r.voices || []);
      if (r.voices?.length) set({ voiceId: r.voices[0].id }, 'avatar');
    });
  }, [kind, status?.hasKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const animate = (file) => { set({ mode: 'frames', start: file, end: '', refs: [], videoRefs: [] }, 'video'); onView('video'); };
  const talk = (file) => { set({ photo: file }, 'avatar'); onView('avatar'); };
  if (view === 'history') return <History onAddFile={onAddFile} onAnimate={animate} />;
  if (view === 'avatars') return <Avatars onUse={talk} />;

  const vm = models?.video[opts.video.model];
  const im = models?.image[opts.image.model];
  const label = kind === 'avatar' ? `Talking avatar${o.text ? `: ${o.text.trim().slice(0, 60)}` : ''}` : o.prompt.trim();
  const generate = async () => {
    const id = crypto.randomUUID();
    let req;
    if (kind === 'video') {
      req = {
        model: o.model, prompt: o.prompt, ratio: o.ratio, duration: o.duration, resolution: o.resolution, audio: o.audio, negative: o.negative,
        ...(o.mode === 'frames' ? { start: o.start || undefined, end: o.end || undefined } : {}),
        ...(o.mode === 'refs' ? { refs: o.refs.filter((r) => r.path), videoRefs: o.videoRefs.filter(Boolean) } : {}),
      };
    } else if (kind === 'image') {
      req = { ...o, refs: o.refs.filter(Boolean) };
    } else {
      req = { photo: o.photo, resolution: o.resolution, label, ...(o.speech === 'text' ? { text: o.text, voiceId: o.voiceId } : { audio: o.audio }) };
    }
    setJobs((list) => [{ id, kind, prompt: label, stage: 'sending' }, ...list]);
    const res = await window.api.genRun(id, kind, req);
    if (res.error) {
      patchJob(id, { stage: null, error: res.error, code: res.code });
      if (res.code === 'pro_required') refresh();
    } else {
      patchJob(id, { stage: null, result: res });
      refresh();
    }
  };

  const needKey = status && !status.hasKey;
  const needPro = status && status.hasKey && status.pro === false;
  const mine = jobs.filter((j) => j.kind === kind);
  const plan = status?.tier ? status.tier.charAt(0).toUpperCase() + status.tier.slice(1) : '';
  let ready = !!models && !!status && !needKey && !needPro;
  if (kind === 'avatar') ready = ready && !!o.photo && (o.speech === 'text' ? !!o.text.trim() && !!o.voiceId : !!o.audio);
  else ready = ready && !!o.prompt.trim() && !(kind === 'video' && o.mode === 'frames' && !o.start && !o.end);
  const groups = (list) => Object.entries(list).reduce((acc, [id, m]) => {
    const g = m.family === 'veo' ? 'Google Veo' : m.family === 'seedance' ? 'Seedance' : m.family;
    (acc[g] = acc[g] || []).push([id, m]);
    return acc;
  }, {});
  const title = { video: [Clapperboard, 'Generate a video'], image: [ImageIcon, 'Generate a photo'], avatar: [UserRound, 'Talking avatar'] }[kind];
  const TitleIcon = title[0];
  return (
    <>
      <div className="tab-title"><span className="gen-title"><TitleIcon size={14} /> {title[1]}</span></div>

      {needKey && (
        <div className="card stock-key">
          <div className="card-row">
            <span className="card-icon"><KeyRound size={18} /></span>
            <div><b>ElevenLabs key needed</b><p>Videos, photos and avatars are generated with your ElevenLabs account. Paste its API key in Settings.</p></div>
          </div>
          <div className="stock-key-actions">
            <button className="btn btn-sm" onClick={() => window.api.openHelp(ELEVENLABS_SIGNUP_URL)}><ExternalLink size={13} /> Create a free account</button>
            <button className="btn btn-primary btn-sm" onClick={onOpenSettings}>Open Settings</button>
          </div>
        </div>
      )}

      {needPro && (
        <div className="card stock-key gen-pro">
          <div className="card-row">
            <span className="card-icon accent"><Crown size={18} /></span>
            <div>
              <b>Upgrade to ElevenLabs Pro</b>
              <p>Generating videos, photos and talking avatars needs an ElevenLabs Pro plan or higher{plan ? ` (your plan: ${plan})` : ''}.
                Upgrade your account, then come back: your key keeps working. Voices still work on every plan.</p>
            </div>
          </div>
          <div className="stock-key-actions">
            <button className="btn btn-primary btn-sm" onClick={() => window.api.openHelp(status.proUrl)}><Crown size={13} /> Upgrade to Pro</button>
            <button className="btn btn-sm" onClick={refresh}><RefreshCw size={13} /> Check again</button>
          </div>
        </div>
      )}

      {kind === 'video' && vm && (
        <>
          <div className="field">
            <span>Start from</span>
            <Seg label="Start from" value={o.mode} onChange={(mode) => set({ mode })} options={[['text', 'Text'], ['frames', 'Photo'], ['refs', 'References']]} />
          </div>
          <label className="field">
            <span>Describe the video</span>
            <textarea rows={4} maxLength={2000} value={o.prompt} onChange={(e) => set({ prompt: e.target.value })}
              placeholder={o.mode === 'frames' ? 'What happens: she smiles and waves at the camera, the camera slowly zooms in…' : 'A glossy pink rocket launches into a purple night sky, slow motion, cinematic light…'} />
          </label>
          {o.mode === 'frames' && (
            <>
              <div className="field"><span>First frame</span><PhotoPick label="First frame" value={o.start} photos={photos} onChange={(start) => set({ start })} /></div>
              <div className="field"><span>Last frame (optional)</span><PhotoPick label="Last frame" value={o.end} photos={photos} onChange={(end) => set({ end })} /></div>
            </>
          )}
          {o.mode === 'refs' && (
            <div className="field">
              <span>Reference photos <b>{o.refs.length} / {vm.refs}</b></span>
              {o.refs.map((r, i) => (
                <div key={i} className="gen-ref">
                  <PhotoPick label={`Reference ${i + 1}`} value={r.path} photos={photos} none="Pick a photo"
                    onChange={(p) => set({ refs: o.refs.map((x, j) => (j === i ? { ...x, path: p } : x)) })}
                    onRemove={() => set({ refs: o.refs.filter((_, j) => j !== i) })} />
                  {vm.refRoles && (
                    <Seg label={`Reference ${i + 1} use`} value={r.role} onChange={(role) => set({ refs: o.refs.map((x, j) => (j === i ? { ...x, role } : x)) })}
                      options={[['subject', 'Person / object'], ['style', 'Style']]} />
                  )}
                </div>
              ))}
              {o.refs.length < vm.refs && <button className="btn btn-sm" type="button" onClick={() => set({ refs: [...o.refs, { path: '', role: 'subject' }] })}><Plus size={13} /> Add a reference photo</button>}
              {vm.family === 'veo' && <small className="muted">Use an avatar as “Person / object” to keep the same face. Veo makes 8-second videos with references.</small>}
              {vm.videoRefs > 0 && (
                <>
                  <span className="gen-sub">Reference videos <b>{o.videoRefs.length} / {vm.videoRefs}</b></span>
                  {o.videoRefs.map((v, i) => (
                    <div key={i} className="gen-pick">
                      <select value={v} aria-label={`Reference video ${i + 1}`} onChange={(e) => set({ videoRefs: o.videoRefs.map((x, j) => (j === i ? e.target.value : x)) })}>
                        <option value="">Pick a video from the project</option>
                        {videos.map((m) => <option key={m.id} value={m.path}>{m.name}</option>)}
                      </select>
                      <button className="icon-btn" type="button" onClick={() => set({ videoRefs: o.videoRefs.filter((_, j) => j !== i) })} aria-label="Remove reference video"><X size={14} /></button>
                    </div>
                  ))}
                  {o.videoRefs.length < vm.videoRefs && <button className="btn btn-sm" type="button" disabled={!videos.length} onClick={() => set({ videoRefs: [...o.videoRefs, ''] })}><Plus size={13} /> Add a reference video</button>}
                  <small className="muted">A video it copies the motion or camera move from (MP4, MOV or WEBM under 25 MB).</small>
                </>
              )}
            </div>
          )}
          <label className="field">
            <span>Model</span>
            <select value={o.model} aria-label="Model" onChange={(e) => {
              const m = models.video[e.target.value];
              set({
                model: e.target.value,
                ratio: m.ratios.includes(o.ratio) ? o.ratio : m.ratios[0],
                resolution: m.resolutions.includes(o.resolution) ? o.resolution : '720p',
                duration: m.durations ? (m.durations.includes(o.duration) ? o.duration : 8) : Math.min(m.range[1], Math.max(m.range[0], o.duration)),
                refs: o.refs.slice(0, m.refs), videoRefs: m.videoRefs ? o.videoRefs.slice(0, m.videoRefs) : [],
              });
            }}>
              {Object.entries(groups(models.video)).map(([g, list]) => (
                <optgroup key={g} label={g}>{list.map(([id, m]) => <option key={id} value={id}>{m.name}</option>)}</optgroup>
              ))}
            </select>
            {vm.note && <small className="muted">{vm.note}</small>}
          </label>
          <div className="field"><span>Format</span><Chips value={o.ratio} options={vm.ratios} onChange={(ratio) => set({ ratio })} /></div>
          <div className="field">
            <span>Length <b>{vm.family === 'veo' && o.mode === 'refs' && o.refs.length ? 8 : o.duration} s</b></span>
            {vm.durations
              ? <Seg label="Length" value={o.duration} onChange={(duration) => set({ duration })} options={vm.durations.map((d) => [d, `${d} s`])} />
              : <input type="range" min={vm.range[0]} max={vm.range[1]} step="1" value={o.duration} aria-label="Length" onChange={(e) => set({ duration: Number(e.target.value) })} />}
          </div>
          <div className="field"><span>Quality</span><Seg label="Quality" value={o.resolution} onChange={(resolution) => set({ resolution })} options={vm.resolutions.map((r) => [r, r.toUpperCase() === '4K' ? '4K' : r])} /></div>
          <label className="field row"><span>Generate sound</span><input type="checkbox" checked={o.audio} onChange={(e) => set({ audio: e.target.checked })} /></label>
          {vm.family === 'veo' && (
            <label className="field">
              <span>Avoid (optional)</span>
              <input type="text" value={o.negative} maxLength={1000} placeholder="text on screen, blurry faces…" onChange={(e) => set({ negative: e.target.value })} />
            </label>
          )}
        </>
      )}

      {kind === 'image' && im && (
        <>
          <label className="field">
            <span>Describe the photo</span>
            <textarea rows={4} maxLength={2000} value={o.prompt} onChange={(e) => set({ prompt: e.target.value })}
              placeholder="A product photo of a pink water bottle on a marble table, soft morning light…" />
          </label>
          <label className="field">
            <span>Model</span>
            <select value={o.model} aria-label="Model" onChange={(e) => {
              const m = models.image[e.target.value];
              set({
                model: e.target.value,
                ratio: m.ratios.includes(o.ratio) ? o.ratio : (m.ratios.includes('1:1') ? '1:1' : m.ratios[0]),
                resolution: m.resolutions ? (m.resolutions.includes(o.resolution) ? o.resolution : m.resolutions.includes('1K') ? '1K' : m.resolutions[0]) : '',
                quality: m.quality ? (m.quality.includes(o.quality) ? o.quality : m.defaultQuality || 'medium') : '',
                refs: o.refs.slice(0, m.refs),
              });
            }}>
              {Object.entries(groups(models.image)).map(([g, list]) => (
                <optgroup key={g} label={g}>{list.map(([id, m]) => <option key={id} value={id}>{m.name}</option>)}</optgroup>
              ))}
            </select>
            {im.note && <small className="muted">{im.note}</small>}
          </label>
          <div className="field"><span>Format</span><Chips value={o.ratio} options={im.ratios} onChange={(ratio) => set({ ratio })} /></div>
          {im.resolutions && <div className="field"><span>Size</span><Seg label="Size" value={o.resolution} onChange={(resolution) => set({ resolution })} options={im.resolutions.map((r) => [r, r === '512' ? '512 px' : r])} /></div>}
          {im.quality && <div className="field"><span>Quality</span><Seg label="Quality" value={o.quality || im.defaultQuality || 'medium'} onChange={(quality) => set({ quality })} options={im.quality.map((q) => [q, QUALITY[q]])} /></div>}
          {im.background && <div className="field"><span>Background</span><Seg label="Background" value={o.background} onChange={(background) => set({ background })} options={[['auto', 'Auto'], ['transparent', 'Transparent'], ['opaque', 'Solid']]} /></div>}
          <div className="field">
            <span>Reference photos (optional) <b>{o.refs.length} / {im.refs}</b></span>
            {o.refs.map((p, i) => (
              <PhotoPick key={i} label={`Reference ${i + 1}`} value={p} photos={photos} none="Pick a photo"
                onChange={(v) => set({ refs: o.refs.map((x, j) => (j === i ? v : x)) })} onRemove={() => set({ refs: o.refs.filter((_, j) => j !== i) })} />
            ))}
            {o.refs.length < im.refs && <button className="btn btn-sm" type="button" onClick={() => set({ refs: [...o.refs, ''] })}><Plus size={13} /> Add a reference photo</button>}
            <small className="muted">Add an avatar to keep the same person, a product photo to place it in a new scene, or a photo to edit (“make the sky pink”).</small>
          </div>
        </>
      )}

      {kind === 'avatar' && models && (
        <>
          <p className="lib-src-note">A photo of a person + what they say = a video of them talking, with the lips in sync.</p>
          <div className="field"><span>Person</span><PhotoPick label="Person" value={o.photo} photos={photos} none="Pick a photo" onChange={(p) => set({ photo: p })} /></div>
          <div className="field">
            <span>What they say</span>
            <Seg label="Speech" value={o.speech} onChange={(speech) => set({ speech })} options={[['text', 'Type the text'], ['audio', 'Use an audio']]} />
          </div>
          {o.speech === 'text' ? (
            <>
              <label className="field">
                <textarea rows={4} dir="auto" maxLength={5000} value={o.text} onChange={(e) => set({ text: e.target.value })} aria-label="Text to say"
                  placeholder="Stop paying monthly for video editing apps. I found a free editor…" />
                <small className="muted">{o.text.length} / 5000 · spoken with an ElevenLabs voice first</small>
              </label>
              <label className="field">
                <span>Voice {status?.hasKey && !voices && <Loader2 size={13} className="spin" />}</span>
                <select value={o.voiceId} aria-label="Voice" onChange={(e) => set({ voiceId: e.target.value })}>
                  {(voices || []).map((v) => <option key={v.id} value={v.id}>{v.name}{v.gender ? ` (${v.gender}${v.accent ? `, ${v.accent}` : ''})` : ''}</option>)}
                </select>
              </label>
            </>
          ) : (
            <label className="field">
              <select value={o.audio} aria-label="Audio" onChange={(e) => set({ audio: e.target.value })}>
                <option value="">Pick an audio from the project</option>
                {audios.map((m) => <option key={m.id} value={m.path}>{m.name}</option>)}
              </select>
              <small className="muted">{audios.length ? 'A voice-over you recorded, a voice from Text to speech, or an imported file.' : 'Record a voice-over or import audio in Audio first.'}</small>
            </label>
          )}
          <div className="field"><span>Quality</span><Seg label="Quality" value={o.resolution} onChange={(resolution) => set({ resolution })} options={models.avatar.resolutions.map((r) => [r, r])} /></div>
        </>
      )}

      <button className="btn btn-primary" disabled={!ready} onClick={generate}>
        <Wand2 size={14} /> {needPro ? 'Needs ElevenLabs Pro' : { video: 'Generate video', image: 'Generate photo', avatar: 'Make it talk' }[kind]}
      </button>
      <p className="lib-note">
        Uses your ElevenLabs credits{status?.left != null ? ` (${status.left.toLocaleString('en-US')} left)` : ''}. Failed generations are not charged.
        {kind !== 'image' ? ' A video takes a few minutes; you can keep editing meanwhile.' : ''}
      </p>

      {addError && <p className="error-text">{addError}</p>}
      <div className="gen-list">
        {mine.map((j) => (
          <div key={j.id} className="gen-job">
            <p className="gen-prompt" title={j.prompt}>{j.prompt}</p>
            {j.stage && (
              <div className="lib-loading">
                <Loader2 size={15} className="spin" /> {STAGES[j.stage] || 'Working…'}
                <button className="btn btn-ghost btn-sm" onClick={() => window.api.genStop(j.id)} title="Stop waiting"><Square size={12} /> Stop</button>
              </div>
            )}
            {j.error && <div className="result bad" role="status"><CircleAlert size={15} /><div className="result-body"><span>{j.error}</span></div></div>}
            {j.result && <Result item={j.result} onAddFile={onAddFile} onError={setAddError} onAnimate={animate} />}
          </div>
        ))}
      </div>
    </>
  );
}
