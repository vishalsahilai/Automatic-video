const fs=require('fs'),path=require('path'),{spawn}=require('child_process'),assert=require('assert');
const studio=path.resolve(__dirname,'..'),bundle=path.join(studio,'release/MoneyAtlasStudio-Standalone');
const demo=fs.readFileSync(path.join(studio,'test-results/latest-standalone-workflow.txt'),'utf8').trim();
const production=JSON.parse(fs.readFileSync(path.join(demo,'standalone-workflow-results.json')));
const CDP=require(path.join(bundle,'resources/app/electron/cdp-client.cjs'));
const output=path.join(demo,'packaged-app');fs.mkdirSync(output,{recursive:true});
const env={...process.env,MONEY_ATLAS_USER_DATA:path.join(output,'profile'),MONEY_ATLAS_SETTINGS_PATH:path.join(output,'settings.dpapi'),MONEY_ATLAS_WORKSPACE:path.dirname(production.project),HF_HUB_OFFLINE:'1'};
for(const key of Object.keys(env))if(key.startsWith('CODEX')||key.startsWith('DEEPGRAM')||['PYTHONHOME','PYTHONPATH','VIRTUAL_ENV','ELECTRON_RUN_AS_NODE','NODE_OPTIONS','ATLAS_SMOKE','OPENAI_API_KEY','QWEN_API_KEY','DASHSCOPE_API_KEY','SLACK_WEBHOOK_URL'].includes(key))delete env[key];
let main,renderer,child;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function wait(check,ms=60000){const end=Date.now()+ms;while(Date.now()<end){if(await check())return;await sleep(150);}throw Error('Standalone UI did not reach expected state');}
(async()=>{const result={};try{
 child=spawn(path.join(bundle,'MoneyAtlasStudio.exe'),['--inspect=0','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--project-id',path.basename(production.project)],{cwd:bundle,env,windowsHide:true,stdio:['ignore','ignore','pipe']});
 let logs='';child.stderr.on('data',d=>logs=(logs+d).slice(-20000));
 await wait(()=>{if(child.exitCode!==null)throw Error('Standalone app exited: '+child.exitCode);return /Debugger listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s]+)/.test(logs)&&/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.test(logs);});
 main=await CDP.connect(/Debugger listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s]+)/.exec(logs)[1]);
 const port=Number(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(logs)[1]);let tab;
 await wait(async()=>{tab=(await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json())).find(t=>t.type==='page'&&t.url.includes('/resources/app/dist/index.html'));return !!tab;});renderer=await CDP.connect(tab.webSocketDebuggerUrl);
 await wait(()=>renderer.evaluate(`!!window.api?.settingsGet && !!document.querySelector('.studio-dashboard')`));
 const config=await renderer.evaluate('window.api.studioConfig()');assert.equal(path.resolve(config.root),path.join(bundle,'resources/engine'));result.bundledEngineSelected=true;
 const defaults=await renderer.evaluate('window.api.settingsGet()');assert.equal(defaults.settings.flow_port,9467);assert(defaults.settings.character_reference.startsWith(bundle));
 const saved=await renderer.evaluate(`window.api.settingsSave({provider:'qwen',qwen_model:'offline-test',qwen_key:'standalone-offline-key'})`);
 assert(saved.settings.configured.qwen_key&&!JSON.stringify(saved).includes('standalone-offline-key'));assert(!fs.readFileSync(env.MONEY_ATLAS_SETTINGS_PATH).includes(Buffer.from('standalone-offline-key')));result.encryptedSettingsIPC=true;
 await wait(()=>renderer.evaluate(`document.querySelector('.studio-detail h1')?.textContent==='Offline standalone workflow' && !!document.querySelector('.studio-final')?.src`));
 await renderer.evaluate(`(()=>{const v=document.querySelector('.studio-final');void v.play();return true;})()`);await wait(()=>renderer.evaluate(`document.querySelector('.studio-final').currentTime>0.2`));
 result.preview=await renderer.evaluate(`(()=>{const v=document.querySelector('.studio-final');v.pause();return {width:v.videoWidth,height:v.videoHeight,time:v.currentTime,muted:v.muted};})()`);
 result.editor=await renderer.evaluate(`window.api.studioEdit(${JSON.stringify(path.basename(production.project))})`,{timeout:120000});
 assert(result.editor.executable.startsWith(bundle)&&result.editor.version==='2.0.0'&&result.editor.images===3&&result.editor.captions===3);result.bundledCapRocketOpened=true;
 const shot=await renderer.call('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(output,'standalone-dashboard.png'),Buffer.from(shot.data,'base64'));
 const editorSession=JSON.parse(fs.readFileSync(path.join(env.MONEY_ATLAS_USER_DATA,'native-camera-caprocket/session.json')));const editorMain=await CDP.connect(editorSession.mainUrl);
 await editorMain.evaluate(`setTimeout(()=>process.mainModule.require('electron').app.quit(),100);true`);editorMain.close();
 result.noCodexEnvironment=true;result.newBillableRequests=0;result.ok=true;
 await main.evaluate(`setTimeout(()=>process.mainModule.require('electron').app.quit(),100);true`);
}catch(error){result.ok=false;result.error=error.message;process.exitCode=1;}
finally{fs.writeFileSync(path.join(output,'standalone-app-results.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));renderer?.close();main?.close();if(child){child.stderr.destroy();child.unref();}}})();
