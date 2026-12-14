const fs=require('fs'),path=require('path'),{spawn}=require('child_process'),assert=require('assert');
const studio=path.resolve(__dirname,'..'),bundle=path.join(studio,'release/MoneyAtlasStudio-Standalone');
const originalProject='C:/Users/sahil/Videos/MoneyAtlasStudio/MA_b29b3ca5dd87';
const production={project:path.join(studio,'test-results','flow-direct-disposable-'+Date.now(),'MA_b29b3ca5dd87')};
fs.mkdirSync(path.dirname(production.project),{recursive:true});fs.cpSync(originalProject,production.project,{recursive:true,filter:p=>!p.endsWith('.lock')});
const manifest=path.join(production.project,'flow/batch.json');const isolated=JSON.parse(fs.readFileSync(manifest));assert(!fs.existsSync(path.join(production.project,'flow/mcp-state/jobs'))||fs.readdirSync(path.join(production.project,'flow/mcp-state/jobs')).filter(x=>x.endsWith('.json')).length===0);for(const row of isolated.items){assert(['pending','needs_review'].includes(row.status));row.status='pending';row.error=null;}isolated.status='ready';isolated.error=null;fs.writeFileSync(manifest,JSON.stringify(isolated,null,2));
const CDP=require(path.join(bundle,'resources/app/electron/cdp-client.cjs'));
const output=path.join(studio,'test-results','flow-direct-packaged-'+Date.now());fs.mkdirSync(output,{recursive:true});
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
 const jobs=path.join(production.project,'flow/mcp-state/jobs');const before=fs.existsSync(jobs)?fs.readdirSync(jobs).filter(x=>x.endsWith('.json')).length:0;
 const planning=path.join(production.project,'automation/planning');const crypto=require('crypto');const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
 const preserved=fs.readdirSync(planning).filter(x=>x.endsWith('.json')).map(x=>[path.join(planning,x),hash(path.join(planning,x))]);
 let preparationError='';try {await renderer.evaluate(`window.api.flowRun(${JSON.stringify(path.basename(production.project))},true)`,{timeout:180000});}catch(e){preparationError=e.message;}
 const batch=JSON.parse(fs.readFileSync(path.join(production.project,'flow/batch.json')));
 assert.equal(batch.status,'blocked');assert.match(batch.error,/Medium thinking is required/);
 assert.equal(batch.items.length,65);assert(batch.items.every(r=>r.status==='pending'));
 assert.equal(fs.existsSync(jobs)?fs.readdirSync(jobs).filter(x=>x.endsWith('.json')).length:0,before);assert(preserved.every(([p,digest])=>hash(p)===digest));
 result.directModeMediumGatePassed=true;result.promptsPreserved=65;result.geminiRequests=0;result.generationJobsCreated=0;result.errorDisplayed=batch.error;result.ok=true;
 fs.writeFileSync(path.join(studio,'test-results/latest-flow-direct-packaged.txt'),output);
}catch(error){result.ok=false;result.error=error.message;process.exitCode=1;}
finally{if(main){try{await main.evaluate(`setTimeout(()=>process.mainModule.require('electron').app.quit(),100);true`,{awaitPromise:false});}catch{}}fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({output,...result}));renderer?.close();main?.close();if(child){child.stderr.destroy();child.unref();}}})();


