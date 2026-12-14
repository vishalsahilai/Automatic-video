const fs=require('fs'),path=require('path'),assert=require('assert'),{spawn}=require('child_process');
const root=path.resolve(__dirname,'..'),bundle=process.env.MONEY_ATLAS_TEST_BUNDLE||path.join(root,'studio/release/MoneyAtlasStudio-Standalone');
const CDP=require(path.join(bundle,'resources/app/electron/cdp-client.cjs'));
const out=path.join(root,'test-results','gflow-standalone-'+Date.now());fs.mkdirSync(out,{recursive:true});
const env={...process.env,MONEY_ATLAS_USER_DATA:path.join(out,'app-data'),MONEY_ATLAS_SETTINGS_PATH:path.join(out,'settings.dpapi'),MONEY_ATLAS_WORKSPACE:path.join(out,'workspace'),HF_HUB_OFFLINE:'1'};
for(const key of Object.keys(env))if(key.startsWith('CODEX')||/^(OPENAI|QWEN|GEMINI|DEEPGRAM|SLACK|GFLOW|FLOW_CLI)/.test(key)||['PYTHONHOME','PYTHONPATH','VIRTUAL_ENV','ELECTRON_RUN_AS_NODE','NODE_OPTIONS'].includes(key))delete env[key];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function wait(check,timeout=60000){const end=Date.now()+timeout;while(Date.now()<end){if(await check())return;await sleep(150);}throw Error('Standalone did not reach expected state.');}
let main,renderer,child;
(async()=>{const result={};try{
 child=spawn(path.join(bundle,'MoneyAtlasStudio.exe'),['--inspect=0','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1'],{cwd:bundle,env,windowsHide:true,stdio:['ignore','ignore','pipe']});
 let logs='';child.stderr.on('data',d=>logs=(logs+d).slice(-20000));
 await wait(()=>{if(child.exitCode!==null)throw Error('Application exited unexpectedly');return /Debugger listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s]+)/.test(logs)&&/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.test(logs);});
 main=await CDP.connect(/Debugger listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s]+)/.exec(logs)[1]);const port=Number(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(logs)[1]);let tab;
 await wait(async()=>{tab=(await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json())).find(t=>t.type==='page'&&t.url.includes('/resources/app/dist/index.html'));return !!tab;});renderer=await CDP.connect(tab.webSocketDebuggerUrl);
 await wait(()=>renderer.evaluate('!!window.api?.gflowHealth && !!document.querySelector(".studio-dashboard")'));
 const config=await renderer.evaluate('window.api.studioConfig()');assert.equal(path.resolve(config.root),path.join(bundle,'resources/engine'));result.bundledEngine=true;
 await wait(()=>renderer.evaluate(`Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='Settings'&&!b.disabled)`));
 await renderer.evaluate(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Settings').click()`);
 await wait(()=>renderer.evaluate(`!!document.querySelector('[aria-label="Image provider"]')`));
 assert(await renderer.evaluate(`!document.querySelector('select[aria-label="Image provider"]') && document.querySelector('[aria-label="Image provider"]').textContent.includes('gflow-cli') && !window.api.flowLogin && !!window.api.gflowUpdates && !document.querySelector('[aria-label="Flow browser port"]')`));result.exclusiveProvider=true;
 const settings={provider:'openai',openai_key:'offline-test-not-a-real-key',openai_model:'offline-model',deepgram_key:'offline-test-not-a-real-key',flow_project_url:'https://flow.google.com/project/offline-test',gflow_home:path.join(out,'provider-data'),character_reference:''};
 await renderer.evaluate(`window.api.settingsSave(${JSON.stringify(settings)})`);
 const health=await renderer.evaluate('window.api.gflowHealth()',{timeout:180000});assert.equal(health.gflow.version,'0.118.0');assert.equal(health.gflow.authenticated,false);assert.equal(health.gflow.generation_enabled,false);assert.equal(health.gflow.zero_credit_guard,true);result.zeroCreditGuard=true;result.authOnly=health.gflow.message;
 if(process.env.MONEY_ATLAS_TEST_RELEASE_CHECK==='1'){const update=await renderer.evaluate('window.api.gflowUpdates()',{timeout:45000});assert.equal(update.updates.auto_installed,false);assert.equal(update.updates.current,'0.118.0');result.releaseCheck=update.updates;}
 const created=await renderer.evaluate(`window.api.autoCreate({title:'Offline gflow integration',script:'Exact saved source words. Another sentence.',character_reference:''})`);const id=created.project.id;
 let error='';try{await renderer.evaluate(`window.api.autoRun(${JSON.stringify(id)})`,{timeout:60000});}catch(e){error=e.message;}
 assert.match(error,/POLICY_BLOCKED.*disabled/);const p=path.join(env.MONEY_ATLAS_WORKSPACE,id);assert.equal(fs.readFileSync(path.join(p,'input/script.txt'),'utf8'),'Exact saved source words. Another sentence.');assert(!fs.existsSync(path.join(p,'automation/planning')));assert(!fs.existsSync(path.join(p,'flow/gflow-jobs')));
 assert(!fs.readFileSync(env.MONEY_ATLAS_SETTINGS_PATH).includes(Buffer.from('offline-test-not-a-real-key')));
 result.optionalCharacter=true;result.generationBlockedBeforePlanning=true;result.generationRequests=0;result.aiRequests=0;result.encryptedSettings=true;result.noCodexEnvironment=true;result.ok=true;
}catch(e){result.ok=false;result.error=e.message;process.exitCode=1;if(renderer){try{result.visibleText=await renderer.evaluate('document.body.innerText.slice(0,2500)');result.settingsProbe=await renderer.evaluate('window.api.settingsGet()');}catch(probe){result.probeError=probe.message;}}}
finally{if(main){try{await main.evaluate(`setTimeout(()=>process.mainModule.require('electron').app.quit(),100);true`,{awaitPromise:false});}catch{}}fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(result,null,2));fs.writeFileSync(path.join(root,'test-results/latest-gflow-standalone.txt'),out);console.log(JSON.stringify({out,...result}));renderer?.close();main?.close();if(child){child.stderr.destroy();child.unref();}}})();
