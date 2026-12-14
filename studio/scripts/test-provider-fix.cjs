const fs=require('fs'),path=require('path'),{spawn}=require('child_process'),assert=require('assert');
const studio=path.resolve(__dirname,'..'),bundle=path.join(studio,'release/MoneyAtlasStudio-Standalone');
const output=path.join(studio,'test-results','ai-provider-fix-'+Date.now());fs.mkdirSync(output,{recursive:true});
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
 const js=code=>renderer.evaluate(code);
 await wait(()=>js(`!!window.api?.settingsTest&&!![...document.querySelectorAll('button')].find(b=>b.textContent==='Settings'&&!b.disabled)`));
 // Stub only external connectivity response; save/load encryption and IPC remain real.
 await main.evaluate(`(()=>{const e=process.mainModule.require('electron');global.testCalls=0;e.ipcMain.removeHandler('studio:settingsTest');e.ipcMain.handle('studio:settingsTest',()=>{global.testCalls++;return {connection:{provider:'qwen',model:'offline-qwen',base_url:'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',message:'Offline authenticated model-list fixture; no generation submitted.'}};});return true;})()`);
 await js(`window.api.settingsSave({provider:'qwen',qwen_model:'offline-qwen',qwen_key:'offline-ui-key'})`);
 await js(`[...document.querySelectorAll('button')].find(b=>b.textContent==='Settings').click()`);
 await wait(()=>js(`!!document.querySelector('[aria-label="Qwen model"]')`));
 assert(await js(`document.querySelector('.settings-panel').textContent.includes('API Usage') && !!document.querySelector('[aria-label="Per-video input token budget"]')`));result.usageSettingsVisible=true;
 await js(`[...document.querySelectorAll('button')].find(b=>b.textContent==='Test API Connection').click()`);
 await wait(()=>js(`document.querySelector('.settings-panel')?.textContent.includes('Offline authenticated model-list fixture')`));
 assert.equal(await main.evaluate('global.testCalls'),1);assert.equal(await js(`document.querySelector('[aria-label="Qwen API key"]').value`),'');result.connectionButtonSavesAndTests=true;
 await wait(()=>js(`!![...document.querySelectorAll('button')].find(b=>b.textContent==='Close Settings'&&!b.disabled)`));await js(`[...document.querySelectorAll('button')].find(b=>b.textContent==='Close Settings').click()`);
 const custom=path.join(bundle,'resources/engine/assets/alex-reference.png');
 const fallback=(await js('window.api.settingsGet()')).settings.character_reference;
 const chosen=fs.existsSync(custom)?custom:fallback;
 await main.evaluate(`(()=>{const e=process.mainModule.require('electron');e.ipcMain.removeHandler('studio:characterPick');e.ipcMain.handle('studio:characterPick',()=>${JSON.stringify(chosen)});return true;})()`);
 await wait(()=>js(`!!document.querySelector('img[alt="Selected character reference"]')?.naturalWidth`));
 await js(`[...document.querySelectorAll('button')].find(b=>b.textContent==='Remove Character Image').click()`);
 assert(await js(`!document.querySelector('img[alt="Selected character reference"]')`));
 await js('window.__reloadMarker=true');await renderer.call('Page.reload');await wait(()=>js('!window.__reloadMarker && !!document.querySelector(".studio-dashboard")')); await wait(()=>js(`!![...document.querySelectorAll('button')].find(b=>b.textContent==='Upload Character Image'&&!b.disabled)`));
 assert(await js(`!document.querySelector('img[alt="Selected character reference"]')`));result.removalRetainedOnReload=true;
 await js(`[...document.querySelectorAll('button')].find(b=>b.textContent==='Upload Character Image').click()`);
 await wait(()=>js(`!!document.querySelector('img[alt="Selected character reference"]')?.naturalWidth`));
 await js(`[...document.querySelectorAll('button')].find(b=>b.textContent==='Replace Character Image').click()`);
 await wait(()=>js(`document.querySelector('[aria-label="Project character reference"]').textContent.includes(${JSON.stringify(chosen)})`));result.uploadReplacePreview=true;
 const created=await js(`window.api.autoCreate({title:'Offline provider display',script:'Original script preserved.',character_reference:${JSON.stringify(chosen)}})`);const id=created.project.id;
 assert(created.project.character_reference.startsWith(path.join(output,'workspace',id)));
 assert(fs.readFileSync(created.project.character_reference).equals(fs.readFileSync(chosen)));result.referenceCopiedToProject=true;
 fs.writeFileSync(path.join(output,'project.json'),JSON.stringify(created.project));
 await js(`window.api.studioList()`); // Refresh actual UI with reload to load new disposable project.
 await js('window.__reloadMarker=true');await renderer.call('Page.reload');await wait(()=>js('!window.__reloadMarker && !!document.querySelector(".studio-dashboard")')); await wait(()=>js(`!!document.querySelector('.studio-dashboard')`));
 await wait(()=>js(`!![...document.querySelectorAll('button')].find(b=>b.textContent.includes('Offline provider display'))`));
 await js(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Offline provider display')).click()`);
 await wait(()=>js(`!![...document.querySelectorAll('button')].find(b=>b.textContent==='Resume Video')`));
 await wait(()=>js(`!!document.querySelector('img[alt="Selected character reference"]')?.naturalWidth`));result.savedProjectReferencePreview=true;
 await main.evaluate(`(()=>{process.mainModule.require('electron').BrowserWindow.getAllWindows()[0].webContents.send('studio:event',{type:'automation',projectId:${JSON.stringify(id)},status:'running',stage:'Planning scenes',api_usage:{input_tokens:100,output_tokens:20,cached_input_tokens:40,requests:1,cost_complete:true,estimated_usd:0.00026},active_ai:{provider:'qwen',model:'offline-qwen',base_url:'https://dashscope-intl.aliyuncs.com/compatible-mode/v1'}});return true;})()`);
 await wait(()=>js(`document.querySelector('[aria-label="Active AI provider"]')?.textContent.includes('qwen · offline-qwen')`));result.activeProviderVisible=true;assert(await js(`document.querySelector('[aria-label="Video API usage"]').textContent.includes('100 input')`));result.usageVisible=true;
 result.ok=true;result.paidRequests=0;fs.writeFileSync(path.join(studio,'test-results/latest-provider-fix.txt'),output);
 }catch(e){result.ok=false;result.error=e.message;try{result.dom=await renderer.evaluate('document.body.innerText');result.images=await renderer.evaluate("[...document.images].map(i=>({src:i.src.slice(0,80),width:i.naturalWidth}))");}catch{}process.exitCode=1;}
 finally{if(main){try{await main.evaluate(`setTimeout(()=>process.mainModule.require('electron').app.quit(),100);true`);}catch{}}renderer?.close();main?.close();if(child){child.stderr.destroy();child.unref();}fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({output,...result}));}
})();
