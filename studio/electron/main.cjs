const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { probe, runExport } = require('./ffmpeg.cjs');

const VIDEO_EXT = ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v'];
const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp'];
const AUDIO_EXT = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'];

app.setName('MoneyAtlasStudio');
app.setPath('userData', process.env.MONEY_ATLAS_USER_DATA || path.join(app.getPath('appData'), process.env.ATLAS_SMOKE ? 'MoneyAtlasStudio-GflowExclusive-Test' : 'MoneyAtlasStudio-GflowExclusive'));
// Copy encrypted configuration once into this build's own data directory;
// never edit the production app's settings or browser profile.
if(!process.env.MONEY_ATLAS_USER_DATA){
 const prior=path.join(app.getPath('appData'),fs.existsSync(path.join(app.getPath('appData'),'MoneyAtlasStudio-Automatic-video/settings.dpapi'))?'MoneyAtlasStudio-Automatic-video':'MoneyAtlasStudio-NativeEffects');
 for(const name of ['settings.dpapi','gemini-state.json','studio-workspace.json']){
  const target=path.join(app.getPath('userData'),name),source=path.join(prior,name);
  if(!fs.existsSync(target)&&fs.existsSync(source)){fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(source,target);}
 }
}
const priorWorkspace=path.join(app.getPath('appData'),'MoneyAtlasStudio-Modern','studio-workspace.json');
const newWorkspace=path.join(app.getPath('userData'),'studio-workspace.json');
if(!fs.existsSync(newWorkspace)&&fs.existsSync(priorWorkspace)){fs.mkdirSync(app.getPath('userData'),{recursive:true});fs.copyFileSync(priorWorkspace,newWorkspace);}
let win;
const previewImage=require('./preview-cache.cjs')(path.join(app.getPath('userData'),'preview-cache'));
ipcMain.handle('media:preview',(_e,file,priority)=>previewImage(file,priority));
const projectArg = (args) => { const i = args.indexOf('--project'); return i < 0 ? null : args.slice(i + 1).find(value => !value.startsWith('--') && value.toLowerCase().endsWith('.json')); };
if(process.env.ATLAS_SMOKE){fs.mkdirSync(process.env.ATLAS_SMOKE,{recursive:true});fs.appendFileSync(path.join(process.env.ATLAS_SMOKE,'argv.jsonl'),JSON.stringify({initial:process.argv,defaultApp:process.defaultApp})+'\n');}
let pendingProject = projectArg(process.argv);
function readProject(file) {
  const json = fs.readFileSync(file, 'utf8');
  const project = JSON.parse(json);
  const missing = project.media.filter(m => !fs.existsSync(m.path));
  if (missing.length) throw new Error(`Missing media: ${missing.map(m => m.path).join(', ')}`);
  return json;
}
ipcMain.handle('project:pending', async () => { const file = pendingProject; pendingProject = null;if(file)await studioIntegration.openModernFile(file);return null; });
const studioIntegration=require('./studio.cjs')({ ipcMain, dialog, shell, win: () => win, initialArgs: process.argv, app });
const locked = app.requestSingleInstanceLock();
if (!locked) app.quit();
app.on('second-instance', (_e, argv) => {
  if(process.env.ATLAS_SMOKE)fs.appendFileSync(path.join(process.env.ATLAS_SMOKE,'argv.jsonl'),JSON.stringify({second:argv})+'\n');
  const file = projectArg(argv);
  if(!file && win && argv.includes('--project-id'))studioIntegration.openRequested(argv);
  if (file && win) studioIntegration.openModernFile(file).catch(e=>dialog.showErrorBox('Cannot open modern CapRocket project',e.message));
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
});
let currentExport = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 860,
    minWidth: 1000,
    minHeight: 640,
    backgroundColor: '#141416',
    title: 'Money Atlas Video Studio',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  if (process.env.ATLAS_SMOKE) win.webContents.once('did-finish-load', () => require('./studio-smoke.cjs')(win, app, process.env.ATLAS_SMOKE));
  if (process.env.FVE_SMOKE) {
    win.webContents.once('did-finish-load', () => require('./smoke.cjs')(win, app, process.env.FVE_SMOKE));
  }
}

ipcMain.handle('media:import', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: 'Import media',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Media', extensions: [...VIDEO_EXT, ...AUDIO_EXT, ...IMAGE_EXT] },
      { name: 'Video', extensions: VIDEO_EXT },
      { name: 'Audio', extensions: AUDIO_EXT },
    ],
  });
  if (res.canceled) return [];
  const items = [];
  for (const file of res.filePaths) {
    try {
      const info = await probe(file);
      items.push({ path: file, name: path.basename(file), type: IMAGE_EXT.includes(path.extname(file).slice(1).toLowerCase()) ? 'image' : info.hasVideo ? 'video' : 'audio', ...info });
    } catch (e) {
      items.push({ path: file, name: path.basename(file), error: e.message });
    }
  }
  return items;
});

ipcMain.handle('project:save', async (_e, json) => {
  const res = await dialog.showSaveDialog(win, {
    title: 'Save project',
    defaultPath: 'project.fve.json',
    filters: [{ name: 'Project', extensions: ['json'] }],
  });
  if (res.canceled) return null;
  fs.writeFileSync(res.filePath, json, 'utf8');
  return res.filePath;
});

ipcMain.handle('project:open', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: 'Open project',
    properties: ['openFile'],
    filters: [{ name: 'Project', extensions: ['json'] }],
  });
  if (res.canceled) return null;
  return readProject(res.filePaths[0]);
});

ipcMain.handle('export:start', async (_e, project) => {
  const res = await dialog.showSaveDialog(win, {
    title: 'Export video',
    defaultPath: 'export.mp4',
    filters: [{ name: 'MP4 video', extensions: ['mp4'] }],
  });
  if (res.canceled) return { canceled: true };
  try {
    currentExport = runExport(project, res.filePath, (p) => win.webContents.send('export:progress', p));
    await currentExport.promise;
    return { ok: true, file: res.filePath };
  } catch (e) {
    if (currentExport?.canceled) return { canceled: true };
    return { ok: false, error: e.message };
  } finally {
    currentExport = null;
  }
});

ipcMain.handle('export:cancel', () => {
  if (!currentExport) return;
  currentExport.canceled = true;
  currentExport.cancel();
});
ipcMain.handle('shell:show', (_e, file) => shell.showItemInFolder(file));

if (locked) app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
