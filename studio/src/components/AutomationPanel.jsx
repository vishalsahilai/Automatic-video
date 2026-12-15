import React,{useEffect,useState} from 'react';

export default function AutomationPanel({project,busy,onBusyChange,onCreated,onRefresh,onPreview}){
 const [title,setTitle]=useState(''),[script,setScript]=useState(''),[error,setError]=useState(''),[state,setState]=useState(null),[pending,setPending]=useState(false),[reference,setReference]=useState(''),[defaultReference,setDefaultReference]=useState(''),[preview,setPreview]=useState(''),[referenceLoaded,setReferenceLoaded]=useState(false),[now,setNow]=useState(Date.now());
 const id=project?.automated?project.id:null;
 useEffect(()=>{let alive=true;window.api.settingsGet().then(r=>{if(!alive)return;const value=r.settings.character_reference||'';setDefaultReference(value);setReference(localStorage.getItem('money-atlas-draft-reference')??value);setReferenceLoaded(true);}).catch(e=>{if(alive){setError(e.message);setReferenceLoaded(true);}});return()=>{alive=false;};},[]);
 const selectedReference=id?project.character_reference:reference;
 useEffect(()=>{let alive=true;setPreview('');if(selectedReference)window.api.characterPreview(selectedReference).then(value=>{if(alive)setPreview(value);}).catch(e=>{if(alive)setError(e.message);});return()=>{alive=false;};},[selectedReference]);
 const changeReference=value=>{setReference(value);setError('');localStorage.setItem('money-atlas-draft-reference',value);};
 const pickReference=async()=>{try{const file=await window.api.characterPick();if(file)changeReference(file);}catch(e){setError(e.message);}};
 useEffect(()=>{
  if(!id){setState(null);return;}
  let alive=true;
  const refresh=()=>window.api.autoStatus(id).then(r=>{if(alive)setState(r.automation);}).catch(e=>{if(alive)setError(e.message);});refresh();
  const off=window.api.onStudioEvent(item=>{if(item.type==='automation'&&item.projectId===id)setState(old=>({...old,...item}));});
  const timer=setInterval(refresh,3000);return()=>{alive=false;off();clearInterval(timer);};
 },[id]);
 useEffect(()=>{if(state?.gemini_retry?.status!=='waiting')return;setNow(Date.now());const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[state?.gemini_retry?.status]);
 const active=pending||state?.status==='running'||state?.active;
 useEffect(()=>{onBusyChange(!!active);return()=>onBusyChange(false);},[active]);
 const action=async(fn)=>{setError('');setPending(true);try{await fn();}catch(e){setError(e.message);}finally{setPending(false);}};
 const run=async(videoId)=>{const result=await window.api.autoRun(videoId);setState(result.automation);await onRefresh();if(result.automation.status==='awaiting_review')await onPreview(videoId);};
 return <section className="automation-panel" aria-label="Automatic video production">
  <h2>{id?'Automatic production':'Create a video from your script'}</h2>
  <div className="character-reference" aria-label="Project character reference">
   <h3>Character reference</h3>
   {preview&&<img alt="Selected character reference" src={preview} style={{maxWidth:240,maxHeight:180,objectFit:'contain',display:'block'}}/>}
   {selectedReference?<p>{selectedReference}</p>:<p>Upload a PNG, JPG or WEBP character image. Each project keeps its own copy.</p>}
   {!id&&<div className="studio-buttons">
    <button disabled={busy||pending||!referenceLoaded} onClick={pickReference}>{reference?'Replace Character Image':'Upload Character Image'}</button>
    {reference&&<button disabled={busy||pending||!referenceLoaded} onClick={()=>changeReference('')}>Remove Character Image</button>}
    {defaultReference&&reference!==defaultReference&&<button disabled={busy||pending||!referenceLoaded} onClick={()=>changeReference(defaultReference)}>Use Default Character</button>}
   </div>}
   {!id&&<small>The image is shared with your selected AI provider for visual prompts and Google Flow for generation. Choose a vision-capable AI model. Alex is an optional Settings default.</small>}
  </div>
  {!id&&<>
   <label>Video title<input aria-label="Video title" value={title} disabled={busy||pending||!referenceLoaded} onChange={e=>setTitle(e.target.value)} /></label>
   <label>Complete script<textarea aria-label="Complete script" rows={12} value={script} disabled={busy||pending||!referenceLoaded} onChange={e=>setScript(e.target.value)} placeholder="Paste the complete approved narration script. Its wording will be preserved." /></label>
   <p>Uses your configured AI API, Google Flow reference, Deepgram narration and local rendering. Configure Settings once before generating.</p>
   <button className="primary" aria-label="Generate Video from title and script" disabled={busy||pending||!title.trim()||!script.trim()||!referenceLoaded} onClick={()=>action(async()=>{const result=await window.api.autoCreate({title,script,character_reference:reference});await onCreated(result.project.id);await run(result.project.id);})}>Generate Video</button>
   <button disabled={busy||pending||!title.trim()||!script.trim()||!referenceLoaded} onClick={()=>action(async()=>{const result=await window.api.autoCreate({title,script,character_reference:reference});await window.api.manualImagesEnable(result.project.id);await onCreated(result.project.id);await run(result.project.id);})}>Plan with AI, then Import Images</button>
   <small>Manual-image planning uses your configured AI API for unfinished planning only. It does not call Google Flow. You can import images before narration and rendering continue.</small>
  </>}
  {id&&<>
   <progress aria-label="Automatic production progress" max={100} value={state?.progress||0}/>
   <p className="automation-status" role="status">{state?.stage||'Loading checkpoint…'} · {state?.status||''}{state?.images_total?` · ${state.images_completed||0}/${state.images_total} images`:''}</p>
   <section aria-label="Manual image import">
    <h3>Use local images instead of automated Flow</h3>
    <p>Name images L001.png, 001.jpg, 002.webp, etc. Numbers map to the saved scene prompts; existing different images are never overwritten.</p>
    {state?.manual_images&&<p role="status">Imported {state.manual_images.completed}/{state.manual_images.total} · {state.manual_images.message}{state.manual_images.missing?.length>0?` Missing: ${state.manual_images.missing.slice(0,20).join(', ')}${state.manual_images.missing.length>20?'…':''}`:''}</p>}
    <button disabled={busy||active||['awaiting_review','approved'].includes(state?.status)} onClick={()=>action(async()=>{const r=await window.api.manualImagesImport(id);if(!r.canceled){setState(r.automation);await onRefresh();}})}>Import Numbered Images</button>
    <button disabled={busy||active} onClick={()=>action(()=>window.api.exportImagePrompts(id))}>Export Saved Image Prompts</button>
    <button disabled={busy||active||state?.manual_images?.enabled||['awaiting_review','approved'].includes(state?.status)} onClick={()=>action(async()=>{const r=await window.api.manualImagesEnable(id);setState(r.automation);})}>Use Manual Images / Skip Flow</button>
    <small>Resume Video reuses saved planning and imported images. Historical Flow jobs remain preserved and are not retried. Missing narration may require your configured Deepgram API.</small>
   </section>
   {state?.active_ai&&<p aria-label="Active AI provider">AI for this run: {state.active_ai.provider} · {state.active_ai.model} · {state.active_ai.base_url}{state.active_ai.active_key?` · API Key ${state.active_ai.active_key}`:''}</p>}
   {state?.gemini_interruption&&<p role="status">Gemini paused: {state.gemini_interruption.reason}{state.gemini_interruption.next_retry?` · Next eligibility: ${new Date(state.gemini_interruption.next_retry*1000).toLocaleString()}`:''}</p>}
   {state?.gemini_retry&&<p aria-label="Gemini retry countdown" role="status">{state.gemini_retry.status==='waiting'?`Gemini retry ${state.gemini_retry.attempt}/3 in ${Math.max(0,Math.ceil(state.gemini_retry.next_retry_at-now/1000))} seconds`:state.gemini_retry.status==='retrying'?`Sending Gemini retry ${state.gemini_retry.attempt}/3`:'Gemini automatic retries exhausted. Use Retry Request after review.'}</p>}
   {state?.api_recovery?.length>0&&<p>Retrying an uncertain request may cause duplicate API charges. Completed responses and script work will be preserved.</p>}
   {state?.api_usage&&<p aria-label="Video API usage">API usage: {state.api_usage.input_tokens} input · {state.api_usage.output_tokens} output · {state.api_usage.cached_input_tokens} cached input · {state.api_usage.requests} requests. Estimated cost: {state.api_usage.cost_complete?`$${state.api_usage.estimated_usd.toFixed(6)}`:`unknown (priced portion $${state.api_usage.estimated_usd.toFixed(6)})`}{state.api_usage.unmeasured_requests?` · ${state.api_usage.unmeasured_requests} requests lack measured usage`:''}{state.api_usage.historical_usage_unavailable?' · earlier planning usage was not recorded':''}</p>}
   <div className="studio-buttons">
    <button disabled={busy||active||['awaiting_review','approved'].includes(state?.status)} onClick={()=>action(()=>run(id))}>Resume Video</button>
    {state?.api_recovery?.map(row=><button key={row.request_id} disabled={busy||active} onClick={()=>action(async()=>{const result=await window.api.autoRetryRequest(id,row.request_id);if(result.canceled)return;setState(result.automation);await onRefresh();})}>Retry Request</button>)}
    <button disabled={!active} onClick={()=>window.api.autoControl(id,'pause').catch(e=>setError(e.message))}>Pause after Current Operation</button>
    <button disabled={!active} onClick={()=>window.api.autoControl(id,'cancel').catch(e=>setError(e.message))}>Cancel Remaining Operations</button>
    <button disabled={state?.status!=='awaiting_review'||active} onClick={()=>action(async()=>{const result=await window.api.autoApprove(id);setState(result.automation);})}>Approve Video</button>
    <button disabled={state?.status!=='approved'||active} onClick={()=>action(async()=>{await window.api.saveApproved(id);})}>Save Approved MP4</button>
   </div>
   <p>Inputs and completed steps are retained. Pause/cancel finishes the current external request or rendering step safely before stopping.</p>
   {state?.notification==='unknown'&&<p>Video is ready. Slack delivery could not be confirmed; it will not be retried automatically.</p>}
  </>}
  {(error||state?.error)&&<pre className="studio-error" role="alert">{error||state.error}</pre>}
 </section>;
}
