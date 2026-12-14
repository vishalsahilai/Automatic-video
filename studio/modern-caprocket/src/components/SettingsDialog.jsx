import React, { useEffect, useState } from 'react';
import { AudioLines, CircleAlert, CircleCheck, ExternalLink, Eye, EyeOff, Film, Gauge, Loader2, ShieldCheck, Sparkles, Trash2, X } from 'lucide-react';
import { StatsSettings } from './UsageStats.jsx';
import { ELEVENLABS_SIGNUP_URL } from './TextToSpeech.jsx';

const PROVIDERS = [
  { id: 'gemini', name: 'Google Gemini', needsKey: true, hint: 'The easiest key is a free one from Google AI Studio (starts with AIza). Vertex AI express keys (AQ.…) work too once the API is enabled for their project.', keyUrl: 'https://aistudio.google.com/app/apikey', keyUrlLabel: 'Get a free key (AI Studio)' },
  { id: 'groq', name: 'Groq (fast, free tier)', needsKey: true, hint: 'Free key from the Groq console (starts with gsk_). Very fast. Recommended model: openai/gpt-oss-120b (works well with the RocketPilot editing tools). "Load models" shows the ones your key can use.', keyUrl: 'https://console.groq.com/keys', keyUrlLabel: 'Get a free key (Groq)' },
  { id: 'ollama', name: 'Ollama (local, free)', needsKey: false, hint: 'Runs on this PC, no key and no internet. Install Ollama and pull a model first.', baseUrl: 'http://localhost:11434', keyUrl: 'https://ollama.com/download', keyUrlLabel: 'Download Ollama' },
  { id: 'openai', name: 'OpenAI-compatible', needsKey: true, hint: 'OpenAI, OpenRouter, LM Studio… Set the address of the service.', baseUrl: 'https://api.openai.com/v1' },
  { id: 'claude', name: 'Anthropic Claude', needsKey: true, hint: 'Key from console.anthropic.com.', keyUrl: 'https://console.anthropic.com/settings/keys', keyUrlLabel: 'Open Anthropic console' },
];

