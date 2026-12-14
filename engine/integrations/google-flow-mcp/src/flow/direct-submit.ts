import type { Page, Request, Response } from 'playwright-core';
import { FlowError } from '../lib/errors.js';
import { readDirectFailure } from './direct-failure.js';

export interface SubmissionEvidence {
  status:'observing'|'transport_acknowledged'|'rejected'|'uncertain';
  clicked:boolean;
  request_seen:boolean;
  response_status?:number;
  endpoint?:string;
  provider_error?:string;
  provider_failure_kind?:'restriction'|'generation';
  provider_not_charged?:boolean;
  console_errors:string[];
  request_failures:string[];
  observed_posts:{endpoint:string;prompt_matches:boolean;status?:number}[];
}
export function redactDiagnostic(value: string): string {
  return value.replace(/https?:\/\/\S+/g,'[URL]').replace(/Bearer\s+\S+/gi,'Bearer [REDACTED]').replace(/AIza[\w-]+/g,'[REDACTED]').slice(0,600);
}
export function matchesSavedPrompt(body: string|null,prompt: string): boolean {
  if(!body||!prompt) return false;
  const normalized=(value:string)=>value.replace(/\s+/g,' ').trim();
  const target=normalized(prompt);
  const visit=(value:unknown,depth=0):boolean=>{
    if(depth>8)return false;
    if(typeof value==='string') {
      if(normalized(value).includes(target))return true;
      try{return visit(JSON.parse(value),depth+1);}catch{return false;}
    }
    if(Array.isArray(value))return value.some(v=>visit(v,depth+1));
    if(value&&typeof value==='object')return Object.values(value).some(v=>visit(v,depth+1));
    return false;
  };
  if(visit(body))return true;
  return [...new URLSearchParams(body).values()].some(value=>visit(value));
}
export function explicitProviderError(body: string): string|undefined {
  // Inspect only the correlated generation response. HTTP 200 alone can wrap
  // an RPC error. Never log response bodies, headers, signed URLs or credentials.
  const visit=(value:unknown,depth=0):string|undefined=>{
    if(depth>10)return;
    if(typeof value==='string') {try{return visit(JSON.parse(value),depth+1);}catch{return;}}
    if(Array.isArray(value)) {
      if(value[0]==='er')return 'Flow RPC returned an explicit error record';
      for(const item of value){const error=visit(item,depth+1);if(error)return error;}
    } else if(value&&typeof value==='object') {
      const record=value as Record<string,unknown>;
      if(record.error&&typeof record.error==='object') {
        const error=record.error as Record<string,unknown>;
        return redactDiagnostic(String(error.message??error.status??error.code??'Flow returned an explicit error'));
      }
      for(const item of Object.values(record)){const error=visit(item,depth+1);if(error)return error;}
    }
    return;
  };
  try{return visit(JSON.parse(body));}catch{}
  for(const line of body.split('\n')){if(!/^[\[{]/.test(line.trim()))continue;try{const error=visit(JSON.parse(line));if(error)return error;}catch{}}
  return;
}

export async function observeDirectSubmission(page:Page,prompt:string,click:()=>Promise<void>,persist:(value:SubmissionEvidence)=>void,timeout=45_000):Promise<SubmissionEvidence> {
  const evidence:SubmissionEvidence={status:'observing',clicked:false,request_seen:false,console_errors:[],request_failures:[],observed_posts:[]};
  const pending=new Set<Request>();let finish:(value:boolean)=>void=()=>{};let active=true;
  const observed=new Map<Request,{endpoint:string;prompt_matches:boolean;status?:number}>();
  const acknowledged=new Promise<boolean>(resolve=>{finish=resolve;});
  let timer:ReturnType<typeof setTimeout>|undefined;
  const save=()=>{if(active)persist({...evidence,console_errors:[...evidence.console_errors],request_failures:[...evidence.request_failures],observed_posts:evidence.observed_posts.map(value=>({...value}))});};
  const request=(r:Request)=>{
    if(r.method()!=='POST'||!['fetch','xhr'].includes(r.resourceType()))return;
    const url=new URL(r.url()),matches=matchesSavedPrompt(r.postData(),prompt);
    // Metadata for uncorrelated/cross-origin POSTs is diagnostic only, never
    // acceptance. No bodies, headers, cookies or query parameters are retained.
    if(observed.size<30){const entry={endpoint:url.origin+url.pathname,prompt_matches:matches};observed.set(r,entry);evidence.observed_posts.push(entry);save();}
    if(url.origin!==new URL(page.url()).origin||!matches)return;
    pending.add(r);evidence.request_seen=true;evidence.endpoint=new URL(r.url()).pathname;save();
  };
  const response=async(r:Response)=>{
    const candidate=observed.get(r.request());if(candidate){candidate.status=r.status();save();}
    if(!pending.has(r.request()))return;
    evidence.response_status=r.status();
    let error:string|undefined;let bodyRead=false;
    try{const text=await r.text();bodyRead=true;error=explicitProviderError(text.slice(0,2_000_000));}catch{}
    if(!active)return;
    if(!bodyRead&&r.status()>=200&&r.status()<300){
      evidence.request_failures.push('Correlated response body was unavailable; HTTP headers alone do not acknowledge submission.');save();return;
    }
    if(r.status()<200||r.status()>=300||error){evidence.status='rejected';evidence.provider_error=error??`Flow HTTP ${r.status()}`;}
    else evidence.status='transport_acknowledged';
    save();finish(true);
  };
  // Flow uses multiple prompt-bearing RPCs for one click. An intentionally
  // cancelled RPC is not the outcome of the later generation RPC.
  const failure=(r:Request)=>{if(!pending.has(r))return;evidence.request_failures.push(redactDiagnostic(r.failure()?.errorText??'Request failed'));save();};
  const consoleError=(message:{type():string;text():string})=>{if(message.type()==='error'&&evidence.console_errors.length<10){evidence.console_errors.push(redactDiagnostic(message.text()));save();}};
  const pageError=(error:Error)=>{if(evidence.console_errors.length<10){evidence.console_errors.push(redactDiagnostic(error.message));save();}};
  page.on('request',request);page.on('response',response);page.on('requestfailed',failure);page.on('console',consoleError);page.on('pageerror',pageError);
  let inspecting=false;
  const monitor=setInterval(()=>{
    if(inspecting||!active||!evidence.clicked)return;
    inspecting=true;
    void readDirectFailure(page,prompt).then(failure=>{
      if(!active||!failure)return;
      evidence.status='rejected';evidence.provider_error=redactDiagnostic(failure.message);
      evidence.provider_failure_kind=failure.restriction?'restriction':'generation';evidence.provider_not_charged=failure.not_charged;save();finish(true);
    }).catch(()=>{}).finally(()=>{inspecting=false;});
  },150);
  try {
    save();await click();evidence.clicked=true;save();
    await Promise.race([acknowledged,new Promise<boolean>(resolve=>{timer=setTimeout(()=>resolve(false),timeout);})]);
    if(evidence.status!=='transport_acknowledged'){
      if(evidence.status!=='rejected')evidence.status='uncertain';save();
      throw new FlowError(evidence.provider_failure_kind==='restriction'?'POLICY_BLOCKED':'SEND_FAILED',evidence.status==='rejected'?`Flow rejected the request: ${evidence.provider_error}. No retry was made.`:'Direct submit was clicked, but no successful prompt-correlated response was confirmed. Outcome is uncertain; inspect the retained browser/job before retrying.',{submission:evidence});
    }
    return evidence;
  }finally {
    active=false;
    clearInterval(monitor);
    if(timer)clearTimeout(timer);
    page.off('request',request);page.off('response',response);page.off('requestfailed',failure);page.off('console',consoleError);page.off('pageerror',pageError);
  }
}
