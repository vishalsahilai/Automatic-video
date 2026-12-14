// App settings stored in <userData>/settings.json.
// API keys are encrypted with Electron safeStorage (Windows DPAPI: only this Windows user on this PC can
// decrypt them). They are never written in plain text, never logged and never sent to the renderer;
// the UI only gets a short hint (last 4 characters).
const fs = require('fs');
const path = require('path');
const { app, safeStorage } = require('electron');

const PROVIDERS = ['gemini', 'groq', 'ollama', 'openai', 'claude'];
const DEFAULT_MODELS = {
  gemini: 'gemini-3.8-flash',
  groq: 'openai/gpt-oss-120b',
  ollama: 'qwen2.5:7b',
  openai: 'gpt-4o-mini',
  claude: 'claude-haiku-5-5',
};

function settingsFile() {
  // UI tests must never touch the real settings.
  const dir = process.env.FVE_SMOKE ? path.join(process.env.FVE_SMOKE, 'settings-test') : app.getPath('userData');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, 'settings.json');
}

function read() {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
  } catch {
    return {};
  }
}

function write(data) {
  fs.writeFileSync(settingsFile(), JSON.stringify(data, null, 2), 'utf8');
}

// What the renderer may see.
function getPublic() {
  const ai = read().ai || {};
  const keys = {};
  for (const p of PROVIDERS) if (ai.keys && ai.keys[p]) keys[p] = ai.keys[p].hint;
  return {
    provider: PROVIDERS.includes(ai.provider) ? ai.provider : 'gemini',
    models: { ...DEFAULT_MODELS, ...(ai.models || {}) },
    baseUrls: ai.baseUrls || {},
    keys, // provider -> "…abcd" for providers that have a saved key
    defaultModels: DEFAULT_MODELS,
    encryption: safeStorage.isEncryptionAvailable(),
    serviceKeys: Object.fromEntries(SERVICES.filter((n) => read().services?.[n]).map((n) => [n, read().services[n].hint])),
  };
}

// ---- Keys of other services (stock media). Same encryption, same rules as the AI keys. ----
const SERVICES = ['pixabay', 'elevenlabs'];

function getServiceKey(name) {
  const entry = read().services?.[name];
  if (!SERVICES.includes(name) || !entry || !safeStorage.isEncryptionAvailable()) return '';
  try {
    return safeStorage.decryptString(Buffer.from(entry.enc, 'base64'));
  } catch {
    return '';
  }
}

function saveServiceKey(name, key) {
  if (!SERVICES.includes(name)) throw new Error('Unknown service');
  const k = String(key || '').trim();
  if (!k) throw new Error('Paste a key first.');
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure storage is not available on this PC, so the key was not saved.');
  const data = read();
  data.services = { ...(data.services || {}), [name]: { enc: safeStorage.encryptString(k).toString('base64'), hint: `…${k.slice(-4)}` } };
  write(data);
  return getPublic();
}

function clearServiceKey(name) {
  const data = read();
  if (data.services) delete data.services[name];
  write(data);
  return getPublic();
}

// Active configuration for the main process, including the decrypted key.
function getActive(providerOverride) {
  const ai = read().ai || {};
  const provider = providerOverride || (PROVIDERS.includes(ai.provider) ? ai.provider : 'gemini');
  let apiKey = '';
  const entry = ai.keys && ai.keys[provider];
  if (entry && safeStorage.isEncryptionAvailable()) {
    try {
      apiKey = safeStorage.decryptString(Buffer.from(entry.enc, 'base64'));
    } catch {
      apiKey = ''; // saved under another Windows account or corrupted: treat as not set
    }
  }
  return {
    provider,
    model: (ai.models && ai.models[provider]) || DEFAULT_MODELS[provider],
    baseUrl: (ai.baseUrls && ai.baseUrls[provider]) || '',
    apiKey,
  };
}

// patch: { provider, model, baseUrl, apiKey } (apiKey optional: omitted keeps the saved key).
function save(patch) {
  const data = read();
  const ai = data.ai || {};
  const provider = PROVIDERS.includes(patch.provider) ? patch.provider : ai.provider || 'gemini';
  ai.provider = provider;
  ai.models = { ...(ai.models || {}), [provider]: (patch.model || '').trim() || DEFAULT_MODELS[provider] };
  ai.baseUrls = { ...(ai.baseUrls || {}), [provider]: (patch.baseUrl || '').trim().replace(/\/+$/, '') };
  if (typeof patch.apiKey === 'string' && patch.apiKey.trim()) {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('Secure storage is not available on this PC, so the key was not saved.');
    }
    const key = patch.apiKey.trim();
    ai.keys = {
      ...(ai.keys || {}),
      [provider]: { enc: safeStorage.encryptString(key).toString('base64'), hint: `…${key.slice(-4)}` },
    };
  }
  data.ai = ai;
  write(data);
  return getPublic();
}

function clearKey(provider) {
  const data = read();
  if (data.ai && data.ai.keys) delete data.ai.keys[provider];
  write(data);
  return getPublic();
}

// Proxy (light preview copies of every video, for weak PCs): on or off, off by default.
const getProxy = () => read().proxy === true;
function setProxy(on) {
  const data = read();
  data.proxy = on === true;
  write(data);
  return data.proxy;
}

module.exports = { getProxy, setProxy, getPublic, getActive, save, clearKey, getServiceKey, saveServiceKey, clearServiceKey, PROVIDERS, DEFAULT_MODELS };
