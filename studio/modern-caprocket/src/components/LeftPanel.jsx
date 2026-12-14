import { isCameraEffect } from '../cameraEffects.js';
import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight, Captions as CaptionsIcon, Contrast, Film, FolderOpen, ImagePlus, Mic, Music, Plus, SlidersHorizontal,
  Loader2, Smile, Sparkles, Square, Trash2, Type, Upload, X,
  Layers, ChevronLeft, ChevronRight, Sparkles as SparklesIcon, Award, FolderPlus, MonitorUp, Wand2, History, UserRound, Users, LayoutTemplate,
} from 'lucide-react';
import Generate from './Generate.jsx';
import { TemplatesTab } from './Templates.jsx';
import GradePanel from './GradePanel.jsx';
import { LookThumb } from './FilterThumbs.jsx';
import { FILTER_CATS, filterName } from '../fx/filters.js';
import { BUNDLED_LUTS } from '../fx/lut.js';
import { formatTime, proxyPrefOn, toFileUrl } from '../store.js';
import { DEFAULT_ADJUST, EFFECTS, FILTERS, STICKERS, TRANSITIONS } from '../effects.js';
import { dragProps } from '../dnd.js';
import Slider from './Slider.jsx';
import AudioLibrary, { MUSIC_TAGS, SFX_TAGS, TROLL_TAGS } from './AudioLibrary.jsx';
import StockLibrary, { CHIPS as STOCK_CHIPS } from './StockLibrary.jsx';
import SideNav, { TabFrame } from './SideNav.jsx';
import { FxThumb, samplePictureUrl } from '../fx/previews.jsx';
import MediaFavorites from './MediaFavorites.jsx';
import { FavStar, favFile } from '../favorites.jsx';
import { TemplateGrid } from './TextInspector.jsx';
import { TEMPLATE_CATEGORIES, TEXT_TEMPLATES } from '../text/catalog.js';

export const TABS = [
  { id: 'media', icon: Film, name: 'Media' },
  { id: 'audio', icon: Music, name: 'Audio' },
  { id: 'templates', icon: LayoutTemplate, name: 'Templates' },
  { id: 'generate', icon: Wand2, name: 'Generate' },
  { id: 'text', icon: Type, name: 'Text' },
  { id: 'stickers', icon: Smile, name: 'Stickers' },
  { id: 'effects', icon: Sparkles, name: 'Effects' },
  { id: 'transitions', icon: ArrowLeftRight, name: 'Transitions' },
  { id: 'captions', icon: CaptionsIcon, name: 'Captions' },
  { id: 'filters', icon: Contrast, name: 'Filters' },
  { id: 'adjust', icon: SlidersHorizontal, name: 'Adjust' },
];

// Default category of each tab (the side column remembers the last one per tab).
const SUB_DEFAULT = { media: 'yours', audio: 'music:Vlog', templates: 'all', generate: 'video', text: 'All', stickers: 'animated' };

