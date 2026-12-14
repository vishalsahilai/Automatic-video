import React, { useEffect, useState } from 'react';

export default function FlowPanel({ projectId, busy, onBusyChange, onRefresh }) {
  const [flow,setFlow]=useState({status:'loading',items:[]});
  const [prompts,setPrompts]=useState(''),[references,setReferences]=useState([]),[url,setUrl]=useState('');
  const [error,setError]=useState(''),[pending,setPending]=useState(false),[provider,setProvider]=useState('google-flow-mcp');
  const active=flow.active || ['running','preparing'].includes(flow.status);
  const refresh=async()=>{const result=await window.api.flowStatus(projectId);setFlow(result.flow);return result.flow;};
  useEffect(()=>{
    let alive=true;
    const update=()=>window.api.flowStatus(projectId).then(r=>{if(alive)setFlow(r.flow);}).catch(e=>{if(alive)setError(e.message);});
    window.api.flowDefaults().then(r=>{if(alive){setReferences(r.flowDefaults.references);setUrl(r.flowDefaults.project_url);setProvider(r.flowDefaults.provider);}}).catch(e=>{if(alive)setError(e.message);});
    update();
    const off=window.api.onStudioEvent(item=>{if(alive && item.projectId===projectId && item.type==='flow')setFlow(old=>({...old,...item}));});
    const timer=setInterval(update,3000);
    return ()=>{alive=false;off();clearInterval(timer);};
  },[projectId]);
  useEffect(()=>{onBusyChange(!!active);},[active]);
  const command=async(fn)=>{setError('');setPending(true);try{await fn();await refresh();}catch(e){setError(e.message);await refresh().catch(()=>{});}finally{setPending(false);}};
  const run=prepareOnly=>command(async()=>{await window.api.flowRun(projectId,prepareOnly);await onRefresh();});
  const configured=flow.items?.length>0;
  const disabled=pending || active || busy;
  return <section className="flow-panel" aria-label="Google Flow image generation">
    <h2>Google Flow Images {provider==='replay' && <small>— offline validation</small>}</h2>
    <p>Numbered prompts use the same character references. Images keep their native dimensions; video rendering fits the canvas.</p>
    {!configured && <>
      <label>Flow project URL<input aria-label="Flow project URL" value={url} disabled={disabled} onChange={e=>setUrl(e.target.value)} /></label>
      <label>Numbered image prompts<textarea aria-label="Numbered image prompts" rows={6} value={prompts} disabled={disabled} placeholder={'001: Alex reviewing expenses\n002: Alex comparing groceries'} onChange={e=>setPrompts(e.target.value)} /></label>
      <div className="studio-buttons">
        <button disabled={disabled} onClick={()=>command(async()=>{const text=await window.api.flowPickPrompts();if(text!==null)setPrompts(text);})}>Import Prompts</button>
        <button disabled={disabled} onClick={()=>command(async()=>{const paths=await window.api.flowPickReferences();if(paths)setReferences(paths);})}>Choose Character References</button>
        <button disabled={disabled || !prompts.trim() || !references.length} onClick={()=>command(async()=>{await window.api.flowConfigure(projectId,{prompts,references,project_url:url});})}>Save Image Batch</button>
      </div>
      <p>{references.length ? references.map(p=>p.split(/[\\/]/).pop()).join(', ') : 'Choose at least one character reference.'}</p>
    </>}
    {configured && <>
      <div className="studio-buttons">
        <button disabled={disabled || flow.status==='completed'} onClick={()=>run(true)}>Check Flow Readiness</button>
        <button className="primary" disabled={disabled || flow.status==='completed'} onClick={()=>run(false)}>{['ready','prepared'].includes(flow.status)?'Generate Images':'Resume Images'}</button>
        <button disabled={!active} onClick={()=>command(()=>window.api.flowControl(projectId,'pause'))}>Pause after Current Image</button>
        <button disabled={!active} onClick={()=>command(()=>window.api.flowControl(projectId,'cancel'))}>Cancel Remaining Images</button>
      </div>
      <progress aria-label="Image generation progress" max={flow.total || 1} value={flow.completed || 0} />
      <p role="status" className="flow-status">{flow.completed || 0} / {flow.total || 0} images · {flow.status}</p>
      <details><summary>Image batch progress</summary><ul>{flow.items.map(item=><li key={item.scene_id}>{item.scene_id}: {item.status}{item.error?' — '+item.error:''}</li>)}</ul></details>
      <p>Pause and cancel let the current request finish. Resume reuses completed images and recovers interrupted requests without resubmitting them.</p>
    </>}
    {(error || flow.error) && <pre role="alert" className="studio-error">{error || flow.error}</pre>}
  </section>;
}
