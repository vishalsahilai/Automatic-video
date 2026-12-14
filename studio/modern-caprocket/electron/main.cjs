const { app, BrowserWindow, ipcMain, dialog, shell, net } = require('electron');

app.setName('CapRocket');
global.__atlasCameraEdition=1;
if(!app.commandLine.hasSwitch('user-data-dir'))app.setPath('userData',require('path').join(app.getPath('appData'),'CapRocket-MoneyAtlas'));
// Videos are decoded on the CPU, not the graphics chip. On some PCs (seen with an Intel HD 530 and its 2022
// driver) the graphics process crashed again and again while playing, and the player went black for a moment
// each time. The player only plays H.264 / VP9 / AV1 up to 1080p (heavier files get a light preview copy), which
// any CPU decodes easily. FVE_GPU_VIDEO=1 turns hardware decoding back on.
if (process.env.FVE_GPU_VIDEO !== '1') app.commandLine.appendSwitch('disable-accelerated-video-decode');
// The screen recording UI test uses Chromium's fake camera and microphone, never the real ones.
if (process.env.FVE_SMOKE && process.env.FVE_SMOKE_MODE === 'screenrec') {
  app.commandLine.appendSwitch('use-fake-device-for-media-stream');
  app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
}
const path = require('path');
const fs = require('fs');
const os = require('os');
const { FxJobs } = require('./fxjobs.cjs');
const { probe, runExport, exportAudio, toM4a, renderTimelineAudio, detectSilences, makeVisuals, needsProxy, makeProxy, makeLightProxy } = require('./ffmpeg.cjs');
const whisper = require('./whisper.cjs');

// Whisper lived under the old app name; move it instead of downloading ~150 MB again.
const whisperDir = () => {
  const dir = path.join(app.getPath('userData'), 'whisper');
  const old = path.join(app.getPath('appData'), 'free-video-editor', 'whisper');
  if (!fs.existsSync(dir) && fs.existsSync(old)) {
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    fs.renameSync(old, dir);
  }
  return dir;
};

const VIDEO_EXT = ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'wmv', 'flv', '3gp', 'mts', 'm2ts', 'ts', 'mpg', 'mpeg', 'ogv'];
const AUDIO_EXT = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'flac', 'wma', 'aiff', 'aif', 'amr', 'ac3', 'mka'];
const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'];

let win;
let currentExport = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 860,
    minWidth: 1000,
    minHeight: 640,
    backgroundColor: '#0b0d12',
    title: 'CapRocket — Money Atlas Effects',
    // The .ico carries 16-256 px versions, so the title bar and taskbar stay sharp on Windows.
    icon: path.join(__dirname, '..', 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      // Dev server pages are http://localhost and must still read local media files.
      webSecurity: !process.env.VITE_DEV_SERVER_URL,
      // UI tests keep their local storage (the unsaved-project copy) in memory, away from the real one.
      ...(process.env.FVE_SMOKE ? { partition: 'fve-smoke' } : {}),
    },
  });
  if (process.env.VITE_DEV_SERVER_URL) win.loadURL(process.env.VITE_DEV_SERVER_URL);
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  if (!process.env.FVE_SMOKE) win.maximize();
  win.on('close', (e) => {
    if (allowClose) return;
    e.preventDefault();
    win.webContents.send('app:closeRequest');
    clearTimeout(closeTimer);
    closeTimer = setTimeout(closeNow, 5000);
  });
  // The interface files may be missing for a moment (being rebuilt by "npm run build" / "npm start" in another
  // window) or the page may crash: load it again instead of leaving a black window.
  let reloads = 0;
  const reloadSoon = () => {
    if (reloads++ < 10) setTimeout(() => { if (win && !win.isDestroyed()) win.webContents.reload(); }, 1500);
  };
  win.webContents.on('did-fail-load', (_e, code, desc, _url, isMainFrame) => {
    if (!isMainFrame || code === -3) return;
    logCrash('page failed to load', { code, desc });
    reloadSoon();
  });
  win.webContents.on('render-process-gone', (_e, d) => {
    if (d.reason === 'clean-exit') return;
    logCrash('interface crashed', { reason: d.reason, exitCode: d.exitCode });
    recovered = true; // the interface reloads and restores the project it autosaved
    reloadSoon();
  });
  win.webContents.on('unresponsive', () => logCrash('interface not responding', {}));
  win.webContents.on('console-message', (_e, level, message, line, sourceId) => {
    if (level >= 3) logCrash('interface error', { message: String(message).slice(0, 500), at: `${path.basename(sourceId || '')}:${line}` });
  });
  win.webContents.on('did-finish-load', () => {
    // An empty page (index.html written but the scripts not yet): check that the interface started.
    setTimeout(() => {
      if (!win || win.isDestroyed()) return;
      win.webContents.executeJavaScript("!!(document.getElementById('root') && document.getElementById('root').children.length)")
        .then((ok) => { if (ok) reloads = 0; else reloadSoon(); }).catch(() => {});
    }, 4000);
  });
  if (process.env.FVE_SMOKE) {
    win.webContents.once('did-finish-load', () => require('./smoke.cjs')(win, app, process.env.FVE_SMOKE));
  }
}

