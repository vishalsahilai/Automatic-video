import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {chromium} from 'playwright-core';
import {waitForProjectReady,ensureOnProject} from '../dist/flow/project.js';
import {editableComposer,prepareAgentComposer,composerAttachments} from '../dist/flow/composer-layout.js';
import {sendComposerOnce,attachReference} from '../dist/flow/composer.js';
import {mediaTiles,newTiles,tryDownload} from '../dist/flow/media.js';
const id='11111111-1111-4111-8111-111111111111',url='https://flow.google.com/project/'+id;
const log={info(){},warn(){},error(){},debug(){}};
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});let count=0;
try{
 const page=await browser.newPage();
 await page.route('https://flow.google.com/**',route=>route.fulfill({body:'<div>Project not found.</div>',contentType:'text/html'}));
 const start=Date.now();await assert.rejects(()=>ensureOnProject(page,url,log),error=>error.code==='PROJECT_NOT_FOUND');assert(Date.now()-start<4000);count++;
 await assert.rejects(()=>waitForProjectReady(page,id),error=>error.code==='PROJECT_NOT_FOUND');count++;
 await page.unroute('https://flow.google.com/**');await page.route('https://flow.google.com/**',route=>route.fulfill({body:'<input aria-label="Editable text" value="Fixture"><div role="textbox" aria-label="What do you want to create?" contenteditable="true"></div>',contentType:'text/html'}));
 await page.goto(url);await waitForProjectReady(page,id);count++;
 await page.setContent(`<input aria-label="Search" value="untouched"><div role="textbox" contenteditable="true" aria-label="What do you want to create?"></div><button aria-label="Start generation">arrow_forward</button><button aria-label="Flow agent" onclick="document.querySelector('#settings').hidden=false;document.querySelector('#panel').hidden=false">spark_off</button><button id="settings" aria-label="Agent settings" hidden>Settings</button><button id="panel" aria-label="Use side panel" hidden>Panel</button>`);
 const layout=await prepareAgentComposer(page,false);assert.equal(layout.entryLayout,'inline');assert.equal(await page.getByLabel('Search',{exact:true}).inputValue(),'untouched');count++;
 await page.setContent(`<button aria-label="Agent settings">Settings</button><button aria-label="New session" onclick="window.sessionCount=(window.sessionCount||0)+1">New session</button><div contenteditable="true" role="textbox" aria-label="Describe your goal">draft</div><button aria-label="Start generation">Send</button>`);
 await prepareAgentComposer(page,true);assert.equal((await editableComposer(page).innerText()).trim(),'');assert.equal(await page.evaluate(()=>window.sessionCount),1);count++;
 await page.setContent(`<flow-image-tile><img style="width:100px;height:100px" src="data:image/png;base64,AA=="></flow-image-tile><section><div contenteditable="true"></div><button aria-label="Add ingredients to the prompt box">add</button><img style="width:100px;height:100px" src="data:image/png;base64,AB=="><button aria-label="Start generation">Send</button></section>`);
 assert.equal((await composerAttachments(page)).length,1);count++;
 await page.setContent(`<div contenteditable="true">Some long prompt that should submit once</div><button aria-label="Start generation" onclick="window.sent=(window.sent||0)+1;this.disabled=true">Send</button>`);
 await sendComposerOnce(page);assert.equal(await page.evaluate(()=>window.sent),1);await assert.rejects(()=>sendComposerOnce(page),error=>error.code==='SEND_FAILED');assert.equal(await page.evaluate(()=>window.sent),1);count++;
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'flow-ui-fixture-')),ref=path.join(dir,'reference.png');fs.writeFileSync(ref,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4X8AAAAASUVORK5CYII=','base64'));
 await page.setContent(`<button aria-label="Add ingredients to the prompt box" onclick="document.querySelector('#upload').hidden=false">add</button><button id="upload" hidden onclick="document.querySelector('input').click()">Upload media</button><input type="file" hidden onchange="document.querySelector('#rights').hidden=false"><div id="rights" hidden><h2>Rights to use this image</h2><button onclick="window.agreed=true">I agree</button></div><button hidden>Add to prompt</button>`);
 let detached=0;const ctx={config:{stateDir:dir},log,session:{async detachForManualReview(){detached++;}}};
 await assert.rejects(()=>attachReference(ctx,page,ref,1),error=>error.code==='REFERENCE_NOT_ATTACHED'&&error.details.requires_user_action===true);
 assert.equal(detached,1);assert.equal(await page.evaluate(()=>window.agreed),undefined);count++;
 const hashed='a'.repeat(64)+'.png',hashFile=path.join(dir,hashed);fs.copyFileSync(ref,hashFile);
 await page.setContent(`<form id="composer"><div contenteditable="true" role="textbox" aria-label="Describe your goal"></div><button type="button" aria-label="Add ingredients to the prompt box" onclick="document.querySelector('#picker').hidden=false">Add</button><button type="button" aria-label="Start generation">Send</button></form><aside id="picker" hidden><button type="button" onclick="window.uploads=(window.uploads||0)+1">Upload media</button><button type="button" role="option" aria-selected="false" onclick="this.setAttribute('aria-selected','true');document.querySelector('#confirm').disabled=false"><span>${hashed}</span><span>Image</span></button><button id="confirm" disabled onclick="document.querySelector('#composer').insertAdjacentHTML('beforeend','<img style=&quot;width:100px;height:100px&quot; src=&quot;data:image/png;base64,AA==&quot;>');document.querySelector('#picker').hidden=true">Add to prompt</button></aside>`);
 assert(await attachReference(ctx,page,hashFile,1));assert.equal(await page.evaluate(()=>window.uploads||0),0);count++;
 // Flow may already have attached the reference; no picker or optional button exists.
 const attached=`<img style="width:100px;height:100px" src="data:image/png;base64,AA==">`;
 const composer=`<form id="composer"><div contenteditable="true" role="textbox"></div><button type="button" aria-label="Add ingredients to the prompt box" onclick="document.querySelector('#picker').hidden=false">Add</button><button type="button" aria-label="Start generation">Send</button></form>`;
 await page.setContent(composer);await page.locator('#composer').evaluate((el,html)=>el.insertAdjacentHTML('beforeend',html),attached);
 assert(await attachReference(ctx,page,ref,1));assert.equal(await page.locator('img').count(),1);count++;
 // Current existing-asset selection auto-attaches and removes Add to prompt.
 await page.setContent(composer+`<aside id="picker" hidden><button>Upload media</button><button type="button" role="option" onclick="document.querySelector('#composer').insertAdjacentHTML('beforeend',window.image);this.parentElement.remove()"><span>${hashed}</span></button></aside>`);
 await page.evaluate(html=>{window.image=html;},attached);let t=Date.now();
 assert(await attachReference(ctx,page,hashFile,1));assert(Date.now()-t<4000);count++;
 // Upload completion can attach directly without ever rendering Add to prompt.
 await page.setContent(composer+`<aside id="picker" hidden><button type="button" onclick="document.querySelector('input').click()">Upload media</button><input type="file" hidden onchange="document.querySelector('#composer').insertAdjacentHTML('beforeend',window.image);this.parentElement.remove()"></aside>`);
 await page.evaluate(html=>{window.image=html;},attached);t=Date.now();
 assert(await attachReference(ctx,page,ref,1));assert(Date.now()-t<4000);count++;
 await page.setContent('<flow-grid-tile-container aria-label="Generated scene"><flow-image-tile><img data-media-id="11111111-1111-4111-8111-111111111111" src="https://flow.google.com/asb/ABCDEFGHIJKLMNOPQRSTUVWX"></flow-image-tile></flow-grid-tile-container>');
 const tiles=await mediaTiles(page);assert.equal(tiles.length,1);assert.equal(tiles[0].uuid,'11111111-1111-4111-8111-111111111111');assert.equal(newTiles(tiles,{baseline_tiles:0,baseline_ids:[]}).length,1);count++;
 const bytes=fs.readFileSync(ref),download=await tryDownload({request:{async get(){return {headers:()=>({'content-type':'image/png'}),ok:()=>true,body:async()=>bytes};}}},'http://offline.invalid/fixture','image',dir,'mock-scene-001');
 assert.equal(download.outcome,'ok');assert(fs.readFileSync(download.file.path).equals(bytes));count++;
 console.log(`Flow UI recovery: ${count} offline browser checks passed; zero Google requests or generations.`);
}finally{await browser.close();}
