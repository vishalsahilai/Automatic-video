import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {agentReply} from '../dist/flow/composer.js';
import {restoreTrackedSession,requestMarker} from '../dist/flow/tracking.js';
const prompt='Shared prefix '+ 'x'.repeat(100)+' NIGHT SCENE '+ 'y'.repeat(100)+' Shared ending '+requestMarker('request-001');
const other=prompt.replace('NIGHT SCENE','CAFE SCENE').replace('request-001','request-other');
assert.equal(agentReply(other+'\nSomething went wrong\nthumb_up',prompt),undefined);
assert.equal(agentReply(prompt+'\nSomething went wrong\nthumb_up',prompt),'Something went wrong');
assert.equal(agentReply(prompt.replaceAll(' ','\n')+'\nGenerated\nthumb_up',prompt),'Generated');
await assert.rejects(()=>restoreTrackedSession({}, {prompt,job_id:'old'}),/Legacy job/);
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
try{
 const page=await browser.newPage();
 await page.setContent(`<button aria-label="Open session history" onclick="document.querySelector('#history').hidden=false">History</button><div id="history" hidden><button onclick="document.querySelector('#turn').textContent=${JSON.stringify(prompt).replaceAll('"','&quot;')}">Alex night</button></div><div id="turn">${other}</div>`);
 await restoreTrackedSession(page,{request_id:'request-001',agent_session_title:'Alex night',prompt});
 assert((await page.locator('#turn').innerText()).includes('request-001'));
 await page.setContent(`<div>${other}</div>`);
 await assert.rejects(()=>restoreTrackedSession(page,{request_id:'request-001',agent_session_title:'Untitled session',prompt}),/Cannot identify/);
 console.log('Session tracking: 6 offline checks passed; no Google requests.');
}finally{await browser.close();}