// ---- Crash log: <userData>/logs/crash.log, so a black or frozen window can be explained afterwards. ----
// Only what went wrong and the app's memory use: no project content, no keys.
let recovered = false;
const crashDir = () => (process.env.FVE_SMOKE ? path.join(process.env.FVE_SMOKE, 'logs') : path.join(app.getPath('userData'), 'logs'));
let lastLog = { key: '', at: 0 };
function logCrash(what, details) {
  try {
    const key = `${what}|${JSON.stringify(details)}`;
    if (key === lastLog.key && Date.now() - lastLog.at < 5000) return; // the same error repeating every frame
    lastLog = { key, at: Date.now() };
    const dir = crashDir();
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'crash.log');
    const mem = app.getAppMetrics().map((m) => `${m.type}:${Math.round((m.memory?.workingSetSize || 0) / 1024)}MB`).join(' ');
    const line = `${new Date().toISOString()} v${app.getVersion()} ${what} ${JSON.stringify(details)} | memory ${mem}\n`;
    if (fs.existsSync(file) && fs.statSync(file).size > 300000) fs.writeFileSync(file, fs.readFileSync(file, 'utf8').slice(-150000));
    fs.appendFileSync(file, line);
  } catch {
    // logging must never break the app
  }
}
// Graphics chip and driver, written with graphics process crashes.
let gpuName = '';
app.whenReady().then(() => app.getGPUInfo('basic')).then((info) => {
  const g = (info.gpuDevice || []).find((x) => x.active) || (info.gpuDevice || [])[0];
  if (g) gpuName = `${Number(g.vendorId).toString(16)}:${Number(g.deviceId).toString(16)} driver ${g.driverVersion || '?'}`;
}).catch(() => {});
app.on('child-process-gone', (_e, d) => {
  if (d.reason === 'clean-exit') return;
  logCrash(`${d.type} process gone`, { reason: d.reason, exitCode: d.exitCode, name: d.name || '', ...(d.type === 'GPU' ? { gpu: gpuName } : {}) });
});
ipcMain.handle('app:recovered', () => {
  const r = recovered;
  recovered = false;
  return r;
});
ipcMain.handle('app:openCrashLog', () => {
  const file = path.join(crashDir(), 'crash.log');
  if (fs.existsSync(file)) shell.showItemInFolder(file);
  return fs.existsSync(file);
});

async function probeAll(files) {
  const items = [];
  for (const file of files) {
    try {
      const info = await probe(file);
      items.push({ path: file, name: path.basename(file), ...info });
    } catch (e) {
      items.push({ path: file, name: path.basename(file), error: e.message });
    }
  }
  queueVisuals(items.filter((i) => !i.error));
  return items;
}

// Thumbnails and waveforms are generated one file at a time in the background; the UI gets each
// result through 'media:visuals' so importing never waits for them.
const visualsQueue = [];
const visualsQueued = new Set();
let visualsBusy = false;

function queueVisuals(items) {
  for (const it of items) {
    if (visualsQueued.has(it.path)) continue;
    visualsQueued.add(it.path);
    visualsQueue.push(it);
  }
  pumpVisuals();
}

// Thumbnails, waveforms and preview proxies. Not "cache": on Windows that is the same folder as Chromium's own
// "Cache", which Chromium cleans, deleting our files. Proxies left there by older versions are moved over once.
let mediaCacheReady = false;
function mediaCacheDir() {
  // UI tests use their own folder (they make and delete proxies).
  const dir = process.env.FVE_SMOKE ? path.join(process.env.FVE_SMOKE, 'media-cache-test') : path.join(app.getPath('userData'), 'media-cache');
  if (!mediaCacheReady) {
    mediaCacheReady = true;
    fs.mkdirSync(dir, { recursive: true });
    const old = path.join(app.getPath('userData'), 'cache');
    try {
      for (const f of fs.readdirSync(old)) {
        if (!/-proxy\.mp4$/.test(f)) continue; // thumbnails and waveforms are quick to make again
        try { fs.renameSync(path.join(old, f), path.join(dir, f)); } catch { /* in use or already there */ }
      }
    } catch { /* no old folder */ }
  }
  return dir;
}

async function pumpVisuals() {
  if (visualsBusy) return;
  visualsBusy = true;
  while (visualsQueue.length) {
    const it = visualsQueue.shift();
    const send = (v) => { if (win && !win.isDestroyed()) win.webContents.send('media:visuals', { path: it.path, ...v }); };
    const cache = mediaCacheDir();
    await makeVisuals(it, cache, send).catch(() => {});
    // Preview proxy for video the player cannot decode well (projects saved earlier lack the codec details).
    try {
      const info = it.pixFmt === undefined || it.hdr === undefined ? { ...it, ...(await probe(it.path)) } : it;
      if (needsProxy(info)) {
        if (!it.proxy || !fs.existsSync(it.proxy)) send({ optimizing: true });
        send({ proxy: await makeProxy(info, cache), optimizing: false });
      }
      // Proxy setting on: a light copy of every video for the player (the export keeps the original).
      if (info.type === 'video' && settings.getProxy()) {
        if (!it.lightProxy || !fs.existsSync(it.lightProxy)) send({ optimizing: true });
        try {
          send({ lightProxy: await makeLightProxy(info, cache), optimizing: false });
        } catch {
          send({ lightProxy: false, optimizing: false }); // not retried until the file is imported again
        }
      }
    } catch {
      send({ optimizing: false });
    }
    visualsQueued.delete(it.path);
  }
  visualsBusy = false;
}

// Proxy setting: on / off, the space the light copies take, and deleting them (only while the setting is off).
const lightProxies = () => {
  try {
    return fs.readdirSync(mediaCacheDir()).filter((f) => /-lproxy\.mp4$/.test(f)).map((f) => path.join(mediaCacheDir(), f));
  } catch {
    return [];
  }
};
const proxyStatus = () => ({ on: settings.getProxy(), files: lightProxies().length, bytes: lightProxies().reduce((n, f) => n + fs.statSync(f).size, 0) });
ipcMain.handle('proxy:status', () => proxyStatus());
ipcMain.handle('proxy:set', (_e, on) => {
  settings.setProxy(on === true);
  return proxyStatus();
});
ipcMain.handle('proxy:clear', () => {
  if (settings.getProxy()) return { ...proxyStatus(), deleted: [] };
  const deleted = [];
  for (const f of lightProxies()) {
    try {
      fs.rmSync(f);
      deleted.push(f);
    } catch { /* still open in the player */ }
  }
  return { ...proxyStatus(), deleted };
});

// Adjust > Auto: a few small frames of the clip (the analysis itself runs in the renderer, src/fx/autocolor.js).
ipcMain.handle('color:sample', async (_e, item, from, to) => {
  try {
    if (!item || !fs.existsSync(item.path)) return { error: 'The video file was not found.' };
    const frames = await require('./ffmpeg.cjs').sampleFrames(item, from, to);
    return frames.length ? { frames } : { error: 'Could not read pictures from this clip.' };
  } catch (e) {
    return { error: e.message };
  }
});

ipcMain.handle('media:ensureVisuals', (_e, items) => queueVisuals(items.filter((i) => i && fs.existsSync(i.path))));