// Pixabay key for the stock library (Media > Library).
// Key of an online service (stock media, voices), saved encrypted like the AI keys.
function ServiceKey({ saved, onSaved, service, title, icon: Icon, text, url, urlLabel, signupUrl, signupLabel, keyLabel, test }) {
  const [key, setKey] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(null);
  const [result, setResult] = useState(null);
  const hint = saved.serviceKeys?.[service];
  const save = async () => {
    setBusy('save');
    const r = await window.api.settingsSaveServiceKey(service, key);
    setBusy(null);
    if (!r.ok) return setResult({ ok: false, text: r.error });
    setKey('');
    onSaved(r.settings);
    setResult({ ok: true, text: 'Saved.' });
  };
  const runTest = async () => {
    setBusy('test');
    setResult(null);
    setResult(await test(key));
    setBusy(null);
  };
  return (
    <section className="settings-section">
      <div className="settings-title"><Icon size={16} /> {title}</div>
      <p className="muted">{text} Stored encrypted on this PC.</p>
      {signupUrl && (
        <button className="btn btn-ghost btn-sm link-btn" type="button" onClick={() => window.api.openHelp(signupUrl)}>
          <ExternalLink size={13} /> {signupLabel}
        </button>
      )}
      {url && (
        <button className="btn btn-ghost btn-sm link-btn" type="button" onClick={() => window.api.openHelp(url)}>
          <ExternalLink size={13} /> {urlLabel}
        </button>
      )}
      <label className="field">
        <span>{keyLabel} {hint && <b className="key-ok"><ShieldCheck size={13} /> saved {hint}</b>}</span>
        <div className="key-row">
          <input type={show ? 'text' : 'password'} value={key} autoComplete="off" spellCheck={false} aria-label={keyLabel}
            placeholder={hint ? 'Paste a new key to replace the saved one' : 'Paste your key here'} onChange={(e) => setKey(e.target.value)} />
          <button className="icon-btn" type="button" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide key' : 'Show key'}>
            {show ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
          {hint && (
            <button className="icon-btn" type="button" aria-label={`Delete saved ${keyLabel}`} title="Delete saved key"
              onClick={async () => { onSaved(await window.api.settingsClearServiceKey(service)); setResult(null); }}><Trash2 size={15} /></button>
          )}
        </div>
      </label>
      {result && (
        <div className={`result ${result.ok ? 'ok' : 'bad'}`} role="status">
          {result.ok ? <CircleCheck size={15} /> : <CircleAlert size={15} />}
          <div className="result-body"><span>{result.text}</span></div>
        </div>
      )}
      <div className="settings-actions">
        <button className="btn" onClick={runTest} disabled={!!busy || (!key.trim() && !hint)}>
          {busy === 'test' ? <Loader2 size={14} className="spin" /> : null} Test key
        </button>
        <button className="btn btn-primary" onClick={save} disabled={!!busy || !key.trim()}>
          {busy === 'save' ? <Loader2 size={14} className="spin" /> : null} Save key
        </button>
      </div>
    </section>
  );
}

function StockSettings(props) {
  return (
    <ServiceKey {...props} service="pixabay" title="Stock videos and photos" icon={Film} keyLabel="Pixabay API key"
      text="Media > Library searches Pixabay. Pixabay keys are free: sign in on pixabay.com and copy the key from the API page."
      url="https://pixabay.com/api/docs/" urlLabel="Get a free Pixabay key" test={(k) => window.api.stockTest(k)} />
  );
}

function VoiceSettings(props) {
  return (
    <ServiceKey {...props} service="elevenlabs" title="ElevenLabs voices" icon={AudioLines} keyLabel="ElevenLabs API key"
      text="Audio > Text to speech can use ElevenLabs voices. Create a free ElevenLabs account, then copy an API key (Profile > API keys). The free plan has a monthly character limit and is for non-commercial use with credit."
      signupUrl={ELEVENLABS_SIGNUP_URL} signupLabel="Create a free ElevenLabs account"
      test={(k) => window.api.ttsTestKey(k)} />
  );
}

// Proxy: light copies of every video for the player, so weak PCs edit smoothly. The export reads the originals.
function ProxySettings({ onCleared }) {
  const [st, setSt] = useState(null);
  useEffect(() => { window.api.proxyStatus().then(setSt).catch(() => {}); }, []);
  if (!st) return null;
  const mb = (b) => (b >= 1073741824 ? `${(b / 1073741824).toFixed(1)} GB` : `${Math.max(0, Math.round(b / 1048576))} MB`);
  const clear = async () => {
    const res = await window.api.proxyClear();
    setSt(res);
    onCleared?.(res.deleted || []);
  };
  return (
    <section className="settings-section">
      <div className="settings-title"><Gauge size={16} /> Proxy (smooth editing on slower PCs)</div>
      <p className="muted">When on, CapRocket makes a light copy (540p) of every video and plays that while you edit, so even a
        weak PC stays smooth. It is made once per video, in the background. Export always uses the original files, at full quality.</p>
      <label className="stats-switch">
        <input type="checkbox" checked={st.on} onChange={async (e) => setSt(await window.api.proxySet(e.target.checked))} />
        <span>{st.on ? 'On: editing with light proxies' : 'Off: editing with the original videos'}</span>
      </label>
      <div className="proxy-store">
        <span className="muted">{st.files ? `${st.files} prox${st.files > 1 ? 'ies' : 'y'} · ${mb(st.bytes)} on disk` : 'No proxy on disk.'}</span>
        {st.files > 0 && (
          <button className="btn btn-ghost btn-sm" type="button" onClick={clear} disabled={st.on}
            title={st.on ? 'Turn Proxy off first' : 'Delete the light copies (they are made again if Proxy is turned on)'}>
            <Trash2 size={13} /> Delete proxies
          </button>
        )}
      </div>
    </section>
  );
}

export default function SettingsDialog({ onClose, onProxiesCleared }) {
  const [saved, setSaved] = useState(null); // public settings from the main process
  const [provider, setProvider] = useState('gemini');
  const [model, setModel] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState(null); // 'save' | 'test' | 'models'
  const [models, setModels] = useState([]); // model ids offered by the provider
  const [result, setResult] = useState(null); // { ok, text }

  const load = (s, p = s.provider) => {
    setSaved(s);
    setProvider(p);
    setModel(s.models[p] || s.defaultModels[p]);
    setBaseUrl(s.baseUrls[p] || '');
    setApiKey('');
    setResult(null);
    setModels([]);
  };
  useEffect(() => {
    window.api.settingsGet().then((s) => load(s));
  }, []);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!saved) return null;
  const info = PROVIDERS.find((p) => p.id === provider);
  const hint = saved.keys[provider];
  const draft = { provider, model, baseUrl, apiKey };

  const switchProvider = (p) => {
    setProvider(p);
    setModel(saved.models[p] || saved.defaultModels[p]);
    setBaseUrl(saved.baseUrls[p] || '');
    setApiKey('');
    setResult(null);
    setModels([]);
  };

  const save = async () => {
    setBusy('save');
    const res = await window.api.settingsSave(draft);
    setBusy(null);
    if (!res.ok) return setResult({ ok: false, text: res.error });
    load(res.settings, provider);
    setResult({ ok: true, text: 'Saved.' });
  };

  const test = async () => {
    setBusy('test');
    setResult(null);
    const r = await window.api.aiTest(draft);
    setBusy(null);
    setResult(r.ok ? { ok: true, text: `Connected in ${(r.ms / 1000).toFixed(1)}s. The model replied: "${r.reply}"` } : { ok: false, text: r.error, link: r.link, linkLabel: r.linkLabel, suggestModel: r.suggestModel });
  };

  const loadModels = async () => {
    setBusy('models');
    setResult(null);
    const r = await window.api.aiModels(draft);
    setBusy(null);
    if (!r.ok) return setResult({ ok: false, text: r.error, link: r.link, linkLabel: r.linkLabel });
    setModels(r.models);
    setResult({ ok: true, text: `${r.models.length} models available. Pick one from the Model list.` });
  };

  const removeKey = async () => {
    load(await window.api.settingsClearKey(provider), provider);
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="settings-title" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal settings">
        <div className="settings-head">
          <h3 id="settings-title">Settings</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close settings"><X size={16} /></button>
        </div>

        <section className="settings-section">
          <div className="settings-title"><Sparkles size={16} /> AI assistant</div>
          <p className="muted">The assistant (RocketPilot) uses this service to understand your requests. Your key is stored encrypted on this PC and is never shown again.</p>

          <label className="field">
            <span>Provider</span>
            <select value={provider} onChange={(e) => switchProvider(e.target.value)}>
              {PROVIDERS.map((p) => <option key={p.id} value={p.id}>{p.name}{saved.keys[p.id] ? '  ✓' : ''}</option>)}
            </select>
          </label>
          <p className="muted">{info.hint}</p>
          {info.keyUrl && (
            <button className="btn btn-ghost btn-sm link-btn" type="button" onClick={() => window.api.openHelp(info.keyUrl)}>
              <ExternalLink size={13} /> {info.keyUrlLabel}
            </button>
          )}

          {info.needsKey && (
            <label className="field">
              <span>
                API key
                {hint && <b className="key-ok"><ShieldCheck size={13} /> saved {hint}</b>}
              </span>
              <div className="key-row">
                <input type={showKey ? 'text' : 'password'} value={apiKey} autoComplete="off" spellCheck={false}
                  placeholder={hint ? 'Paste a new key to replace the saved one' : 'Paste your key here'}
                  onChange={(e) => setApiKey(e.target.value)} />
                <button className="icon-btn" type="button" onClick={() => setShowKey((v) => !v)} aria-label={showKey ? 'Hide key' : 'Show key'}>
                  {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
                {hint && <button className="icon-btn" type="button" onClick={removeKey} aria-label="Delete saved key" title="Delete saved key"><Trash2 size={15} /></button>}
              </div>
            </label>
          )}

          <label className="field">
            <span>
              Model
              <button className="btn btn-ghost btn-sm" type="button" onClick={loadModels}
                disabled={!!busy || (info.needsKey && !apiKey.trim() && !hint)}>
                {busy === 'models' ? <Loader2 size={13} className="spin" /> : null} Load models
              </button>
            </span>
            <input type="text" list="model-ids" value={model} spellCheck={false} onChange={(e) => setModel(e.target.value)} />
            <datalist id="model-ids">{models.map((m) => <option key={m} value={m} />)}</datalist>
            <small className="muted">Use the model id (for example gemini-3.8-flash), not the display name. “Load models” lists the real ones.</small>
          </label>

          {(provider === 'ollama' || provider === 'openai' || baseUrl) && (
            <label className="field">
              <span>Address (optional for hosted services)</span>
              <input type="text" value={baseUrl} spellCheck={false} placeholder={info.baseUrl || 'Default'} onChange={(e) => setBaseUrl(e.target.value)} />
            </label>
          )}

          {!saved.encryption && info.needsKey && (
            <p className="error-text">Secure storage is not available on this PC, so keys cannot be saved.</p>
          )}

          {result && (
            <div className={`result ${result.ok ? 'ok' : 'bad'}`} role="status">
              {result.ok ? <CircleCheck size={15} /> : <CircleAlert size={15} />}
              <div className="result-body">
                <span>{result.text}</span>
                {result.suggestModel && (
                  <button className="btn btn-sm btn-primary" type="button"
                    onClick={() => { setModel(result.suggestModel); setResult(null); }}>
                    Use {result.suggestModel}
                  </button>
                )}
                {result.link && (
                  <button className="btn btn-sm" type="button" onClick={() => window.api.openHelp(result.link)}>
                    <ExternalLink size={13} /> {result.linkLabel || 'Open the Google page'}
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="settings-actions">
            <button className="btn" onClick={test} disabled={!!busy || (info.needsKey && !apiKey.trim() && !hint)}>
              {busy === 'test' ? <Loader2 size={14} className="spin" /> : null} Test connection
            </button>
            <button className="btn btn-primary" onClick={save} disabled={!!busy}>
              {busy === 'save' ? <Loader2 size={14} className="spin" /> : null} Save
            </button>
          </div>
        </section>

        <ProxySettings onCleared={onProxiesCleared} />
        <StockSettings saved={saved} onSaved={(st) => setSaved(st)} />
        <VoiceSettings saved={saved} onSaved={(st) => setSaved(st)} />
        <StatsSettings />
      </div>
    </div>
  );
}
