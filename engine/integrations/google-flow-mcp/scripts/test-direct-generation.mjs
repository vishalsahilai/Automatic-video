import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {ensureDirectComposer,configureDirectImage} from '../dist/flow/direct.js';
import {generateMedia} from '../dist/flow/composer.js';
import {JobStore} from '../dist/flow/jobs.js';

const url='https://flow.google.com/project/11111111-1111-4111-8111-111111111111';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'flow-direct-test-'));
const log={info(){},warn(){},debug(){},error(){}};
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
let passed=0;
function fixture({agent=false,medium=true,cost=0}={}) {
 return `<input aria-label="Editable text" value="Test project"><section id="composer"><div role="textbox" contenteditable="true" aria-label="What do you want to create?"></div><button type="button" aria-label="Add ingredients to the prompt box">add</button><button aria-label="Flow agent" aria-pressed="${agent}" onclick="window.toggles=(window.toggles||0)+1;this.setAttribute('aria-pressed','false');this.textContent='spark_off'">${agent?'spark':'spark_off'}</button><button aria-label="Settings trigger" onclick="document.querySelector('#settings').hidden=!document.querySelector('#settings').hidden">settings</button><button aria-label="Start generation" onclick="window.sent=(window.sent||0)+1;fetch('/mock-submit',{method:'POST',body:JSON.stringify({prompt:document.querySelector('[contenteditable]').innerText})});document.querySelector('[contenteditable]').innerText='';window.output?.()">arrow_forward</button></section><aside id="settings" hidden><button role="radio" aria-checked="false" onclick="this.setAttribute('aria-checked','true')">image\nImage</button><button id="aspect" aria-label="Aspect ratio: 1:1" onclick="document.querySelector('#ratio').hidden=false">1:1</button><button id="ratio" hidden role="menuitemradio" onclick="document.getElementById('aspect').setAttribute('aria-label','Aspect ratio: 16:9');this.hidden=true">16:9</button><button id="model-trigger" aria-label="Select model family" onclick="document.querySelector('#model').hidden=false">Nano Banana 3</button><button id="model" hidden role="menuitem" onclick="document.getElementById('model-trigger').textContent='Nano Banana 2.1';this.hidden=true">🍌 Nano Banana 2.1</button><button role="radio" aria-checked="false" onclick="this.setAttribute('aria-checked','true')">x1</button>${medium?'<button aria-label="Thinking level: Medium">Medium</button>':'<div>Thinking level</div><div>Available on paid plans</div>'}<span>Generating will use\n ${cost} credits</span></aside><script>document.addEventListener('keydown',e=>{if(e.key==='Escape')document.querySelector('#settings').hidden=true;});</script>`;
}
try {
 const page=await browser.newPage();
 await page.route('https://flow.google.com/**',r=>r.fulfill({contentType:'text/html',body:fixture()}));await page.goto(url);
 await ensureDirectComposer(page);assert.equal(await page.evaluate(()=>window.toggles||0),0);passed++;
 await page.setContent(fixture({agent:true}));await ensureDirectComposer(page);assert.equal(await page.evaluate(()=>window.toggles),1);passed++;
 let settings=await configureDirectImage(page,'Nano Banana 2.1','16:9',1);assert.equal(settings.generation_allowed,true);assert.equal(settings.thinking_level,'Medium');passed++;
 await page.setContent(fixture().replace('<button aria-label="Thinking level: Medium">Medium</button>',`<button id="thinking" aria-label="Thinking level: Low" onclick="document.getElementById('medium').hidden=false">Low</button><button id="medium" role="option" hidden onclick="document.getElementById('thinking').innerText='Medium';this.hidden=true">Medium</button>`));
 await ensureDirectComposer(page);settings=await configureDirectImage(page,'Nano Banana 2.1','16:9',1);assert.equal(settings.thinking_level,'Medium');assert.equal(settings.generation_allowed,true);passed++;
 await page.setContent(fixture({medium:false}));await ensureDirectComposer(page);settings=await configureDirectImage(page,'Nano Banana 2.1','16:9',1);assert.equal(settings.generation_allowed,true);assert.equal(settings.thinking_level,'default');passed++;
 await page.setContent(fixture().replace('<button aria-label="Thinking level: Medium">Medium</button>','<button aria-label="Thinking level: Low">Low</button>'));await ensureDirectComposer(page);settings=await configureDirectImage(page,'Nano Banana 2.1','16:9',1);assert.equal(settings.generation_allowed,true);assert.equal(settings.thinking_level,'default');passed++;
 await page.setContent(fixture().replace('<button aria-label="Thinking level: Medium">Medium</button>','<button disabled aria-label="Thinking level: Medium">Medium</button>'));await ensureDirectComposer(page);settings=await configureDirectImage(page,'Nano Banana 2.1','16:9',1);assert.equal(settings.generation_allowed,true);assert.equal(settings.thinking_level,'default');passed++;
 await page.setContent(fixture({cost:5}));await ensureDirectComposer(page);settings=await configureDirectImage(page,'Nano Banana 2.1','16:9',1);assert.equal(settings.generation_allowed,false);passed++;
 const ctx={log,config:{stateDir:root,pollIntervalMs:1,generationTimeoutMs:10000},jobs:new JobStore(path.join(root,'jobs')),session:{ensureConnected:async()=>page,getContext:()=>({request:{get:async()=>({ok:()=>true,headers:()=>({'content-type':'image/png'}),body:async()=>Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4X8AAAAASUVORK5CYII=','base64')})}})}};
 const prompt='Exact saved scene prompt. No Agent instructions or tracking suffix.';
 const args={kind:'image',prompt,model:'nano-banana-2',ratio:'16:9',count:1,referenceImages:[],projectUrl:url,outputDir:path.join(root,'downloads'),autoConfirm:false,resume:false,editMode:false};
 await page.setContent(fixture());let result=await generateMedia(ctx,args);assert.equal(result.generation_mode,'direct');assert.equal(result.prompt,prompt);assert.equal(await page.locator('[contenteditable]').innerText(),prompt);assert.equal(ctx.jobs.list().length,0);assert.equal(await page.evaluate(()=>window.sent||0),0);passed++;
 const referenceName='b'.repeat(64)+'.png',reference=path.join(root,referenceName);fs.writeFileSync(reference,'existing-project-reference-fixture');
 await page.setContent(fixture().replace('aria-label="Add ingredients to the prompt box"','onclick="document.getElementById(\'picker\').hidden=false" aria-label="Add ingredients to the prompt box"')+`<aside id="picker" hidden><button>Upload media</button><button role="option" aria-selected="false" onclick="document.getElementById('composer').insertAdjacentHTML('beforeend',window.referenceHtml);this.parentElement.remove()"><span>${referenceName}</span></button></aside>`);
 await page.evaluate(()=>{window.referenceHtml='<img style="width:100px;height:100px" src="data:image/png;base64,AA==">';});
 result=await generateMedia(ctx,{...args,referenceImages:[reference]});assert.equal(result.references_attached,1);assert.equal(result.generation_mode,'direct');assert.equal(await page.locator('[contenteditable]').innerText(),prompt);assert.equal(await page.evaluate(()=>window.sent||0),0);passed++;
 await page.setContent(fixture({medium:false}));result=await generateMedia(ctx,args);assert.equal(result.thinking_level,'default');assert.equal(result.generation_allowed,true);assert.equal(ctx.jobs.list().length,0);assert.equal(await page.evaluate(()=>window.sent||0),0);passed++;
 await page.setContent(fixture());await page.evaluate(()=>{window.output=()=>document.body.insertAdjacentHTML('afterbegin','<flow-grid-tile-container aria-label="Generated scene"><flow-image-tile><img data-media-id="22222222-2222-4222-8222-222222222222" src="https://flow.google.com/asb/ABCDEFGHIJKLMNOPQRSTUVWX"></flow-image-tile></flow-grid-tile-container>');});
 result=await generateMedia(ctx,{...args,autoConfirm:true});assert.equal(result.status,'completed');assert.equal(await page.evaluate(()=>window.sent),1);assert.equal(result.files.length,1);assert(fs.existsSync(result.files[0]));assert.equal(ctx.jobs.get(result.job_id).generation_mode,'direct');passed++;
 const recovered=await generateMedia(ctx,{...args,autoConfirm:true,resume:true,jobId:result.job_id});assert.deepEqual(recovered.files,result.files);assert.equal(await page.evaluate(()=>window.sent),1);passed++;
 const deduped=await generateMedia(ctx,{...args,autoConfirm:true});assert.deepEqual(deduped.files,result.files);assert.equal(await page.evaluate(()=>window.sent),1);passed++;
 // Interrupted direct requests observe outputs without creating sessions or clicking Send.
 const pending=ctx.jobs.create({generation_mode:'direct',request_id:'persisted',kind:'image',phase:'sent',project_url:url,output_dir:path.join(root,'recovery'),prompt,model:'Nano Banana 2.1',ratio:'16:9',references_attached:0,baseline_tiles:0,baseline_ids:[]});
 result=await generateMedia(ctx,{...args,outputDir:pending.output_dir,autoConfirm:true,resume:true,jobId:pending.job_id});assert.equal(result.status,'completed');assert.equal(await page.evaluate(()=>window.sent),1);passed++;
 const legacy=ctx.jobs.create({request_id:'old-agent',kind:'image',phase:'sent',project_url:url,output_dir:path.join(root,'legacy'),prompt,model:'Nano Banana 2.1',baseline_tiles:0});
 await assert.rejects(()=>generateMedia(ctx,{...args,resume:true,jobId:legacy.job_id}),e=>/older image request used Agent Mode/.test(e.message));assert.equal(await page.evaluate(()=>window.sent),1);passed++;
 await page.setContent(fixture()+`<flow-grid-tile-container aria-label="${prompt}"><flow-image-tile><flow-error-tile><div class="error-message-text">We noticed some unusual activity.</div><span>You have not been charged for this generation.</span></flow-error-tile></flow-image-tile></flow-grid-tile-container>`);
 await page.evaluate(()=>{window.sent=0;});
 await assert.rejects(()=>generateMedia(ctx,args),e=>e.code==='POLICY_BLOCKED'&&e.details.not_charged===true);assert.equal(await page.evaluate(()=>window.sent||0),0);passed++;
 console.log(`Direct Generation: ${passed} offline browser checks passed; zero Google requests or credits.`);
}finally {await browser.close();}



