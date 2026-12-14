const fs=require('fs'),path=require('path'),{spawn}=require('child_process'),assert=require('assert');
const studio=path.resolve(__dirname,'..'),bundle=path.join(studio,'release/MoneyAtlasStudio-Standalone');
const output=path.join(studio,'test-results','gemini-ui-'+Date.now());fs.mkdirSync(output,{recursive:true});
const CDP=require(path.join(bundle,'resources/app/electron/cdp-client.cjs'));
const env={...process.env,MONEY_ATLAS_USER_DATA:path.join(output,'profile'),MONEY_ATLAS_SETTINGS_PATH:path.join(output,'settings.dpapi'),MONEY_ATLAS_WORKSPACE:path.join(output,'workspace')};delete env.ELECTRON_RUN_AS_NODE;
let child,main,renderer;const result={};
const wait=async fn=>{const end=Date.now()+30000;while(Date.now()<end){if(await fn())return;await new Promise(r=>setTimeout(r,100));}throw Error('UI timeout');};
(async()=>{try{
 child=spawn(path.join(bundle,'MoneyAtlasStudio.exe'),['--inspect=0','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1'],{cwd:bundle,env,windowsHide:true,stdio:['ignore','ignore','pipe']});
 let logs='';child.stderr.on('data',d=>logs+=d);await wait(()=>/Debugger listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s]+)/.test(logs)&&/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.test(logs));
 main=await CDP.connect(/Debugger listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s]+)/.exec(logs)[1]);
 const port=Number(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(logs)[1]);let tab;
 await wait(async()=>{tab=(await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json())).find(t=>t.type==='page'&&t.url.includes('/resources/app/dist/index.html'));return !!tab;});renderer=await CDP.connect(tab.webSocketDebuggerUrl);
 const js=code=>renderer.evaluate(code,{awaitPromise:code.trim().startsWith('window.api.')});
 const evaluateMain=code=>main.evaluate(code,{awaitPromise:false});

 await wait(()=>js(`!!window.api?.settingsTest&&!![...document.querySelectorAll('button')].find(b=>b.textContent==='Settings'&&!b.disabled)`));
 await js(`[...document.querySelectorAll('button')].find(b=>b.textContent==='Settings').click()`);
 await wait(()=>js(`!!document.querySelector('[aria-label="AI provider"]')`));
 await js(`(()=>{const select=document.querySelector('[aria-label="AI provider"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'gemini');select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
 await wait(()=>js(`!!document.querySelector('[aria-label="Gemini model name"]')`));
 assert.equal(await js(`document.querySelectorAll('.gemini-key input[type="password"]').length`),6);
 const fill=(label,value)=>js(`(()=>{const e=document.querySelector('[aria-label='+${JSON.stringify(JSON.stringify(label))}+']');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 await fill('Gemini model name','gemini-offline-test');for(let n=1;n<=6;n++)await fill(`Gemini API Key ${n} (optional)`,`packaged-offline-gemini-key-${n}`);
 await js(`[...document.querySelectorAll('button')].find(b=>b.textContent==='Save Settings').click()`);
 await wait(()=>js(`document.querySelector('.settings-panel [role="status"]')?.textContent.includes('saved')`));
 for(let n=1;n<=6;n++){assert(!fs.readFileSync(env.MONEY_ATLAS_SETTINGS_PATH).includes(Buffer.from(`packaged-offline-gemini-key-${n}`)));assert.equal(await js(`document.querySelector('[aria-label="Gemini API Key ${n} (optional)"]').value`),'');}
 result.sixFieldsEncryptedAndMasked=true;
 const {spawnSync}=require('child_process'),python=path.join(bundle,'resources/engine/runtime/python.exe'),fixture=path.join(studio,'scripts/gemini-packaged-fixture.py');
 const fixtureEnv={...env,FFMPEG_PATH:path.join(bundle,'resources/app/node_modules/ffmpeg-static/ffmpeg.exe')};
 const generated=spawnSync(python,['-I','-B',fixture,'plan'],{env:fixtureEnv,cwd:path.join(bundle,'resources/engine'),windowsHide:true,encoding:'utf8'});
 assert.equal(generated.status,0,generated.stderr);const backend=JSON.parse(generated.stdout);assert.equal(backend.lines,2);assert.equal(backend.prompts,2);assert.equal(backend.keys.active_key,6);assert.equal(backend.external_requests,0);result.bundledPythonSixKeyFailover=true;result.mockAttempts=backend.mock_calls.length;
 const commandEnv={MONEY_ATLAS_SETTINGS_PATH:env.MONEY_ATLAS_SETTINGS_PATH,FFMPEG_PATH:fixtureEnv.FFMPEG_PATH};
 // Only the external transport is mocked by the fixture; UI IPC invokes bundled Python.
 await evaluateMain(`(()=>{const e=process.mainModule.require('electron');e.ipcMain.removeHandler('studio:settingsTest');e.ipcMain.handle('studio:settingsTest',(_event,payload={})=>{const r=process.mainModule.require('child_process').spawnSync(${JSON.stringify(python)},['-I','-B',${JSON.stringify(fixture)},'test',String(payload.key_number||0)],{env:{...process.env,...${JSON.stringify(commandEnv)}},cwd:${JSON.stringify(path.join(bundle,'resources/engine'))},windowsHide:true,encoding:'utf8'});if(r.status!==0)throw Error(r.stderr);return JSON.parse(r.stdout);});return true;})()`);
 await wait(()=>js(`!![...document.querySelectorAll('button')].find(b=>b.textContent==='Close Settings'&&!b.disabled)`));await js(`[...document.querySelectorAll('button')].find(b=>b.textContent==='Close Settings').click()`);await js(`[...document.querySelectorAll('button')].find(b=>b.textContent==='Settings').click()`);
 await wait(()=>js(`document.querySelector('[aria-label="Active Gemini key"]')?.textContent.includes('6')`));
 assert(await js(`document.querySelector('[aria-label="Gemini Key 1 status"]').textContent.includes('cooldown') && document.querySelector('[aria-label="Gemini Key 6 status"]').textContent.includes('200 input')`));result.perKeyStatusUsageVisible=true;
 await js(`[...document.querySelectorAll('button')].find(b=>b.textContent==='Test Key 6').click()`);
 await wait(()=>js(`document.querySelector('.settings-panel')?.textContent.includes('Key 6 authenticated')`));result.metadataConnectionButton=true;
 const shot=await renderer.call('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(output,'gemini-settings.png'),Buffer.from(shot.data,'base64'));
 await wait(()=>js(`!![...document.querySelectorAll('button')].find(b=>b.textContent==='Close Settings'&&!b.disabled)`));await js(`[...document.querySelectorAll('button')].find(b=>b.textContent==='Close Settings').click()`);
 const created=await js(`window.api.autoCreate({title:'Gemini offline UI',script:'Original script remains unchanged.'})`);const id=created.project.id;fs.writeFileSync(path.join(output,'project.json'),JSON.stringify(created.project));
 await js('window.__reloadMarker=true');await renderer.call('Page.reload');await wait(()=>js('!window.__reloadMarker && !!document.querySelector(".studio-dashboard")'));
 await wait(()=>js(`!![...document.querySelectorAll('button')].find(b=>b.textContent.includes('Gemini offline UI'))`));await js(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Gemini offline UI')).click()`);
 await wait(()=>js(`!![...document.querySelectorAll('button')].find(b=>b.textContent==='Resume Video')`));
 await evaluateMain(`(()=>{process.mainModule.require('electron').BrowserWindow.getAllWindows()[0].webContents.send('studio:event',{type:'automation',projectId:${JSON.stringify(id)},status:'paused',stage:'Planning scenes',active_ai:{provider:'gemini',model:'gemini-offline-test',base_url:'https://generativelanguage.googleapis.com/v1beta',active_key:6},gemini_interruption:{reason:'Offline shared quota fixture',next_retry:Date.now()/1000+120}});return true;})()`);
 await wait(()=>js(`document.querySelector('[aria-label="Active AI provider"]')?.textContent.includes('API Key 6') && document.querySelector('.automation-panel').textContent.includes('Offline shared quota fixture')`));result.processingStatusVisible=true;
 result.ok=true;result.externalRequests=0;result.paidRequests=0;fs.writeFileSync(path.join(studio,'test-results/latest-gemini-ui.txt'),output);
 }catch(e){result.ok=false;result.error=e.stack||e.message;try{result.dom=await renderer.evaluate('document.body.innerText');}catch{}process.exitCode=1;}
 finally{if(main){try{await evaluateMain(`setTimeout(()=>process.mainModule.require('electron').app.quit(),100);true`);}catch{}}renderer?.close();main?.close();if(child){child.stderr.destroy();child.unref();}fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({output,...result}));}
})();
