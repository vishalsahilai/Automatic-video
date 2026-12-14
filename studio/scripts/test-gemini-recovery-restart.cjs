const fs=require('fs'),path=require('path'),{spawn}=require('child_process'),assert=require('assert');
const studio=path.resolve(__dirname,'..'),bundle=path.join(studio,'release/MoneyAtlasStudio-Standalone');
const output=fs.readFileSync(path.join(studio,'test-results/latest-gemini-recovery-ui.txt'),'utf8').trim();const project=JSON.parse(fs.readFileSync(path.join(output,'project.json')));
const CDP=require(path.join(bundle,'resources/app/electron/cdp-client.cjs'));
const env={...process.env,MONEY_ATLAS_USER_DATA:path.join(output,'profile'),MONEY_ATLAS_SETTINGS_PATH:path.join(output,'settings.dpapi'),MONEY_ATLAS_WORKSPACE:path.join(output,'workspace')};delete env.ELECTRON_RUN_AS_NODE;
let child,main,renderer;const result={};
const wait=async fn=>{const end=Date.now()+30000;while(Date.now()<end){if(await fn())return;await new Promise(r=>setTimeout(r,100));}throw Error('UI timeout');};
(async()=>{try{
 child=spawn(path.join(bundle,'MoneyAtlasStudio.exe'),['--inspect=0','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--project-id',project.id],{cwd:bundle,env,windowsHide:true,stdio:['ignore','ignore','pipe']});
 let logs='';child.stderr.on('data',d=>logs+=d);await wait(()=>/Debugger listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s]+)/.test(logs)&&/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.test(logs));
 main=await CDP.connect(/Debugger listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s]+)/.exec(logs)[1]);
 const port=Number(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(logs)[1]);let tab;
 await wait(async()=>{tab=(await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json())).find(t=>t.type==='page'&&t.url.includes('/resources/app/dist/index.html'));return !!tab;});renderer=await CDP.connect(tab.webSocketDebuggerUrl);
 const js=code=>renderer.evaluate(code);
 await wait(()=>js(`!!window.api?.settingsGet && document.querySelector('.studio-detail h1')?.textContent==='Gemini offline UI'`));
 const saved=await js('window.api.settingsGet()');assert.equal(saved.settings.provider,'gemini');assert.equal(saved.settings.gemini_model,'gemini-offline-test');
 assert.equal(saved.settings.gemini_status.active_key,6);assert(saved.settings.gemini_status.keys[0].cooldown_until>Date.now()/1000);result.cooldownsRestored=true;
 const listed=await js('window.api.studioList()');const restored=listed.projects.find(p=>p.id===project.id);
 assert.equal(restored.character_reference,project.character_reference);assert(fs.existsSync(restored.character_reference));
 await wait(()=>js(`!!document.querySelector('img[alt="Selected character reference"]')?.naturalWidth`));
 assert.equal((await js(`window.api.autoStatus(${JSON.stringify(project.id)})`)).automation.status,'paused');
 result.ok=true;result.realExecutableRestart=true;result.referenceRestored=true;result.providerRestored=true;result.paidRequests=0;
 }catch(e){result.ok=false;result.error=e.message;process.exitCode=1;}
 finally{if(main){try{await main.evaluate(`setTimeout(()=>process.mainModule.require('electron').app.quit(),100);true`);}catch{}}renderer?.close();main?.close();if(child){child.stderr.destroy();child.unref();}fs.writeFileSync(path.join(output,'restart-results.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));}
})();
