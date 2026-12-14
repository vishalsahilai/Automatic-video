import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {observeDirectSubmission,matchesSavedPrompt,explicitProviderError,redactDiagnostic} from '../dist/flow/direct-submit.js';
import {readDirectFailure} from '../dist/flow/direct-failure.js';
import {EventEmitter} from 'node:events';
const prompt='A precise saved scene prompt with numbers 100,000 and context.';
let passed=0;
assert(matchesSavedPrompt(new URLSearchParams({'f.req':JSON.stringify([['rpc',JSON.stringify({prompt})]])}).toString(),prompt));passed++;
assert(!matchesSavedPrompt(JSON.stringify({prompt:'A different prompt'}),prompt));passed++;
assert.equal(explicitProviderError(JSON.stringify({error:{message:'Quota exceeded'}})),'Quota exceeded');passed++;
assert.equal(explicitProviderError(`)]}'\n42\n${JSON.stringify([['wrb.fr','rpc',JSON.stringify({error:{code:503,message:'Unavailable'}})]])}`),'Unavailable');passed++;
assert.equal(explicitProviderError(JSON.stringify([['er',null,403]])),'Flow RPC returned an explicit error record');passed++;
assert.equal(explicitProviderError(JSON.stringify({result:{ok:true}})),undefined);passed++;
assert(!redactDiagnostic('Bearer secret https://host/token=secret AIza-secret').includes('Bearer secret'));passed++;
// HTTP 200 headers followed by an aborted body are not a complete response.
const fake=new EventEmitter();fake.url=()=> 'https://flow.google.com/project/fixture';
const req={method:()=> 'POST',resourceType:()=> 'fetch',url:()=> 'https://flow.google.com/submit',postData:()=>JSON.stringify({prompt})};
const res={request:()=>req,status:()=>200,text:async()=>{throw Error('Body aborted');}};
await assert.rejects(()=>observeDirectSubmission(fake,prompt,async()=>{fake.emit('request',req);fake.emit('response',res);},()=>{},100),e=>e.details.submission.status==='uncertain'&&e.details.submission.request_failures.some(t=>/body was unavailable/.test(t)));passed++;
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
try {
 const page=await browser.newPage();await page.route('https://flow.google.com/**',r=>r.fulfill({contentType:'text/html',body:'<div contenteditable="true"></div><button>Submit</button>'}));await page.goto('https://flow.google.com/project/fixture');
 let seen=[];
 async function run({status=200,body='{"accepted":true}',network=true,unrelated=false,abort=false}={}) {
  await page.unroute('https://flow.google.com/submit');await page.route('https://flow.google.com/submit',r=>abort?r.abort('failed'):r.fulfill({status,contentType:'application/json',body}));
  await page.locator('[contenteditable]').fill(prompt);await page.evaluate(({network,unrelated})=>{window.clicked=0;document.querySelector('button').onclick=()=>{window.clicked++;const saved=document.querySelector('[contenteditable]').innerText;document.querySelector('[contenteditable]').innerText='';if(network)fetch('/submit',{method:'POST',body:JSON.stringify({prompt:unrelated?'unrelated':saved})}).catch(()=>{});};},{network,unrelated});
  seen=[];return observeDirectSubmission(page,prompt,()=>page.getByRole('button',{name:'Submit',exact:true}).click(),e=>seen.push(e),300);
 }
 let result=await run();assert.equal(result.status,'transport_acknowledged');assert(result.request_seen);assert.equal(await page.evaluate(()=>window.clicked),1);passed++;
 await assert.rejects(()=>run({network:false}),e=>e.details.submission.status==='uncertain');assert.equal(await page.evaluate(()=>window.clicked),1);assert(seen.every(e=>!e.request_seen));passed++;
 await assert.rejects(()=>run({unrelated:true}),e=>e.details.submission.status==='uncertain');passed++;
 await assert.rejects(()=>run({status:503,body:'{"error":{"message":"Unavailable"}}'}),e=>e.details.submission.status==='rejected'&&e.details.submission.response_status===503);assert.equal(await page.evaluate(()=>window.clicked),1);passed++;
 await assert.rejects(()=>run({body:'{"error":{"message":"Shared quota"}}'}),e=>e.details.submission.status==='rejected'&&/Shared quota/.test(e.message));passed++;
 await assert.rejects(()=>run({abort:true}),e=>e.details.submission.status==='uncertain'&&e.details.submission.request_failures.length>0);passed++;
 const failureHtml=`<flow-grid-tile-container aria-label="${prompt}"><flow-image-tile><flow-error-tile><div class="error-message-text">We noticed some unusual activity.</div><span>You have not been charged for this generation.</span><button aria-label="Retry">Retry</button></flow-error-tile></flow-image-tile></flow-grid-tile-container>`;
 await page.setContent(failureHtml);let failure=await readDirectFailure(page,prompt);assert(failure.restriction&&failure.not_charged);passed++;
 assert.equal(await readDirectFailure(page,'Other saved prompt'),undefined);passed++;
 await page.setContent('<button>Submit</button>');await page.evaluate(html=>{window.clicked=0;document.querySelector('button').onclick=()=>{window.clicked++;document.body.insertAdjacentHTML('beforeend',html);};},failureHtml);
 await assert.rejects(()=>observeDirectSubmission(page,prompt,()=>page.getByRole('button',{name:'Submit',exact:true}).click(),()=>{},1500),e=>e.code==='POLICY_BLOCKED'&&e.details.submission.provider_not_charged===true);assert.equal(await page.evaluate(()=>window.clicked),1);passed++;
 // One click may create a cancelled save/settings RPC followed by a successful
 // generation RPC carrying the same prompt. Cancellation alone is not final.
 await page.setContent('<button>Submit</button>');await page.route('https://flow.google.com/first',r=>r.abort('aborted'));await page.route('https://flow.google.com/second',r=>r.fulfill({contentType:'application/json',body:'{"accepted":true}'}));
 await page.evaluate(prompt=>{window.clicked=0;document.querySelector('button').onclick=()=>{window.clicked++;fetch('/first',{method:'POST',body:JSON.stringify({prompt})}).catch(()=>{}).finally(()=>fetch('/second',{method:'POST',body:JSON.stringify({prompt})}));};},prompt);
 result=await observeDirectSubmission(page,prompt,()=>page.getByRole('button',{name:'Submit',exact:true}).click(),()=>{},1500);assert.equal(result.status,'transport_acknowledged');assert(result.request_failures.length>0);assert.equal(await page.evaluate(()=>window.clicked),1);passed++;
 console.log(`Direct submission evidence: ${passed} offline checks passed; zero Google requests or generations.`);
}finally{await browser.close();}