ipcMain.handle('media:import', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: 'Import media',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Media', extensions: [...VIDEO_EXT, ...AUDIO_EXT, ...IMAGE_EXT] },
      { name: 'Video', extensions: VIDEO_EXT },
      { name: 'Audio', extensions: AUDIO_EXT },
      { name: 'Images', extensions: IMAGE_EXT },
    ],
  });
  return res.canceled ? [] : probeAll(res.filePaths);
});

// Files dropped from Explorer.
ipcMain.handle('media:probe', (_e, files) => {
  const ok = [...VIDEO_EXT, ...AUDIO_EXT, ...IMAGE_EXT];
  return probeAll(files.filter((f) => ok.includes(path.extname(f).slice(1).toLowerCase())));
});

// Voice-over recorded in the UI (MediaRecorder webm) -> m4a in the user data folder.
ipcMain.handle('media:saveRecording', async (_e, bytes) => {
  const dir = path.join(app.getPath('userData'), 'recordings');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const webm = path.join(dir, `voiceover-${stamp}.webm`);
  fs.writeFileSync(webm, Buffer.from(bytes));
  const m4a = await toM4a(webm, webm.replace(/\.webm$/, '.m4a'));
  fs.rmSync(webm, { force: true });
  return (await probeAll([m4a]))[0];
});

// ---- Your fonts: .ttf / .otf / .woff / .woff2 kept in <userData>/fonts for every project. ----
const userFonts = require('./fonts.cjs');
const fontDir = () => (process.env.FVE_SMOKE ? path.join(process.env.FVE_SMOKE, 'fonts-test') : path.join(app.getPath('userData'), 'fonts'));
const fontList = () => userFonts.list(fontDir()).map(({ id, name }) => ({ id, name }));
ipcMain.handle('fonts:list', () => fontList());
ipcMain.handle('fonts:import', async (_e, files) => {
  try {
    let paths = Array.isArray(files) ? files.filter((f) => typeof f === 'string') : null;
    if (!paths) {
      const res = await dialog.showOpenDialog(win, {
        title: 'Add fonts', properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Fonts', extensions: userFonts.EXT.map((x) => x.slice(1)) }],
      });
      if (res.canceled) return { added: [], skipped: [], list: fontList() };
      paths = res.filePaths;
    }
    return { ...userFonts.add(fontDir(), paths), list: fontList() };
  } catch (e) {
    return { error: e.message };
  }
});
ipcMain.handle('fonts:data', (_e, id) => {
  const file = userFonts.fileOf(fontDir(), id);
  return file ? fs.readFileSync(file) : null;
});
ipcMain.handle('fonts:remove', (_e, id) => {
  try {
    userFonts.remove(fontDir(), id);
  } catch (e) {
    return { error: e.message };
  }
  return { list: fontList() };
});

// ---- Favorites (sounds, videos, photos), kept across projects. UI tests use their own file. ----
const favorites = require('./favorites.cjs');
const favDir = () => (process.env.FVE_SMOKE ? path.join(process.env.FVE_SMOKE, 'favorites-test') : app.getPath('userData'));
ipcMain.handle('favorites:list', () => favorites.list(favDir()));
ipcMain.handle('favorites:toggle', (_e, entry) => {
  try {
    return favorites.toggle(favDir(), entry);
  } catch (e) {
    return { error: e.message };
  }
});

// ---- Audio library (built-in effects + Openverse). Files live in <userData>/library. ----
const library = require('./library.cjs');
const libraryDir = () => path.join(app.getPath('userData'), 'library');
const libraryPath = (item) => (String(item?.id || '').startsWith('builtin-')
  ? library.builtinFile(libraryDir(), item.id)
  : library.download(net.fetch, libraryDir(), item));

ipcMain.handle('library:builtin', () => library.builtinList());
ipcMain.handle('library:search', async (_e, opts) => {
  try {
    return await library.search(net.fetch, opts || {});
  } catch (e) {
    return { error: /fetch|ENOTFOUND|ERR_INTERNET|network/i.test(e.message) ? 'No internet connection. Offline sound effects still work.' : e.message };
  }
});
ipcMain.handle('library:file', async (_e, item) => {
  try {
    return { path: await libraryPath(item) };
  } catch (e) {
    return { error: e.message };
  }
});
// Adds a library sound as a media item; online sounds keep their license and credit line.
ipcMain.handle('library:add', async (_e, item) => {
  try {
    const file = await libraryPath(item);
    const [m] = await probeAll([file]);
    if (m.error) return { error: m.error };
    const online = !String(item.id).startsWith('builtin-');
    const credit = online ? {
      title: item.title, creator: item.creator, license: item.license, licenseName: item.licenseName,
      licenseUrl: item.licenseUrl, landing: item.landing, providerName: item.providerName, line: library.creditLine(item),
    } : null;
    return { ...m, name: `${item.title}.mp3`, credit };
  } catch (e) {
    return { error: e.message };
  }
});

// Project files the user picked in a Save or Open dialog: only these are written without asking (auto save).
const projectFiles = new Set();
const cameraBackups=new Map();
function backupCameraProject(file){if(!fs.existsSync(file))return;const raw=fs.readFileSync(file,'utf8');let p;try{p=JSON.parse(raw)}catch{return;}if(p.cameraEffectsVersion===1||!p.videoClips?.some(c=>c.zoom||c.moneyAtlasMotion))return;const hash=require('crypto').createHash('sha256').update(raw).digest('hex');if(cameraBackups.get(file)===hash)return;fs.copyFileSync(file,file+'.before-camera-effects-'+Date.now()+'.bak',fs.constants.COPYFILE_EXCL);cameraBackups.set(file,hash);}
// Written through a temporary file, so a crash while saving never leaves half a project.
const writeProject = (file, json) => {
  backupCameraProject(file);
  fs.writeFileSync(`${file}.part`, json, 'utf8');
  fs.renameSync(`${file}.part`, file);
};
// Saves to the project's file, or asks where the first time (and for "Save as").
ipcMain.handle('project:save', async (_e, json, file, opts = {}) => {
  try {
    if (file && projectFiles.has(file) && !opts.saveAs) {
      writeProject(file, json);
      return file;
    }
    const name = String(opts.name || 'project').replace(/[\\/:*?"<>|]+/g, '').trim() || 'project';
    const res = await dialog.showSaveDialog(win, {
      title: opts.saveAs ? 'Save project as' : 'Save project',
      defaultPath: file || `${name}.caprocket.json`,
      filters: [{ name: 'Project', extensions: ['json'] }],
    });
    if (res.canceled) return null;
    writeProject(res.filePath, json);
    projectFiles.add(res.filePath);
    return res.filePath;
  } catch (e) {
    return { error: `Could not save the project: ${e.message}` };
  }
});
// Auto save: rewrites an already chosen project file.
ipcMain.handle('project:autosave', (_e, file, json) => {
  if (!projectFiles.has(file)) return false;
  try {
    writeProject(file, json);
    return true;
  } catch {
    return false;
  }
});

ipcMain.handle('project:open', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: 'Open project',
    properties: ['openFile'],
    filters: [{ name: 'Project', extensions: ['json'] }],
  });
  if (res.canceled) return null;
  const pf = require('./projectfile.cjs');
  const file = res.filePaths[0];
  backupCameraProject(file);
  projectFiles.add(file);
  return { file, json: await pf.refreshSizes(pf.checkGenerated(fs.readFileSync(file, 'utf8'), mediaCacheDir()), probe) };
});

