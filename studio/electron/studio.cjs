const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');

module.exports = function registerStudio({ ipcMain, dialog, shell, win, initialArgs, app }) {
  const arg = (name) => { const i = initialArgs.indexOf(name); return i < 0 ? null : initialArgs.slice(i + 1).find(v => !v.startsWith('--')); };
  const preferences = path.join(app.getPath('userData'), 'studio-workspace.json');
  let savedRoot;
  try { savedRoot = JSON.parse(fs.readFileSync(preferences,'utf8')).root; } catch {}
  const bundledRoot=path.resolve(__dirname,'../../engine');
  let root = arg('--studio-root') || (fs.existsSync(path.join(bundledRoot,'src/money_atlas'))?bundledRoot:savedRoot) || bundledRoot;
  let running = false;
  let flowRunning = false;
  let ttsOverride = initialArgs.includes('--tts');
  const ModernCapRocket=require('./modern-caprocket.cjs');
  const bundledEditor=path.resolve(__dirname,'../../CapRocket/CapRocket.exe');
  const modern=new ModernCapRocket(path.join(app.getPath('userData'),'native-camera-caprocket'),fs.existsSync(bundledEditor)?{exe:bundledEditor}:{});
  const bridge = (action, id, force = false, payload = null) => new Promise((resolve, reject) => {
    const bundled=fs.existsSync(path.join(root,'runtime/python.exe'));
    const python = bundled?path.join(root,'runtime/python.exe'):path.join(root, 'venv/Scripts/python.exe');
    if (!fs.existsSync(python)) return reject(new Error(`Python runtime missing: ${python}`));
    const args = ['-u', '-m', 'money_atlas.studio_bridge', action];
    if (id) args.push(id);
    if (force) args.push('--force');
    const bundledEnv=bundled?{MONEY_ATLAS_WORKSPACE:process.env.MONEY_ATLAS_WORKSPACE || path.join(app.getPath('videos'),'MoneyAtlasStudio'),FFMPEG_PATH:require('ffmpeg-static'),FFPROBE_PATH:require('ffprobe-static').path}:{};
    const child = spawn(python, args, { cwd: root, windowsHide: true, env: { ...process.env,...bundledEnv, ...(ttsOverride ? {TTS_ENABLED:'true'} : {}), MONEY_ATLAS_SETTINGS_PATH:process.env.MONEY_ATLAS_SETTINGS_PATH || path.join(app.getPath('userData'),'settings.dpapi'), PYTHONUTF8:'1', PYTHONIOENCODING: 'utf-8', PYTHONPATH: path.join(root, 'src') } });
    child.stdin.on('error', () => {});
    child.stdin.end(payload === null ? '' : JSON.stringify(payload));
    let pending = '', result, error = '', stderr = '';
    child.stdout.on('data', data => {
      pending += data.toString();
      const lines = pending.split('\n'); pending = lines.pop();
      for (const line of lines) {
        try {
          const item = JSON.parse(line);
          if (item.type === 'result') result = item;
          if (item.type === 'error') error = item.message;
          if (['log', 'stage', 'error', 'flow', 'automation'].includes(item.type) && !win().isDestroyed()) win().webContents.send('studio:event', { ...item, projectId: id });
        } catch { stderr = (stderr + line).slice(-8000); }
      }
    });
    child.stderr.on('data', d => { stderr = (stderr + d.toString()).slice(-8000); });
    child.on('error', reject);
    child.on('close', code => code === 0 && result ? resolve(result) : reject(new Error(error || stderr || `Python exited ${code}`)));
  });
  ipcMain.handle('studio:config', () => ({ root, projectId: arg('--project-id'), generate: initialArgs.includes('--generate') }));
  ipcMain.handle('studio:list', () => bridge('list'));
  ipcMain.handle('studio:logs',(_e,id)=>bridge('logs',id));
  ipcMain.handle('studio:settingsGet',()=>bridge('settings-get'));
  ipcMain.handle('studio:gflowHealth',()=>bridge('gflow-health'));
  ipcMain.handle('studio:gflowUpdates',()=>bridge('gflow-updates'));
  ipcMain.handle('studio:gflowLogin',()=>{
    if(running||flowRunning)throw new Error('Wait for the active worker before signing in.');
    return bridge('gflow-login');
  });
  ipcMain.handle('studio:settingsTest',(_e,payload)=>bridge('settings-test',null,false,payload||{})); 
  ipcMain.handle('studio:settingsSave',(_e,payload)=>{
    if(running||flowRunning)throw new Error('Wait for the active operation before changing Settings.');
    return bridge('settings-save',null,false,payload);
  });
  ipcMain.handle('studio:autoCreate',(_e,payload)=>{
    if(running||flowRunning)throw new Error('A video is already processing.');
    return bridge('auto-create',null,false,payload);
  });
  ipcMain.handle('studio:autoStatus',(_e,id)=>bridge('auto-status',id));
  ipcMain.handle('studio:manualImagesEnable',(_e,id)=>{
    if(running||flowRunning)throw new Error('Wait for the active operation before selecting local images.');
    return bridge('auto-manual-enable',id);
  });
  ipcMain.handle('studio:manualImagesImport',async(_e,id,files)=>{
    if(running||flowRunning)throw new Error('Wait for the active operation before importing images.');
    if(!files){const selected=await dialog.showOpenDialog(win(),{title:'Import numbered scene images (L001 or 001)',properties:['openFile','multiSelections'],filters:[{name:'Scene images',extensions:['png','jpg','jpeg','webp']}]});if(selected.canceled)return {canceled:true};files=selected.filePaths;}
    if(running||flowRunning)throw new Error('Another operation started; try again after it finishes.');
    running=true;try{return await bridge('auto-manual-import',id,false,{files});}finally{running=false;}
  });
  ipcMain.handle('studio:exportImagePrompts',async(_e,id)=>{
    const result=await bridge('auto-prompts',id);
    const selected=await dialog.showSaveDialog(win(),{title:'Save numbered image prompts',defaultPath:'image-prompts.txt',filters:[{name:'Text',extensions:['txt']}]});
    if(selected.canceled)return {canceled:true};await fs.promises.writeFile(selected.filePath,result.prompts,{encoding:'utf8',flag:'wx'});return {file:selected.filePath};
  });
  ipcMain.handle('studio:autoControl',(_e,id,action)=>bridge('auto-control',id,false,{action}));
  ipcMain.handle('studio:autoApprove',(_e,id)=>bridge('auto-approve',id));
  ipcMain.handle('studio:autoRetryRequest',async(_e,id,requestId)=>{
    if(running||flowRunning)throw new Error('Wait for the active operation before retrying.');
    const answer=await dialog.showMessageBox(win(),{type:'warning',title:'Retry uncertain API request',message:'Retry Request may cause duplicate API charges.',detail:'The previous request may have completed and been billed even though its response was not confirmed. Retrying may incur another charge. Completed cached responses will be reused. Only the selected unfinished request will be retried.',buttons:['Cancel','Retry Request'],defaultId:0,cancelId:0,noLink:true});
    if(answer.response!==1)return {canceled:true};
    if(running||flowRunning)throw new Error('Another operation started; try again after it finishes.');
    running=true;
    try{await bridge('auto-retry',id,false,{request_id:requestId,acknowledge_duplicate_charge:true});return await bridge('auto-run',id);}
    finally{running=false;}
  });
  ipcMain.handle('studio:autoRun',async(_e,id)=>{
    if(running||flowRunning)throw new Error('A video is already processing.');
    running=true;try{return await bridge('auto-run',id);}finally{running=false;}
  });
  ipcMain.handle('studio:saveApproved',async(_e,id)=>{
    const status=await bridge('auto-status',id);
    if(status.automation.status!=='approved')throw new Error('Preview and approve the video before saving a copy.');
    const project=status.project;
    const selected=await dialog.showSaveDialog(win(),{title:'Save approved MP4',defaultPath:project.title.replace(/[<>:"/\\|?*]/g,'_')+'.mp4',filters:[{name:'MP4 video',extensions:['mp4']}]});
    if(selected.canceled)return {canceled:true};
    if(path.resolve(selected.filePath).toLowerCase()!==path.resolve(project.final).toLowerCase())await fs.promises.copyFile(project.final,selected.filePath);
    return {file:selected.filePath,editableProject:project.project};
  });
  ipcMain.handle('studio:flowDefaults', () => bridge('flow-defaults'));
  ipcMain.handle('studio:flowStatus', (_e,id) => bridge('flow-status',id));
  ipcMain.handle('studio:flowConfigure', (_e,id,payload) => {
    if (running || flowRunning) throw new Error('Wait for the active worker before changing prompts.');
    return bridge('flow-configure',id,false,payload);
  });
  ipcMain.handle('studio:flowRun', async (_e,id,prepareOnly=false) => {
    if (running || flowRunning) throw new Error('Another project is already processing.');
    flowRunning = true;
    try { return await bridge(prepareOnly?'flow-prepare':'flow-run',id); }
    finally { flowRunning = false; }
  });
  ipcMain.handle('studio:flowControl', (_e,id,action) => bridge('flow-control',id,false,{action}));
  ipcMain.handle('studio:characterPick',async()=>{
    const selected=await dialog.showOpenDialog(win(),{title:'Choose project character reference',properties:['openFile'],filters:[{name:'Character image',extensions:['png','jpg','jpeg','webp']}]});
    return selected.canceled?null:selected.filePaths[0];
  });
  ipcMain.handle('studio:characterPreview',async(_e,file)=>{
    if(typeof file!=='string'||!path.isAbsolute(file))throw new Error('Choose an absolute image path.');
    const ext=path.extname(file).toLowerCase(),types={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp'};
    if(!types[ext]||fs.statSync(file).size>16*1024*1024)throw new Error('Choose a PNG, JPG or WEBP image up to 16 MB.');
    return 'data:'+types[ext]+';base64,'+(await fs.promises.readFile(file)).toString('base64');
  });
  ipcMain.handle('studio:flowPickReferences', async () => {
    const selection=await dialog.showOpenDialog(win(),{title:'Choose reusable character references',properties:['openFile','multiSelections'],filters:[{name:'Images',extensions:['png','jpg','jpeg','webp']}]});
    return selection.canceled?null:selection.filePaths;
  });
  ipcMain.handle('studio:flowPickPrompts', async () => {
    const selection=await dialog.showOpenDialog(win(),{title:'Import numbered image prompts',properties:['openFile'],filters:[{name:'Numbered prompts',extensions:['json','txt']}]});
    if(selection.canceled)return null;
    if(fs.statSync(selection.filePaths[0]).size>2*1024*1024)throw new Error('Prompt file exceeds 2 MB.');
    return fs.readFileSync(selection.filePaths[0],'utf8');
  });
  ipcMain.handle('studio:root', async () => {
    if (running || flowRunning) throw new Error('Wait for processing to finish before changing workspace.');
    const selection = await dialog.showOpenDialog(win(), { title: 'Select Money Atlas repository (contains src and venv)', properties: ['openDirectory'] });
    if (!selection.canceled) {
      const selected = selection.filePaths[0];
      if (!fs.existsSync(path.join(selected,'src/money_atlas/studio_bridge.py')) || !fs.existsSync(path.join(selected,'venv/Scripts/python.exe')))
        throw new Error('Choose the Studio-enabled Money Atlas repository containing src/money_atlas/studio_bridge.py and venv/Scripts/python.exe.');
      root = selected;
      fs.mkdirSync(path.dirname(preferences),{recursive:true});fs.writeFileSync(preferences,JSON.stringify({root}));
    }
    return { root };
  });
  ipcMain.handle('studio:generate', async (_e, id, force) => {
    if (running || flowRunning) throw new Error('A project is already processing.');
    running = true;
    try { return await bridge('generate', id, force); } finally { running = false; }
  });
  ipcMain.handle('studio:create', async (_e, id) => {
    const result = await bridge('create', id);
    const selected = await dialog.showOpenDialog(win(), { title: 'Select input folder containing script, lines and image folder', properties: ['openDirectory'] });
    if (!selected.canceled) {
      const source = selected.filePaths[0], target = path.join(result.project.root, 'input');
      const src = path.resolve(source).toLowerCase(), dst = path.resolve(result.project.root).toLowerCase();
      if (src.startsWith(dst) || dst.startsWith(src)) throw new Error('Choose an input folder outside the new project and its parent folders.');
      const files=fs.readdirSync(source,{withFileTypes:true}).filter(entry => entry.isDirectory() ? /^images\d*$/i.test(entry.name) : /\.(txt|wav|mp3|m4a|aac|flac|ogg)$/i.test(entry.name));
      if (!files.some(entry => /script/i.test(entry.name)) || !files.some(entry => /lines/i.test(entry.name))) throw new Error('The input folder must contain script and lines text files plus its images folder.');
      for(const entry of files)await fs.promises.cp(path.join(source,entry.name),path.join(target,entry.name),{recursive:true,force:false,errorOnExist:true});
    }
    return result;
  });
  ipcMain.handle('studio:edit', async (_e, id, options={}) => {
    const converted=await bridge('modern',id);
    return modern.open(converted.projectFile,{exportNow:!!options.exportNow});
  });
  ipcMain.handle('studio:openFile',async()=>{
    const selected=await dialog.showOpenDialog(win(),{title:'Open in installed CapRocket',properties:['openFile'],filters:[{name:'CapRocket project',extensions:['json']}]});
    if(selected.canceled)return {canceled:true};
    return modern.open(selected.filePaths[0],{forceOpen:true});
  });
  ipcMain.handle('studio:show', async (_e, id) => {
    const { projects } = await bridge('list');
    const project = projects.find(p => p.id === id);
    if (!project) throw new Error('Unknown project');
    const output=path.join(project.root,'render');
    return shell.openPath(fs.existsSync(output)?output:project.root);
  });
  ipcMain.handle('studio:video', async (_e, id) => {
    const { projects } = await bridge('list');
    const project = projects.find(p => p.id === id);
    return project?.final ? pathToFileURL(project.final).href : null;
  });
  return { openModernFile:file=>modern.open(file,{forceOpen:true}), openRequested(argv) {
    ttsOverride=argv.includes('--tts');
    const value=name=>{const i=argv.indexOf(name);return i<0?null:argv.slice(i+1).find(v=>!v.startsWith('--'));};
    if(value('--studio-root'))root=value('--studio-root');
    win().webContents.send('studio:requested',{projectId:value('--project-id'),generate:argv.includes('--generate')});
  }};
};
