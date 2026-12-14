// Offline UI contract: real Settings/creation/approval IPC, stubbed billable worker.
const {app,BrowserWindow,ipcMain}=require('electron');
const fs=require('fs'),path=require('path'),assert=require('assert');
const studio=path.resolve(__dirname,'..'),dir=process.env.ATLAS_FLOW_OFFLINE_TEST;
if(!dir)throw Error('Isolated test workspace required');
app.setPath('userData',path.join(dir,'autonomous-ui-profile'));
process.env.MONEY_ATLAS_SETTINGS_PATH=path.join(dir,'settings.dpapi');
app.whenReady().then(async()=>{
 let win;const result={workerCalls:0,billableRequests:0};
 try{
  win=new BrowserWindow({show:false,width:1400,height:1100,webPreferences:{preload:path.join(studio,'electron/preload.cjs'),contextIsolation:true,nodeIntegration:false}});
  require('../electron/studio.cjs')({ipcMain,dialog:{showOpenDialog:async()=>({canceled:true}),showSaveDialog:async()=>({canceled:false,filePath:path.join(dir,'approved-copy.mp4')})},shell:{},win:()=>win,initialArgs:['--studio-root',dir],app});
  ipcMain.handle('project:pending',()=>null);ipcMain.handle('media:preview',()=>null);
  ipcMain.removeHandler('studio:autoRun');
  ipcMain.handle('studio:autoRun',async(_event,id)=>{
   result.workerCalls++;const root=path.join(dir,'workspace',id),file=path.join(root,'automation/job.json');const job=JSON.parse(fs.readFileSync(file));
   fs.mkdirSync(path.join(root,'render'),{recursive:true});
   const cached='C:/Users/sahil/MoneyAtlasTests/accept-20261213-134228/workspace/FLOW_COMPAT/render/FLOW_COMPAT_final.mp4';
   job.final=path.join(root,'render',id+'_final.mp4');fs.copyFileSync(cached,job.final);
   job.editable=path.join(root,'render',id+'_CapRocket_Effects.caprocket.json');fs.writeFileSync(job.editable,'{}');
   Object.assign(job,{status:'awaiting_review',stage:'Ready for preview and approval',progress:100});fs.writeFileSync(file,JSON.stringify(job));
   await new Promise(r=>setTimeout(r,150));win.webContents.send('studio:event',{type:'automation',projectId:id,...job});
   return {automation:job};
  });
  win.webContents.on('console-message',(_e,level,message)=>{if(level>=2)fs.appendFileSync(path.join(dir,'autonomous-renderer-errors.txt'),message+'\n');});
  const js=async code=>{try{return await win.webContents.executeJavaScript(code,true);}catch(error){throw Error(error.message+'\nJavaScript: '+code);}};
  const wait=async(fn,ms=30000)=>{const until=Date.now()+ms;while(Date.now()<until){if(await fn())return;await new Promise(r=>setTimeout(r,100));}throw Error('UI assertion timed out');};
  const click=async label=>{await wait(()=>js(`!![...document.querySelectorAll('button')].find(b=>b.textContent===${JSON.stringify(label)}&&!b.disabled)`));return js(`(()=>{const e=[...document.querySelectorAll('button')].find(b=>b.textContent===${JSON.stringify(label)});e.click();})()`);};
  const fill=(label,text)=>js(`(()=>{const e=document.querySelector('[aria-label='+${JSON.stringify(JSON.stringify(label))}+']');const prototype=e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(prototype,'value').set.call(e,${JSON.stringify(text)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await win.loadFile(path.join(studio,'dist/index.html'));
  await wait(()=>js(`!!document.querySelector('[aria-label="Video title"]')`));
  await click('Settings');await wait(()=>js(`!!document.querySelector('[aria-label="OpenAI API key"]')`));
  await fill('OpenAI API key','offline-ui-key');await fill('OpenAI model','offline-model');await fill('Deepgram API key','offline-deepgram-key');
  await click('Save Settings');await wait(()=>js(`document.querySelector('.settings-panel [role="status"]')?.textContent.includes('saved')`));
  assert(await js(`document.querySelector('[aria-label="OpenAI API key"]').value===''`));
  const vault=fs.readFileSync(process.env.MONEY_ATLAS_SETTINGS_PATH);assert(!vault.includes(Buffer.from('offline-ui-key')));
  result.secureSettings=true;
  await click('Open Saved Flow Browser');await wait(()=>js(`document.querySelector('.settings-panel .studio-error')?.textContent.includes('valid Chrome')`));result.flowSetupValidation=true;
  await click('Close Settings');
  await wait(()=>js(`!!document.querySelector('[aria-label="Video title"]')`));
  await fill('Video title','Independent Windows Test');await fill('Complete script','Keep these exact words. Preserve this sentence.');
  await wait(()=>js(`!document.querySelector('[aria-label="Generate Video from title and script"]').disabled`));
  await js(`document.querySelector('[aria-label="Generate Video from title and script"]').click()`);
  await wait(()=>js(`document.querySelector('.automation-status')?.textContent.includes('awaiting_review')`));
  const ids=fs.readdirSync(path.join(dir,'workspace')).filter(id=>id.startsWith('MA_'));assert.equal(ids.length,1);const root=path.join(dir,'workspace',ids[0]);
  assert.equal(fs.readFileSync(path.join(root,'input/script.txt'),'utf8'),'Keep these exact words. Preserve this sentence.');
  result.titleScriptCreation=true;result.workerInvoked=true;
  await wait(()=>js(`![...document.querySelectorAll('button')].find(b=>b.textContent==='Approve Video').disabled`));await click('Approve Video');
  await wait(()=>js(`![...document.querySelectorAll('button')].find(b=>b.textContent==='Save Approved MP4').disabled`));await click('Save Approved MP4');
  await wait(()=>fs.existsSync(path.join(dir,'approved-copy.mp4')));result.approveAndSave=true;
  await win.reload();await wait(()=>js(`!!document.querySelector('[aria-label="Video title"]')`));
  await click('Settings');await wait(()=>js(`document.querySelector('[aria-label="OpenAI API key"]')?.placeholder.includes('Saved securely')`));result.settingsPersistAfterReload=true;
  assert.equal(result.workerCalls,1);fs.writeFileSync(path.join(dir,'autonomous-ui-results.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));app.exit(0);
 }catch(error){fs.writeFileSync(path.join(dir,'autonomous-ui-error.txt'),error.stack);console.error(error);app.exit(1);}
});