export default function LeftPanel(props) {
  const { tab, setTab } = props;
  const [sub, setSubState] = useState(SUB_DEFAULT);
  const setSub = (id) => setSubState((s) => ({ ...s, [tab]: id }));
  const p = { ...props, sub: sub[tab], setSub };
  const barRef = useRef(null);
  const [scroll, setScroll] = useState({ left: false, right: false });
  const measure = () => {
    const el = barRef.current;
    if (el) setScroll({ left: el.scrollLeft > 2, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 2 });
  };
  useEffect(() => {
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(barRef.current);
    return () => ro.disconnect();
  }, []);
  const scrollBar = (d) => barRef.current.scrollBy({ left: d * 200, behavior: 'smooth' });
  return (
    <aside className="left">
      <div className="tabbar-wrap">
        {scroll.left && <button className="tabbar-arrow left" onClick={() => scrollBar(-1)} aria-label="More tabs on the left"><ChevronLeft size={15} /></button>}
        <nav className="tabbar" aria-label="Library" ref={barRef} onScroll={measure}
          onWheel={(e) => { if (e.deltaY) barRef.current.scrollLeft += e.deltaY; }}>
          {TABS.map((t) => {
            const Icon = t.icon;
            return (
              <button key={t.id} className={`tab-btn ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)} aria-pressed={tab === t.id}>
                <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
                <span>{t.name}</span>
              </button>
            );
          })}
        </nav>
        {scroll.right && <button className="tabbar-arrow right" onClick={() => scrollBar(1)} aria-label="More tabs on the right"><ChevronRight size={15} /></button>}
      </div>
      <div className="library">
        {tab === 'media' && <MediaTab {...p} />}
        {tab === 'audio' && <AudioTab {...p} />}
        {tab === 'templates' && <TemplatesTab {...p} />}
        {tab === 'generate' && <GenerateTab {...p} />}
        {tab === 'text' && <TextTab {...p} />}
        {tab === 'stickers' && <StickersTab {...p} />}
        {tab === 'effects' && <TabFrame><EffectsTab {...p} /></TabFrame>}
        {tab === 'transitions' && <TabFrame><TransitionsTab {...p} /></TabFrame>}
        {tab === 'captions' && <TabFrame><CaptionsTab {...p} /></TabFrame>}
        {tab === 'filters' && <TabFrame><FiltersTab {...p} /></TabFrame>}
        {tab === 'adjust' && <TabFrame><AdjustTab {...p} /></TabFrame>}
      </div>
    </aside>
  );
}

function Head({ title, hint, children }) {
  return (
    <div className="lib-head">
      <div>
        <h2>{title}</h2>
        {hint && <p>{hint}</p>}
      </div>
      {children}
    </div>
  );
}

// A media item. Click selects it and plays it in the player (then Delete removes it), double-click adds it to the
// timeline.
function MediaCard({ m, onAdd, onRemove, onOverlay, onPeek, peeking }) {
  const onKeyDown = (e) => {
    if (!onRemove || (e.key !== 'Delete' && e.key !== 'Backspace')) return;
    // Handled here so the timeline's Delete shortcut does not also remove the selected clip.
    e.preventDefault();
    e.stopPropagation();
    onRemove(m.id);
  };
  return (
    <div className={`asset ${peeking ? 'peeking' : ''}`} tabIndex={0} {...dragProps({ kind: 'media', id: m.id, mediaType: m.type })} onKeyDown={onKeyDown}
      onClick={(e) => { if (onPeek && !e.target.closest('button')) onPeek(m.id); }}
      onDoubleClick={() => onAdd(m.id)}
      title={`${m.name}\n${onPeek ? 'Click to watch it in the player · ' : ''}Drag to the timeline or double-click${onRemove ? '\nDelete: remove from the project' : ''}`}>
      <div className="asset-thumb">
        {m.type === 'video' && (m.thumb && m.thumbCount > 1 ? (
          // One frame of the sprite at the video's own shape: a tall video shows tall, with bars at the sides.
          <div className="asset-sprite" style={{
            aspectRatio: `${m.thumbW || 16} / ${m.thumbH || 9}`,
            [(m.thumbW || 16) / (m.thumbH || 9) < 16 / 9 ? 'height' : 'width']: '100%',
            backgroundImage: `url("${toFileUrl(m.thumb)}")`,
            backgroundSize: `${m.thumbCount * 100}% 100%`,
            backgroundPosition: `${(Math.min(1, m.thumbCount - 1) / (m.thumbCount - 1)) * 100}% 0`,
          }} />
        ) : <video src={toFileUrl(m.path) + '#t=0.5'} preload="metadata" muted />)}
        {m.type === 'image' && <img src={toFileUrl(m.path)} alt="" draggable={false} />}
        {m.type === 'audio' && (
          <div className="asset-audio">
            {m.wave ? <img src={toFileUrl(m.wave)} alt="" draggable={false} /> : <Music size={22} aria-hidden="true" />}
          </div>
        )}
        {m.type !== 'image' && <span className="asset-dur">{formatTime(m.duration).slice(0, 5)}</span>}
        {m.optimizing && <span className="asset-opt" title="Making a light preview copy so this video plays smoothly. Export uses the original.">Optimizing…</span>}
        {!m.optimizing && m.lightProxy && proxyPrefOn() && (
          <span className="asset-opt proxy" title="Plays from a light proxy copy. Export uses the original at full quality.">Proxy</span>
        )}
        <button className="asset-add" onClick={() => onAdd(m.id)} aria-label={`Add ${m.name} to the timeline`}><Plus size={14} /></button>
        {onOverlay && m.type !== 'audio' && (
          <button className="asset-add overlay" onClick={() => onOverlay(m.id)} aria-label={`Add ${m.name} as an overlay`}
            title="Add as overlay (picture in picture)"><Layers size={13} /></button>
        )}
        {m.path && <FavStar entry={favFile(m)} className="asset-star" />}
        {onRemove && (
          <button className="asset-remove" onClick={() => onRemove(m.id)} aria-label={`Remove ${m.name}`} title="Remove from the project (Delete)"><Trash2 size={12} /></button>
        )}
      </div>
      <div className="asset-name">{m.name}</div>
    </div>
  );
}

function MediaTab({ media, onImport, onAdd, onRemoveMedia, onAddAsOverlay, onStockAdd, onAddFile, onOpenSettings, stockKey, sub, setSub, onRecordScreen, onPeek, peekId }) {
  const visual = media; // videos, photos and audio
  const nav = (
    <SideNav value={sub} onChange={setSub} label="Media categories" items={[
      { id: 'import', label: 'Import', icon: FolderPlus, action: onImport },
      { id: 'record', label: 'Record screen', icon: MonitorUp, action: onRecordScreen },
      { id: 'yoursGroup', label: 'Yours', children: [{ id: 'yours', label: 'This project' }, { id: 'favorites', label: 'Favorites' }] },
      { id: 'video', label: 'Stock videos', children: STOCK_CHIPS.video.map(([c]) => ({ id: `video:${c}`, label: c })) },
      { id: 'photo', label: 'Stock photos', children: STOCK_CHIPS.photo.map(([c]) => ({ id: `photo:${c}`, label: c })) },
    ]} />
  );
  const [kind, chip] = sub.split(':');
  return (
    <TabFrame nav={nav}>
      {sub === 'yours' ? (
        <>
          <Head title="Media" hint="Videos, photos and audio in this project">
            <div className="head-btns">
              <button className="btn btn-sm" onClick={onRecordScreen} title="Record your screen, a window, the computer sound, the microphone and the camera"><MonitorUp size={14} /> Record</button>
              <button className="btn btn-primary btn-sm" onClick={onImport}><Upload size={14} /> Import</button>
            </div>
          </Head>
          {!visual.length ? (
            <button className="dropzone" onClick={onImport}>
              <span className="dz-icon"><ImagePlus size={26} /></span>
              <b>Import media</b>
              <span>Drag videos, photos and audio here from Explorer, or click to browse</span>
            </button>
          ) : (
            <div className="asset-grid">
              {visual.map((m) => <MediaCard key={m.id} m={m} onAdd={onAdd} onRemove={onRemoveMedia} onOverlay={onAddAsOverlay} onPeek={onPeek} peeking={peekId === m.id} />)}
            </div>
          )}
        </>
      ) : sub === 'favorites' ? (
        <div className="pad-block">
          <MediaFavorites onStockAdd={onStockAdd} onAddFile={onAddFile} />
        </div>
      ) : (
        <div className="pad-block">
          <StockLibrary kind={kind} chip={chip} onStockAdd={onStockAdd} onOpenSettings={onOpenSettings} hasKey={stockKey} />
        </div>
      )}
    </TabFrame>
  );
}

function AudioTab(props) {
  const { sub, setSub, onImport } = props;
  const nav = (
    <SideNav value={sub} onChange={setSub} label="Audio categories" items={[
      { id: 'import', label: 'Import', icon: FolderPlus, action: onImport },
      { id: 'yoursGroup', label: 'Yours', children: [{ id: 'yours', label: 'This project' }, { id: 'yours:favorites', label: 'Favorites' }] },
      { id: 'music', label: 'Music', children: MUSIC_TAGS.map(([c]) => ({ id: `music:${c}`, label: c })) },
      // Sound effects from every source in one list per category, plus the built-ins that work offline.
      { id: 'sfx', label: 'Sound FX', children: [{ id: 'sfx:offline', label: 'Offline' }, ...SFX_TAGS.map(([c]) => ({ id: `sfx:${c}`, label: c }))] },
      // Meme sounds from MyInstants.
      { id: 'trolls', label: 'Trolls', children: TROLL_TAGS.map(([c]) => ({ id: `trolls:${c}`, label: c })) },
      { id: 'tts', label: 'Text to speech', icon: Mic },
      { id: 'credits', label: 'Credits', icon: Award },
    ]} />
  );
  return (
    <TabFrame nav={nav}>
      <div className="pad-block">
        <AudioLibrary {...props} section={sub} onAddMedia={props.onAdd} MediaCard={MediaCard} />
      </div>
    </TabFrame>
  );
}

// AI videos, photos and talking avatars (ElevenLabs for now).
function GenerateTab({ sub, setSub, media, onAddFile, onOpenSettings }) {
  const nav = (
    <SideNav value={sub} onChange={setSub} label="Generate" items={[
      { id: 'video', label: 'Video', icon: Film },
      { id: 'image', label: 'Photo', icon: ImagePlus },
      { id: 'avatar', label: 'Talking avatar', icon: UserRound },
      { id: 'avatars', label: 'My avatars', icon: Users },
      { id: 'history', label: 'Generated', icon: History },
    ]} />
  );
  return (
    <TabFrame nav={nav}>
      <div className="pad-block">
        <Generate view={sub} onView={setSub} media={media} onAddFile={onAddFile} onOpenSettings={onOpenSettings} />
      </div>
    </TabFrame>
  );
}

function TextTab({ onAddText, sub, setSub }) {
  const nav = (
    <SideNav value={sub} onChange={setSub} label="Text categories" items={[
      { id: 'add', label: 'Add text', icon: Plus, action: () => onAddText({}) },
      ...TEMPLATE_CATEGORIES.map((c) => ({ id: c, label: c })),
    ]} />
  );
  return (
    <TabFrame nav={nav}>
      <Head title={sub === 'All' ? 'Text templates' : sub} hint="Click or drag a style to the timeline">
        <button className="btn btn-primary btn-sm" onClick={() => onAddText({})}><Plus size={14} /> Add text</button>
      </Head>
      <div className="pad-block">
        <TemplateGrid draggable category={sub} onPick={(t) => onAddText({ ...t.patch, template: t.id })} />
      </div>
    </TabFrame>
  );
}

// Animated stickers (Noto Animated Emoji by Google, CC BY 4.0): searchable, by category. A sticker is downloaded
// the first time it is added; downloaded ones play in the grid.
const STICKER_CATS = ['All', 'Smileys and emotions', 'People', 'Animals and nature', 'Food and drink', 'Travel and places', 'Activities and events', 'Objects', 'Symbols', 'Flags'];
function AnimatedStickers({ onAddSticker }) {
  const [data, setData] = useState(null); // { items, downloaded: Set, dir } | { error }
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('All');
  const [busy, setBusy] = useState({}); // id -> true | error text
  const load = () => window.api.stickersList().then((r) => setData(r.error ? r : { ...r, downloaded: new Set(r.downloaded) }));
  useEffect(() => { load(); }, []);
  if (!data) return <p className="empty-note"><Loader2 size={14} className="spin" /> Loading stickers…</p>;
  if (data.error) {
    return (
      <div className="empty-note">
        <p className="error-text">{data.error}</p>
        <button className="btn btn-sm" onClick={() => { setData(null); load(); }}>Try again</button>
      </div>
    );
  }
  const words = q.trim().toLowerCase();
  const shown = data.items.filter((s) => (cat === 'All' || s.category === cat)
    && (!words || s.name.toLowerCase().includes(words) || s.tags.some((t) => t.toLowerCase().includes(words))));
  const add = async (s) => {
    setBusy((b) => ({ ...b, [s.id]: true }));
    const res = await onAddSticker(s);
    setBusy((b) => ({ ...b, [s.id]: res?.error || false }));
    if (!res?.error) setData((d) => ({ ...d, downloaded: new Set([...d.downloaded, s.id]) }));
  };
  const file = (id) => toFileUrl(`${data.dir}/noto-${id}.gif`);
  return (
    <>
      <div className="anim-sticker-bar">
        <input type="search" placeholder="Search stickers (smile, heart, fire…)" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search stickers" />
        <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Sticker category">
          {STICKER_CATS.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      <div className="sticker-grid anim">
        {shown.map((s) => (
          <button key={s.id} className="sticker-btn" onClick={() => add(s)} disabled={busy[s.id] === true}
            title={typeof busy[s.id] === 'string' ? busy[s.id] : s.name} aria-label={`Animated sticker ${s.name}`}>
            {busy[s.id] === true ? <Loader2 size={18} className="spin" />
              : data.downloaded.has(s.id) ? <img src={file(s.id)} alt="" draggable={false} loading="lazy" /> : s.char}
          </button>
        ))}
      </div>
      {!shown.length && <p className="empty-note">No sticker matches.</p>}
      <p className="muted small pad-x">Animated emoji: Noto Emoji by Google, CC BY 4.0. Downloaded once, then they work offline.</p>
    </>
  );
}

function StickersTab({ media, onAddOverlay, onAddSticker, sub, setSub }) {
  const images = media.filter((m) => m.type === 'image');
  const nav = (
    <SideNav value={sub} onChange={setSub} label="Sticker categories" items={[
      { id: 'animated', label: 'Animated' },
      { id: 'emoji', label: 'Emoji' },
      { id: 'images', label: 'Your images' },
    ]} />
  );
  return (
    <TabFrame nav={nav}>
      {sub === 'animated' ? (
        <>
          <Head title="Animated stickers" hint="Click to add at the playhead, on the Stickers track" />
          <AnimatedStickers onAddSticker={onAddSticker} />
        </>
      ) : sub === 'images' ? (
        <>
          <Head title="Your images" hint="Photos from Media, as overlays on the Stickers track" />
          {images.length ? (
            <div className="asset-grid">
              {images.map((m) => <MediaCard key={m.id} m={m} onAdd={(id) => onAddOverlay({ mediaId: id, size: 300 })} />)}
            </div>
          ) : <p className="empty-note">Import a PNG (ideally with a transparent background) in Media to use it here.</p>}
        </>
      ) : (
        <>
          <Head title="Emoji" hint="Click or drag to the Stickers track" />
          <div className="sticker-grid">
            {STICKERS.map((e) => (
              <button key={e} className="sticker-btn" onClick={() => onAddOverlay({ emoji: e })} {...dragProps({ kind: 'sticker', emoji: e })}
                aria-label={`Sticker ${e}`}>{e}</button>
            ))}
          </div>
        </>
      )}
    </TabFrame>
  );
}

function NeedClip({ target }) {
  if (target) return null;
  return <p className="hint">Select a video clip in the timeline, or drag an item onto a clip.</p>;
}

function EffectsTab({ target, updateTarget, clipSelected, onAddFreeEffect }) {
  const [search,setSearch]=useState('');
  const fx = clipSelected ? target?.clip.effects || [] : [];
  const toggle = (id) => updateTarget({ effects: fx.includes(id) ? fx.filter((x) => x !== id) : [...fx, id] });
  // Like CapCut: with a clip selected the effect goes on that clip; otherwise it goes on the Effects track at
  // the playhead, as an object you can move and stretch over several clips.
  const pick = (id) => isCameraEffect(id)?onAddFreeEffect(id):(clipSelected && target ? toggle(id) : onAddFreeEffect(id));
  const groups = [['Basic', EFFECTS.filter((e) => !e.group)], ...['Retro & glitch', 'Particles & light', 'Motion'].map((g) => [g, EFFECTS.filter((e) => e.group === g)])];
  return (
    <>
      <Head title="Effects" hint="Zoom and Glow target the selected picture, or the picture at the playhead" />
      <p className="hint fx-mode">{clipSelected
        ? 'On the selected clip: the effect lasts the whole clip. Click an empty spot of the timeline to add free effects instead.'
        : 'On the Effects track: move it and stretch it over any part of the video. Select a clip first to put the effect on that clip.'}</p>
      <label className="field pad"><span>Search effects</span><input aria-label="Search effects" type="search" value={search} onChange={e=>setSearch(e.target.value)} /></label>
      {groups.map(([g, entries]) => {const list=entries.filter(e=>e.name.toLowerCase().includes(search.toLowerCase()));return list.length>0 && (
        <div key={g} className="fx-group">
          <span className="lib-group-name pad-x">{g}</span>
          <div className="tile-grid">
            {list.map((e) => (
              <button key={e.id} className={`tile ${fx.includes(e.id) ? 'on' : ''}`} onClick={() => pick(e.id)}
                aria-label={`Add ${e.name}`} aria-pressed={fx.includes(e.id)} {...dragProps({ kind: 'effect', id: e.id })}>
                <span className="tile-preview fx-live">{isCameraEffect(e.id)?<span className="camera-effect-icon">{e.icon}</span>:<FxThumb kind="effect" id={e.id} />}</span>
                <span className="tile-label">{e.name}</span><span className="camera-add" aria-hidden="true">+</span>
              </button>
            ))}
          </div>
        </div>
      );})}
    </>
  );
}

function TransitionsTab({ target, updateTarget }) {
  const ok = target && target.index > 0;
  const cur = target?.clip.transition;
  const [dur, setDur] = useState(0.5);
  return (
    <>
      <Head title="Transitions" hint="Between the previous clip and the selected one" />
      {!ok && <p className="hint">Select a clip (not the first one), or drag a transition onto a clip.</p>}
      <div className="field pad">
        <span>Duration <b>{dur.toFixed(1)}s</b></span>
        <input type="range" min="0.2" max="2" step="0.1" value={dur} onChange={(e) => {
          const d = Number(e.target.value);
          setDur(d);
          if (ok && cur) updateTarget({ transition: { ...cur, duration: d } });
        }} />
      </div>
      <div className="tile-grid">
        <button className={`tile ${ok && !cur ? 'on' : ''}`} onClick={() => ok && updateTarget({ transition: null })}>
          <span className="tile-preview"><X size={20} /></span>
          <span className="tile-label">None</span>
        </button>
        {TRANSITIONS.map((t) => (
          <button key={t.id} className={`tile ${cur?.type === t.id ? 'on' : ''}`} {...dragProps({ kind: 'transition', id: t.id, duration: dur })}
            onClick={() => ok && updateTarget({ transition: { type: t.id, duration: t.fx ? t.duration : dur } })}>
            <span className="tile-preview fx-live"><FxThumb kind="transition" id={t.id} duration={t.fx ? t.duration : 0.8} /></span>
            <span className="tile-label">{t.name}</span>
          </button>
        ))}
      </div>
    </>
  );
}

const CAPTION_LANGS = [
  { id: 'auto', name: 'Auto-detect' }, { id: 'ar', name: 'Arabic (incl. Darija)' }, { id: 'fr', name: 'French' },
  { id: 'en', name: 'English' }, { id: 'es', name: 'Spanish' }, { id: 'de', name: 'German' }, { id: 'tr', name: 'Turkish' },
];

// Speech models, each downloaded on first use: base is quick; large-v3-turbo is much better at Arabic; darija is a
// Whisper medium trained on Moroccan Darija (Arabic only). Only the ones the app can download are listed.
const CAPTION_MODELS = [
  { id: 'base', name: 'Fast (base)', size: '150 MB' },
  { id: 'turbo', name: 'Accurate: Arabic (large-v3-turbo)', size: '575 MB' },
  { id: 'darija', name: 'Moroccan Darija (whisper-medium-darija)', size: '540 MB', arabicOnly: true },
];

function CaptionsTab({ onAddText, captions, project, dispatch }) {
  const [lang, setLang] = useState('auto');
  const [model, setModel] = useState('base');
  const models = CAPTION_MODELS.filter((m) => !captions.available || captions.available.includes(m.id));
  const modelInfo = CAPTION_MODELS.find((m) => m.id === model);
  const needsDownload = !captions.models?.[model];
  const [source, setSource] = useState('all');
  const [tplId, setTplId] = useState('cap-classic');
  const tpl = TEXT_TEMPLATES.find((t) => t.id === tplId);
  const pickStyle = (t) => {
    setTplId(t.id);
    if (project.textClips.some((c) => c.caption)) dispatch({ type: 'styleCaptions', patch: { ...t.patch, template: t.id } });
  };
  const [len, setLen] = useState(42);
  const count = project.textClips.filter((c) => c.caption).length;
  const busy = !!captions.busy;
  return (
    <>
      <Head title="Captions" hint="AI captions, generated locally for free" />
      <div className="card">
        <div className="card-row">
          <span className="card-icon accent"><Sparkles size={18} /></span>
          <div>
            <b>Auto captions</b>
            <p>Whisper runs on your computer.{needsDownload && ` First use of this model downloads ~${modelInfo.size}.`}</p>
          </div>
        </div>
        <label className="field">
          <span>Language</span>
          <select value={modelInfo.arabicOnly ? 'ar' : lang} disabled={busy || modelInfo.arabicOnly} onChange={(e) => setLang(e.target.value)}>
            {CAPTION_LANGS.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Model</span>
          <select value={model} disabled={busy} onChange={(e) => setModel(e.target.value)}>
            {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
        {lang === 'ar' && model === 'base' && (
          <p className="muted small">For Arabic, the Accurate model gets far more words right{models.some((m) => m.id === 'darija') ? ', and the Darija one is made for Moroccan Darija' : ''} (both take longer).</p>
        )}
        <label className="field">
          <span>Transcribe</span>
          <select value={source} disabled={busy} onChange={(e) => setSource(e.target.value)}>
            <option value="all">Video + Audio track</option>
            <option value="video">Video clips only</option>
            <option value="audio">Audio track only</option>
          </select>
        </label>
        <label className="field">
          <span>Max line length <b>{len}</b></span>
          <input type="range" min="16" max="80" step="2" value={len} disabled={busy} onChange={(e) => setLen(Number(e.target.value))} />
        </label>
        <button className="btn btn-primary btn-block" disabled={busy || !(project.videoClips.length || project.audioClips.length)}
          onClick={() => captions.run({ language: modelInfo.arabicOnly ? 'ar' : lang, maxLen: len, source, model, style: { ...tpl.patch, template: tpl.id } })}>
          {busy ? 'Working…' : count ? 'Regenerate' : 'Generate captions'}
        </button>
        {busy && (
          <div className="progress-block" aria-live="polite">
            <span>{captions.stage} · {Math.round((captions.progress || 0) * 100)}%</span>
            <div className="progress"><div style={{ width: `${(captions.progress || 0) * 100}%` }} /></div>
          </div>
        )}
        {captions.error && <CaptionError error={captions.error} />}
        {!(project.videoClips.length || project.audioClips.length) && <p className="muted">Add a video or an audio clip to the timeline first.</p>}
      </div>
      <div className="card">
        <b>Caption style</b>
        <p className="muted">{count ? `Applies to all ${count} captions.` : 'Used when you generate captions.'}</p>
        <TemplateGrid captionOnly activeId={tplId} onPick={pickStyle} />
        {count > 0 && (
          <button className="btn btn-ghost btn-sm" onClick={() => dispatch({ type: 'setCaptions', segments: [] })}>
            <Trash2 size={14} /> Remove auto captions
          </button>
        )}
      </div>
      <div className="card">
        <b>Manual caption</b>
        <p className="muted">A caption line at the bottom of the frame, at the playhead.</p>
        <button className="btn btn-sm" onClick={() => onAddText({ size: 44, y: 0.9, box: true, boxColor: '#000000', outline: false, font: 'segoe', anim: 'none' })}>
          <Plus size={14} /> Add caption
        </button>
      </div>
    </>
  );
}

// Error box: short reason plus a button to open the full whisper log.
function CaptionError({ error }) {
  const [msg, logPath] = error.split('\n\nFull log: ');
  return (
    <div className="error-box" role="alert">
      <b>Couldn't generate captions</b>
      <p>{msg.replace('Auto captions failed.\n', '')}</p>
      {logPath && (
        <button className="btn btn-ghost btn-sm" onClick={() => window.api.showInFolder(logPath.trim())}>
          <FolderOpen size={14} /> Open log
        </button>
      )}
    </div>
  );
}

// With several clips selected in the timeline, the Filters and Adjust tabs change all of them.
function ManyNote({ count }) {
  if (count < 2) return null;
  return <p className="hint many">Applies to the {count} selected clips.</p>;
}

function FiltersTab({ target, updateTarget, media, selectedCount = 0, dispatch }) {
  const current = target?.clip.filter || 'none';
  const k = target?.clip.filterIntensity ?? 100;
  return (
    <>
      <Head title="Filters" hint="Click or drag onto a clip" />
      <NeedClip target={target} />
      <ManyNote count={selectedCount} />
      {target && current !== 'none' && (
        <div className="pad-block filter-k">
          <Slider dispatch={dispatch} label={`${filterName(current)} intensity`} value={k} min={0} max={100} step={1}
            fmt={(v) => `${Math.round(v)}`} onChange={(v) => updateTarget({ filterIntensity: v })} />
        </div>
      )}
      {FILTER_CATS.map((cat) => (
        <div key={cat} className="look-cat">
          <div className="look-cat-title">{cat}</div>
          <div className="tile-grid">
            {FILTERS.filter((f) => f.cat === cat).map((f) => (
              <button key={f.id} className={`tile ${current === f.id && target ? 'on' : ''}`}
                onClick={() => target && updateTarget({ filter: f.id })} {...dragProps({ kind: 'filter', id: f.id })}>
                <span className="tile-preview filter-thumb"><LookThumb filterId={f.id === 'none' ? null : f.id} /></span>
                <span className="tile-label">{f.name}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
      <div className="look-cat">
        <div className="look-cat-title">LUTs <span className="dim">by slay (CC BY 4.0)</span></div>
        <div className="tile-grid">
          {BUNDLED_LUTS.map((l) => {
            // A LUT tile is a filter like the others: picking it replaces the current filter; None removes it.
            const id = `lut:${l.file}`;
            return (
              <button key={l.file} className={`tile ${target && current === id ? 'on' : ''}`} title={`LUT ${l.name}`}
                onClick={() => target && updateTarget({ filter: id })}>
                <span className="tile-preview filter-thumb"><LookThumb lutRef={l.ref} /></span>
                <span className="tile-label">{l.name}</span>
              </button>
            );
          })}
        </div>
        <p className="hint">One filter at a time: a new one replaces the current one, None removes it. Your own LUTs: Adjust &gt; Basic &gt; LUT &gt; Import .cube.</p>
      </div>
    </>
  );
}

function AdjustTab({ media: library = [], target, updateTarget, dispatch, selectedCount = 0, onApplyLookToAll }) {
  const media = target && library.find((m) => m.id === target.clip.mediaId);
  return (
    <>
      <Head title="Adjust" hint="Color and light of the clip" />
      <NeedClip target={target} />
      <ManyNote count={selectedCount} />
      {target && (
        <div className="pad-block">
          <GradePanel grade={target.clip.grade} adjust={target.clip.adjust} dispatch={dispatch}
            autoFrom={media ? { media, clip: target.clip } : undefined}
            onGrade={(grade) => updateTarget({ grade })} onAdjust={(adjust) => updateTarget({ adjust })}
            onApplyAll={onApplyLookToAll ? () => onApplyLookToAll(target.clip) : undefined} />
        </div>
      )}
    </>
  );
}