// Closing the window: the interface saves the project, or asks (in its own dialog) about a project that never had
// a file. If it does not answer (frozen), the window closes anyway after a few seconds; the next start offers the
// autosaved copy.
let allowClose = !!process.env.FVE_SMOKE && process.env.FVE_SMOKE_MODE !== 'autosave';
let closeTimer = null;
const closeNow = () => {
  clearTimeout(closeTimer);
  allowClose = true;
  if (win && !win.isDestroyed()) win.close();
};
ipcMain.handle('app:closeNow', () => closeNow());
ipcMain.handle('app:closeCancel', () => clearTimeout(closeTimer));

// Export happens in two steps: the UI renders the text layer to PNG frames (export:frame / export:blanks),
// then FFmpeg composes everything (export:run). Frame folders are only accepted if created by export:begin.
const frameDirs = new Set();

ipcMain.handle('export:begin', async () => {
  let file = process.env.FVE_SMOKE ? path.join(process.env.FVE_SMOKE, 'ui-export.mp4') : null;
  if (!file) {
    const res = await dialog.showSaveDialog(win, {
      title: 'Export video',
      defaultPath: 'export.mp4',
      filters: [{ name: 'MP4 video', extensions: ['mp4'] }],
    });
    if (res.canceled) return { canceled: true };
    file = res.filePath;
  }
  const frameDir = fs.mkdtempSync(path.join(os.tmpdir(), 'caprocket-text-'));
  frameDirs.add(frameDir);
  return { file, frameDir };
});

// Text layer: raw frames from the interface, packed by FFmpeg into <frameDir>/text.mov as they come (textstream.cjs).
const { TextStream } = require('./textstream.cjs');
const textStreams = new Map(); // frameDir -> TextStream
const textStream = (dir) => {
  const s = textStreams.get(dir);
  if (!s) throw new Error('Unknown text layer');
  return s;
};
ipcMain.handle('export:textBegin', (_e, dir, width, height, fps) => {
  if (!frameDirs.has(dir)) throw new Error('Unknown frame folder');
  textStreams.get(dir)?.kill();
  textStreams.set(dir, new TextStream(require('./ffmpeg.cjs').ffmpegPath, dir, width, height, fps));
});
ipcMain.handle('export:textFrame', (_e, dir, frame) => textStream(dir).add(frame));
ipcMain.handle('export:textEnd', async (_e, dir) => {
  const s = textStream(dir);
  await s.finish();
  return s.count;
});

const dropFrames = (dir) => {
  if (!frameDirs.has(dir)) return;
  frameDirs.delete(dir);
  textStreams.get(dir)?.kill();
  textStreams.delete(dir);
  fs.rmSync(dir, { recursive: true, force: true });
};

ipcMain.handle('export:abort', (_e, dir) => dropFrames(dir));

// Animated effects pass (see electron/fxjobs.cjs): frames go to the interface's WebGL shaders and back.
const fxJobs = new FxJobs();
global.__atlasResolveFxProject=p=>fxJobs.resolve(p);
global.__atlasClearFx=()=>fxJobs.clear();
const fxCall = (fn) => async (...args) => {
  try {
    return { ok: true, value: await fn(...args) };
  } catch (e) {
    return { ok: false, error: e.message };
  }
};
ipcMain.handle('fx:begin', fxCall((_e, project, spec) => fxJobs.begin(project, spec)));
ipcMain.handle('fx:read', fxCall((_e, id) => fxJobs.read(id)));
ipcMain.handle('fx:write', fxCall((_e, id, bytes) => fxJobs.write(id, bytes)));
ipcMain.handle('fx:end', fxCall((_e, id) => fxJobs.end(id)));
ipcMain.handle('fx:clear', () => fxJobs.clear());
app.on('will-quit', () => fxJobs.clear());

ipcMain.handle('export:run', async (_e, projectIn, target, textFrames, stickerPngs = {}) => {
  try {
    const project = fxJobs.resolve(projectIn);
    const assets = Object.fromEntries(
      Object.entries(stickerPngs).map(([id, dataUrl]) => [id, Buffer.from(dataUrl.split(',')[1], 'base64')])
    );
    const textFile = path.join(target.frameDir, 'text.mov');
    const withText = textFrames > 0 && frameDirs.has(target.frameDir) && fs.existsSync(textFile)
      ? { ...project, textOverlay: { file: textFile, count: textFrames } }
      : project;
    currentExport = runExport(withText, target.file, (p) => win.webContents.send('export:progress', p), assets);
    await currentExport.promise;
    return { ok: true, file: target.file };
  } catch (e) {
    if (currentExport?.canceled) return { canceled: true };
    return { ok: false, error: e.message };
  } finally {
    currentExport = null;
    dropFrames(target.frameDir);
    fxJobs.clear();
  }
});

// Audio only: asks where to save, then mixes the timeline's sound into MP3, WAV or M4A.
const AUDIO_FORMATS = { mp3: 'MP3 audio', wav: 'WAV audio', m4a: 'M4A audio' };
ipcMain.handle('export:audio', async (_e, project, format, name) => {
  if (!AUDIO_FORMATS[format]) return { ok: false, error: 'Unknown audio format' };
  const base = String(name || 'audio').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80) || 'audio';
  let file = process.env.FVE_SMOKE ? path.join(process.env.FVE_SMOKE, `ui-audio.${format}`) : null;
  if (!file) {
    const res = await dialog.showSaveDialog(win, {
      title: 'Export audio',
      defaultPath: `${base}.${format}`,
      filters: [{ name: AUDIO_FORMATS[format], extensions: [format] }],
    });
    if (res.canceled) return { canceled: true };
    file = res.filePath;
  }
  try {
    await exportAudio(project, file, format);
    return { ok: true, file };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('export:cancel', () => {
  if (!currentExport) return;
  currentExport.canceled = true;
  currentExport.cancel();
});
// ---- Settings and AI. API keys stay in this process; the renderer only ever sees a hint like "…abcd". ----
const settings = require('./settings.cjs');
const ai = require('./ai.cjs');

// Opens a help page in the browser. Only a short allowlist of known sites is accepted.
const HELP_HOSTS = new Set(['www.slaycamera.com', 'www.instagram.com', 'elevenlabs.io', 'try.elevenlabs.io', 'pixabay.com', 'aistudio.google.com', 'console.developers.google.com', 'console.cloud.google.com', 'ollama.com', 'console.anthropic.com', 'platform.openai.com', 'console.groq.com', 'caprocket.site', 'ko-fi.com', 'github.com']);
ipcMain.handle('app:openHelp', (_e, url) => {
  try {
    const u = new URL(url);
    if (u.protocol === 'https:' && HELP_HOSTS.has(u.hostname)) return shell.openExternal(u.toString());
  } catch {
    // fall through
  }
  return false;
});

ipcMain.handle('settings:get', () => settings.getPublic());
ipcMain.handle('settings:save', (_e, patch) => {
  try {
    return { ok: true, settings: settings.save(patch) };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});
ipcMain.handle('settings:clearKey', (_e, provider) => settings.clearKey(provider));
ipcMain.handle('settings:saveServiceKey', (_e, name, key) => {
  try {
    return { ok: true, settings: settings.saveServiceKey(name, key) };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});
ipcMain.handle('settings:clearServiceKey', (_e, name) => settings.clearServiceKey(name));

// ---- About and updates: the version, and whether caprocket.site has a newer one (see updates.cjs). ----
const updates = require('./updates.cjs');
ipcMain.handle('app:version', () => app.getVersion());
// auto: the check at startup. UI tests never reach the real site.
ipcMain.handle('updates:check', (_e, auto) => (auto && process.env.FVE_SMOKE && !process.env.FVE_UPDATE_URL
  ? { current: app.getVersion(), skipped: true } : updates.check()));

// ---- Anonymous usage statistics: opt-in, see telemetry.cjs. ----
const telemetry = require('./telemetry.cjs');
ipcMain.handle('telemetry:status', () => telemetry.getStatus());
ipcMain.handle('telemetry:setConsent', (_e, on) => telemetry.setConsent(on === true));

// ---- Text to speech: Piper (free, on this PC) and ElevenLabs (the user's key). ----
const tts = require('./tts.cjs');
const ttsDir = () => path.join(app.getPath('userData'), 'tts');
const ttsOut = () => path.join(app.getPath('userData'), 'voiceovers');
ipcMain.handle('tts:status', () => ({ ...tts.piperStatus(ttsDir()), elevenKey: !!settings.getServiceKey('elevenlabs') }));
ipcMain.handle('tts:elevenVoices', async () => {
  try {
    return { voices: await tts.elevenVoices(net.fetch, settings.getServiceKey('elevenlabs')) };
  } catch (e) {
    return { error: e.message };
  }
});
ipcMain.handle('tts:elevenUsage', async () => {
  try {
    return { usage: await tts.elevenUsage(net.fetch, settings.getServiceKey('elevenlabs')) };
  } catch (e) {
    return { error: e.message };
  }
});
ipcMain.handle('tts:testKey', async (_e, key) => {
  try {
    const k = String(key || '').trim() || settings.getServiceKey('elevenlabs');
    const v = await tts.elevenVoices(net.fetch, k);
    // A key without the "User" read permission cannot see its credits; the voices still work.
    const u = await tts.elevenUsage(net.fetch, k).catch(() => null);
    const credits = u ? ` ${u.left.toLocaleString('en-US')} of ${u.limit.toLocaleString('en-US')} credits left this month.` : '';
    return { ok: true, text: `ElevenLabs works (${v.length} voices).${credits}` };
  } catch (e) {
    return { ok: false, text: e.message };
  }
});
// Speaks the text and returns a media item (the file stays in <userData>/voiceovers).
ipcMain.handle('tts:speak', async (_e, req) => {
  try {
    const send = (stage, fraction) => { if (win && !win.isDestroyed()) win.webContents.send('tts:progress', { stage, fraction }); };
    let file;
    if (req.engine === 'eleven') {
      send('voice', 0);
      file = await tts.elevenSpeak(net.fetch, settings.getServiceKey('elevenlabs'), ttsOut(), req);
    } else {
      await tts.piperPrepare(net.fetch, ttsDir(), req.voiceId, send);
      send('voice', 1);
      file = await tts.piperSpeak(ttsDir(), ttsOut(), req);
    }
    const [m] = await probeAll([file]);
    if (m.error) return { error: m.error };
    const words = String(req.text).trim().split(/\s+/).slice(0, 5).join(' ').replace(/[\\/:*?"<>|]+/g, '');
    const credit = req.engine === 'eleven'
      ? { license: 'elevenlabs', providerName: 'ElevenLabs', creator: req.voiceName || 'ElevenLabs voice', line: 'Voice generated with ElevenLabs (elevenlabs.io)' }
      : { license: 'piper', providerName: 'Piper', creator: req.voiceName || req.voiceId, line: `Voice: Piper ${req.voiceId}` };
    return { ...m, name: `Voice - ${words || 'text'}${path.extname(file)}`, credit };
  } catch (e) {
    return { error: e.message };
  }
});

// ---- AI video and photo generation (ElevenLabs, the user's key; the API needs a Pro plan). Files stay in
// <userData>/generated with a small .json describing each one. ----
const gen = require('./gen.cjs');
const genDir = () => (process.env.FVE_SMOKE ? path.join(process.env.FVE_SMOKE, 'generated-test') : path.join(app.getPath('userData'), 'generated'));
const genJobs = new Map(); // job id -> AbortController
ipcMain.handle('gen:status', async () => {
  const key = settings.getServiceKey('elevenlabs');
  if (!key) return { hasKey: false };
  // A key without the "User" read permission cannot see its plan: generation is then simply tried.
  const u = await tts.elevenUsage(net.fetch, key).catch(() => null);
  return { hasKey: true, tier: u?.tier || '', pro: gen.isPro(u?.tier), left: u?.left ?? null, limit: u?.limit ?? null, proUrl: gen.PRO_URL };
});
ipcMain.handle('gen:models', () => gen.catalog());
ipcMain.handle('gen:list', () => gen.list(genDir()));
// Speech for a talking avatar must be MP3 or WAV: other audio (a recorded voice-over is M4A) is converted once.
const speechFile = async (file) => {
  if (gen.AUDIO_TYPES[path.extname(file).toLowerCase()]) return file;
  const out = path.join(genDir(), 'speech', `${path.basename(file, path.extname(file))}.mp3`);
  if (fs.existsSync(out)) return out;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  await new Promise((resolve, reject) => require('child_process').execFile(require('./ffmpeg.cjs').ffmpegPath,
    ['-y', '-hide_banner', '-loglevel', 'error', '-i', file, '-vn', '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '128k', out],
    { windowsHide: true }, (e) => (e ? reject(new Error('Could not read this audio.')) : resolve())));
  return out;
};
ipcMain.handle('gen:run', async (_e, jobId, kind, opts = {}) => {
  const ctl = new AbortController();
  genJobs.set(jobId, ctl);
  try {
    const onStatus = (stage) => { if (win && !win.isDestroyed()) win.webContents.send('gen:progress', { jobId, stage }); };
    const key = settings.getServiceKey('elevenlabs');
    let o = opts;
    if (kind === 'avatar') {
      // Typed text is spoken first with the chosen ElevenLabs voice.
      if (o.text) {
        onStatus('voicing');
        o = { ...o, audio: await tts.elevenSpeak(net.fetch, key, ttsOut(), { voiceId: o.voiceId, text: o.text }) };
      } else if (o.audio) o = { ...o, audio: await speechFile(o.audio) };
    }
    return await gen.run(net.fetch, key, genDir(), kind, o, { onStatus, signal: ctl.signal });
  } catch (e) {
    return { error: e.message, code: e.code || '' };
  } finally {
    genJobs.delete(jobId);
  }
});
ipcMain.handle('gen:stop', (_e, jobId) => genJobs.get(jobId)?.abort());
// My avatars: photos of people reused in every project (<userData>/avatars).
const avatarDir = () => (process.env.FVE_SMOKE ? path.join(process.env.FVE_SMOKE, 'avatars-test') : path.join(app.getPath('userData'), 'avatars'));
ipcMain.handle('avatars:list', () => gen.avatarList(avatarDir()));
ipcMain.handle('avatars:add', async (_e, file) => {
  try {
    let files = file ? [file] : [];
    if (!file) {
      const res = await dialog.showOpenDialog(win, { title: 'Add avatar photos', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Photos', extensions: ['jpg', 'jpeg', 'png', 'webp'] }] });
      if (res.canceled) return { list: gen.avatarList(avatarDir()) };
      files = res.filePaths;
    }
    const added = files.map((f) => gen.avatarAdd(avatarDir(), f));
    return { list: gen.avatarList(avatarDir()), added };
  } catch (e) {
    return { error: e.message, list: gen.avatarList(avatarDir()) };
  }
});
ipcMain.handle('avatars:remove', (_e, file) => {
  try {
    gen.avatarRemove(avatarDir(), file);
  } catch {
    // not an avatar: nothing to remove
  }
  return gen.avatarList(avatarDir());
});

// ---- Templates (caprocket.site): the store, and the package an admin uploads. ----
const templates = require('./templates.cjs');
const tplCache = () => (process.env.FVE_SMOKE ? path.join(process.env.FVE_SMOKE, 'templates-test') : path.join(app.getPath('userData'), 'templates'));
const tplCall = (fn) => async (...args) => {
  try {
    return await fn(...args);
  } catch (e) {
    return { error: e.message };
  }
};
ipcMain.handle('templates:list', tplCall((_e, params) => templates.list(net.fetch, params)));
ipcMain.handle('templates:thumb', (_e, t) => templates.thumb(net.fetch, tplCache(), t));
ipcMain.handle('templates:preview', tplCall(async (_e, t) => ({ path: await templates.preview(net.fetch, tplCache(), t) })));
// Downloads a template and returns it as a project, like project:open (it has no file until saved).
ipcMain.handle('templates:use', tplCall(async (_e, id) => {
  const send = (fraction) => { if (win && !win.isDestroyed()) win.webContents.send('templates:progress', { id, fraction }); };
  const { json } = await templates.download(net.fetch, tplCache(), id, send);
  templates.use(net.fetch, id);
  const pf = require('./projectfile.cjs');
  return { json: await pf.refreshSizes(pf.checkGenerated(json, mediaCacheDir()), probe) };
}));
// Export > Template package: asks for a folder and writes the package into a new subfolder.
ipcMain.handle('templates:pack', tplCall(async (_e, projectJson, meta) => {
  let parent = process.env.FVE_SMOKE ? path.join(process.env.FVE_SMOKE, 'packages') : null;
  if (!parent) {
    const res = await dialog.showOpenDialog(win, { title: 'Choose where to write the template package', properties: ['openDirectory', 'createDirectory'] });
    if (res.canceled) return null;
    parent = res.filePaths[0];
  }
  fs.mkdirSync(parent, { recursive: true });
  return templates.pack(JSON.parse(projectJson), meta, parent, { ffmpegPath: require('./ffmpeg.cjs').ffmpegPath });
}));
ipcMain.handle('shell:openFolder', (_e, dir) => (fs.existsSync(dir) && fs.statSync(dir).isDirectory() ? shell.openPath(dir) : false));

// ---- Stock photos and videos (Pixabay). The key stays in this process. ----
const stock = require('./stock.cjs');
// UI tests keep their (fake) downloads apart from the real library.
const stockDir = () => (process.env.FVE_SMOKE ? path.join(process.env.FVE_SMOKE, 'library-test') : path.join(app.getPath('userData'), 'library'));
// Tests a typed key (or the saved one) with a tiny search.
ipcMain.handle('stock:test', async (_e, key) => {
  try {
    const k = String(key || '').trim() || settings.getServiceKey('pixabay');
    const r = await stock.search(net.fetch, k, { kind: 'photo', q: `nature ${Date.now() % 7}` });
    return { ok: true, text: `Pixabay works (${r.total} photos for a test search).` };
  } catch (e) {
    return { ok: false, text: e.message };
  }
});
ipcMain.handle('stock:search', async (_e, opts) => {
  try {
    return await stock.search(net.fetch, settings.getServiceKey('pixabay'), opts || {});
  } catch (e) {
    return { error: e.message };
  }
});
ipcMain.handle('stock:thumb', async (_e, url) => {
  try {
    return { path: await stock.thumbnail(net.fetch, stockDir(), url) };
  } catch (e) {
    return { error: e.message };
  }
});
// AI background removal (Remove BG > Auto removal): the model is downloaded once, then each video gets a matte
// (electron/matting.cjs), one job at a time. Progress goes to the interface as matting:progress.
const matting = require('./matting.cjs');
const mattingDir = () => (process.env.FVE_SMOKE ? path.join(process.env.FVE_SMOKE, 'matting-test') : path.join(app.getPath('userData'), 'matting'));
const matteCache = () => (process.env.FVE_SMOKE ? path.join(process.env.FVE_SMOKE, 'mattes-test') : path.join(app.getPath('userData'), 'mattes'));
let mattingJob = null; // { path, canceled }
ipcMain.handle('matting:status', () => matting.status(mattingDir()));
ipcMain.handle('matting:run', async (_e, item) => {
  if (mattingJob) return { error: 'Another video is being processed. Wait for it to finish.' };
  if (!item || !item.path || !fs.existsSync(item.path)) return { error: 'The video file was not found.' };
  const job = { path: item.path, canceled: false };
  mattingJob = job;
  const send = (stage, fraction) => { if (win && !win.isDestroyed()) win.webContents.send('matting:progress', { path: item.path, stage, fraction }); };
  try {
    if (!matting.status(mattingDir()).installed) {
      send('download', 0);
      await matting.install(mattingDir(), (f) => send('download', f), net.fetch);
    }
    send('matte', 0);
    const { ffmpegPath, toSdr } = require('./ffmpeg.cjs');
    const file = await matting.makeMatte(item, {
      dir: mattingDir(), cacheDir: matteCache(), ffmpegPath, toSdr, onProgress: (f) => send('matte', f), isCanceled: () => job.canceled,
    });
    return { matte: file };
  } catch (e) {
    return e.canceled ? { canceled: true } : { error: e.message };
  } finally {
    mattingJob = null;
  }
});
ipcMain.handle('matting:cancel', () => { if (mattingJob) mattingJob.canceled = true; });

// Background pictures for scenes without footage (RocketPilot's add_scene), kept with the library downloads.
ipcMain.handle('scene:make', async (_e, opts) => {
  try {
    const file = await require('./ffmpeg.cjs').makeScene(opts || {}, path.join(stockDir(), 'scenes'));
    const [m] = await probeAll([file]);
    if (m.error) return { error: m.error };
    const o = opts || {};
    return { ...m, name: `Background ${o.color}${o.color2 ? `-${o.color2}` : ''}.png` };
  } catch (e) {
    return { error: e.message };
  }
});

// Stabilization (vid.stab, electron/stabilize.cjs): one clip at a time; the stabilized copy comes back as a media item.
const { stabilize } = require('./stabilize.cjs');
let stabJob = null;
ipcMain.handle('stabilize:run', async (_e, item, from, to, level) => {
  if (stabJob) return { error: 'Another clip is being stabilized.' };
  if (!item || !fs.existsSync(item.path)) return { error: 'The video file was not found.' };
  const job = { canceled: false };
  stabJob = job;
  try {
    const out = await stabilize(item, {
      from, to, level, cacheDir: mediaCacheDir(), ffmpegPath: require('./ffmpeg.cjs').ffmpegPath, toSdr: require('./ffmpeg.cjs').toSdr,
      isCanceled: () => job.canceled,
      onProgress: (fraction) => { if (win && !win.isDestroyed()) win.webContents.send('stabilize:progress', { path: item.path, fraction }); },
    });
    const [m] = await probeAll([out]);
    if (!m || m.error) return { error: 'Could not read the stabilized video.' };
    return { ...m, name: `${path.basename(item.path).replace(/\.[^.]+$/, '')} (stabilized).mp4` };
  } catch (e) {
    return e.canceled ? { canceled: true } : { error: e.message };
  } finally {
    stabJob = null;
  }
});
ipcMain.handle('stabilize:cancel', () => { if (stabJob) stabJob.canceled = true; });

// Animated stickers (Noto Animated Emoji, CC BY 4.0): the list, and a sticker as a media item with its credit.
const stickers = require('./stickers.cjs');
const stickersDir = () => (process.env.FVE_SMOKE ? path.join(process.env.FVE_SMOKE, 'stickers-test') : path.join(app.getPath('userData'), 'stickers'));
ipcMain.handle('stickers:list', async () => {
  try {
    return { items: await stickers.list(net.fetch, stickersDir()), downloaded: stickers.downloaded(stickersDir()), dir: stickersDir() };
  } catch (e) {
    return { error: e.message };
  }
});
ipcMain.handle('stickers:get', async (_e, id, name) => {
  try {
    const s = await stickers.get(net.fetch, stickersDir(), String(id), String(name || ''));
    const [m] = await probeAll([s.path]);
    if (!m || m.error) return { error: m ? m.error : 'Could not read the sticker.' };
    return { ...m, name: s.name, credit: s.credit };
  } catch (e) {
    return { error: e.message };
  }
});

ipcMain.handle('stock:add', async (_e, item) => {
  try {
    const file = await stock.download(net.fetch, stockDir(), item);
    const [m] = await probeAll([file]);
    if (m.error) return { error: m.error };
    const name = `${(item.tags || 'pixabay').split(',')[0].trim() || 'pixabay'} ${item.id}.${path.extname(file).slice(1)}`;
    return { ...m, name, credit: { license: 'pixabay', providerName: 'Pixabay', creator: item.user, landing: item.pageURL, line: stock.creditLine(item) } };
  } catch (e) {
    return { error: e.message };
  }
});
// Tests the typed (not yet saved) values when given, otherwise the saved configuration.
const draftConfig = (draft = {}) => {
  const saved = settings.getActive(draft.provider);
  return {
    provider: saved.provider,
    model: (draft.model || '').trim() || saved.model,
    baseUrl: draft.baseUrl !== undefined ? draft.baseUrl.trim().replace(/\/+$/, '') : saved.baseUrl,
    apiKey: (draft.apiKey || '').trim() || saved.apiKey,
  };
};
ipcMain.handle('ai:test', (_e, draft) => ai.testConnection(draftConfig(draft)));
ipcMain.handle('ai:models', (_e, draft) => ai.listModels(draftConfig(draft)));

// ---- LUTs (.cube): the bundled ones in shared/luts, or a file the user picked. ----
const LUT_DIR = path.join(__dirname, '..', 'shared', 'luts');
ipcMain.handle('lut:read', (_e, ref) => {
  try {
    let file;
    if (ref && ref.bundled) {
      if (!/^[\w.-]+\.cube$/i.test(ref.bundled)) return { error: 'Unknown LUT' };
      file = path.join(LUT_DIR, ref.bundled);
    } else if (ref && ref.path) {
      if (!/\.cube$/i.test(ref.path)) return { error: 'Only .cube LUT files are supported.' };
      file = ref.path;
    } else return { error: 'No LUT' };
    if (!fs.existsSync(file)) return { error: `LUT file not found: ${path.basename(file)}` };
    if (fs.statSync(file).size > 60 * 1024 * 1024) return { error: 'This LUT file is too big.' };
    return { text: fs.readFileSync(file, 'utf8') };
  } catch (e) {
    return { error: e.message };
  }
});
ipcMain.handle('lut:import', async () => {
  const res = await dialog.showOpenDialog(win, { title: 'Import a LUT', properties: ['openFile'], filters: [{ name: '3D LUT', extensions: ['cube'] }] });
  if (res.canceled || !res.filePaths[0]) return null;
  const file = res.filePaths[0];
  return { path: file, name: path.basename(file).replace(/\.cube$/i, '') };
});

// ---- RocketPilot agent: one model step per call; tools run in the interface, heavy ones call back here. ----
// If the provider fails, the step goes to the next one with a saved key (Gemini, Groq, OpenAI-compatible).
// req.provider: the provider that answered the previous step of this request, so a run stays on it.
ipcMain.handle('agent:step', async (_e, req) => {
  try {
    const fb = require('./aifallback.cjs');
    const active = settings.getActive();
    const first = fb.TOOL_PROVIDERS.includes(req.provider) ? req.provider : active.provider;
    const keys = settings.getPublic().keys || {};
    const order = fb.TOOL_PROVIDERS.includes(first) ? fb.fallbackOrder(first, (p) => !!keys[p]) : [first];
    const { result, provider, failed } = await fb.withFallback(order, (p) => settings.getActive(p), (cfg) => ai.agentStep(cfg, req));
    return {
      ok: true, ...result, provider, model: settings.getActive(provider).model,
      fellBack: failed.map((f) => ({ provider: f.provider, name: fb.NAMES[f.provider], reason: f.reason })),
    };
  } catch (e) {
    return { ok: false, error: e.message, link: e.link, linkLabel: e.linkLabel, suggestModel: e.suggestModel };
  }
});
ipcMain.handle('agent:silences', async (_e, project, opts) => {
  try {
    return { ok: true, silences: await detectSilences(project, opts) };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('captions:status', () => whisper.status(whisperDir()));

// Auto captions: install whisper.cpp on first use, mix the main-track audio, transcribe.
ipcMain.handle('captions:run', async (_e, project, opts = {}) => {
  const send = (stage, progress) => win.webContents.send('captions:progress', { stage, progress });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fve-cap-'));
  try {
    const dir = whisperDir();
    const install = () => whisper.install(dir, (what, f) => send(`Downloading ${what}`, f), opts.model);
    send('Preparing', 0);
    await install();
    send('Extracting audio', 0);
    const wav = await renderTimelineAudio(project, path.join(tmp, 'audio.wav'), opts.source || 'all');
    const run = () => whisper.transcribe(dir, wav, opts, (f) => send('Transcribing', f));
    send('Transcribing', 0);
    let segments;
    try {
      segments = await run();
    } catch (e) {
      if (e.code !== 'MODEL_DAMAGED') throw e;
      // The model was corrupt and has been removed: download it again and retry once.
      await install();
      send('Transcribing', 0);
      segments = await run();
    }
    if (!segments.length) {
      throw new Error('No speech was detected in the selected audio. Check the "Transcribe" source and the language, and make sure the clip is not muted.');
    }
    return { ok: true, segments };
  } catch (e) {
    const log = path.join(whisperDir(), 'last-run.log');
    return { ok: false, error: e.message.includes('Full log:') ? e.message : `${e.message}\n\nFull log: ${log}` };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

ipcMain.handle('shell:show', (_e, file) => shell.showItemInFolder(file));

app.whenReady().then(() => {
  createWindow();
  telemetry.start();
  // Find the graphics card's video encoder now (a short test encode), so the first export does not wait for it.
  setTimeout(() => require('./ffmpeg.cjs').pickEncoder(), 4000);
  // Screen recording (Media > Record screen).
  require('./screenrec.cjs').install({ app, getWin: () => win, ffmpegPath: require('./ffmpeg.cjs').ffmpegPath, probeAll });
});
app.on('window-all-closed', () => app.quit());

// Bound large native camera timelines even when launched directly, without Studio.
require('./atlas-export.cjs')();

global.__atlasExportEmbedded=global.__atlasShortExportInstalled===true;
