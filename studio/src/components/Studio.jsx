import React, { useEffect, useRef, useState } from 'react';
import FlowPanel from './FlowPanel.jsx';
import SettingsPanel from './SettingsPanel.jsx';
import AutomationPanel from './AutomationPanel.jsx';

export default function Studio({ onEdit, onExport, onOpen, visible, request }) {
  const [projects, setProjects] = useState([]), [selected, select] = useState('');
  const [busy, setBusy] = useState(false), [logs, setLogs] = useState([]), [stage, setStage] = useState('Select a project');
  const [error, setError] = useState(''), [video, setVideo] = useState(null), [showLogs, setShowLogs] = useState(false);
  const [newId, setNewId] = useState(''), [force, setForce] = useState(false);
  const [compatibilityNotes,setCompatibilityNotes]=useState([]);
  const [flowBusy,setFlowBusy]=useState(false);
  const [autoBusy,setAutoBusy]=useState(false),[showSettings,setShowSettings]=useState(false);
  useEffect(()=>setCompatibilityNotes([]),[selected]);
  const started = useRef(false);
  const finalRef = useRef(null);
  useEffect(() => {
    const element=finalRef.current;
    if(!element)return;
    if(!visible){element.pause();element.removeAttribute('src');element.load();}
    else if(video && element.getAttribute('src')!==video)element.src=video;
  }, [visible,video]);
  const refresh = async () => { const result = await window.api.studioList(); setProjects(result.projects); return result.projects; };
  const action = async (fn) => {
    setError(''); setBusy(true);
    try { await fn(); } catch (e) { setError(e.message); setStage('Failed — review the error, then resume'); }
    finally { setBusy(false); }
  };
  const generate = (id = selected) => action(async () => {
    const element=finalRef.current;
    if(element){element.pause();element.removeAttribute('src');element.load();}setVideo(null);
    setLogs([]); setStage('Starting processing');
    if(projects.find(p=>p.id===id)?.automated)await window.api.autoRun(id);else await window.api.studioGenerate(id, force);
    await refresh(); setStage('Ready for editing');
    setVideo(await window.api.studioVideo(id));
  });
  const editModern=(exportNow=false)=>action(async()=>{
    finalRef.current?.pause();
    setStage('Opening modern CapRocket…');
    const result=await window.api.studioEdit(selected,{exportNow});
    setStage(`Opened ${result.project} in CapRocket ${result.version}`);
    setCompatibilityNotes(result.notes || []);
    setLogs(old=>[...old,`Executable: ${result.executable}`,`Native project: ${result.projectFile}`,...result.notes]);
    await refresh();
  });
  useEffect(()=>{
    if(!request)return;
    action(async()=>{
      const list=await refresh(),id=request.projectId || list[0]?.id || '';select(id);
      if(request.generate && id){await window.api.studioGenerate(id,false);await refresh();}
      if(id)setVideo(await window.api.studioVideo(id));
    });
  },[request]);
  useEffect(() => {
    const off = window.api.onStudioEvent(item => {
      const message=item.type==='flow'?`Images ${item.completed}/${item.total}: ${item.status}`:item.type==='automation'?`${item.stage}: ${item.status}`:item.message;
      setLogs(old => [...old.slice(-999), `${item.type}: ${message}${item.type!=='flow' && item.status ? ` (${item.status})` : ''}`]);
      if (item.type === 'stage') setStage(`${item.message}${item.status === 'completed' ? ' ✓' : '…'}`);
    });
    if (!started.current) {
      started.current = true;
      action(async () => {
        const config = await window.api.studioConfig(); const list = await refresh();
        const id = config.projectId || ''; select(id);
        if (config.generate && id) { await window.api.studioGenerate(id, false); await refresh(); }
        if(id)setVideo(await window.api.studioVideo(id));
      });
    }
    return off;
  }, []);
  useEffect(() => {let alive=true;finalRef.current?.pause();setVideo(null);setStage('Ready to process or open for editing');if(selected && !busy)window.api.studioVideo(selected).then(url=>{if(alive)setVideo(url);}).catch(e=>{if(alive)setError(e.message);});return ()=>{alive=false;};}, [selected]);
  const project = projects.find(p => p.id === selected);
  return <main className="studio-dashboard">
    <aside className="studio-projects panel">
      <h2>Projects</h2>
      <button disabled={busy||flowBusy||autoBusy} onClick={()=>select('')}>Create Video</button>
      <button disabled={busy||flowBusy||autoBusy} onClick={()=>setShowSettings(!showSettings)}>Settings</button>
      <button disabled={busy || flowBusy || autoBusy} onClick={onOpen}>Open Existing Project</button>
      <button disabled={busy || flowBusy || autoBusy} onClick={() => action(async () => { await window.api.studioRoot(); await refresh(); select(''); })}>Open Existing Workspace</button>
      <div className="studio-create"><input aria-label="New project ID" placeholder="Video_028" value={newId} onChange={e => setNewId(e.target.value)} />
        <button disabled={busy || flowBusy || autoBusy || !newId} onClick={() => action(async () => { await window.api.studioCreate(newId); await refresh(); select(newId); setNewId(''); })}>New Project</button></div>
      {projects.map(p => <button disabled={busy || flowBusy || autoBusy} key={p.id} className={selected === p.id ? 'primary' : ''} onClick={() => select(p.id)}>
        {p.title}<small>{p.images} images · {Math.round(p.duration)}s · {p.rendered ? 'Rendered' : 'Pending'}</small></button>)}
    </aside>
    <section className="studio-detail panel">
      {showSettings&&<SettingsPanel onClose={()=>setShowSettings(false)}/>}
      <h1>{project?.title || 'Money Atlas Video Studio'}</h1>
      {error && <pre role="alert" className="studio-error">{error}</pre>}
      {project && <>
        <p>{project.images} images · {Math.round(project.duration)} seconds · Updated {new Date(project.updated * 1000).toLocaleString()}</p>
        <p>Narration: {project.narration ? 'Available' : 'Pending'} · Captions: {project.captions ? 'Available' : 'Pending'} · Editable project: {project.editable ? 'Available' : 'Pending'}</p>
        <div className="studio-buttons">
          <button className="primary" disabled={busy || flowBusy || autoBusy} onClick={() => generate()}>Generate Video</button>
          <button disabled={busy || flowBusy || autoBusy} onClick={() => generate()}>Resume Processing</button>
          <button disabled={busy || flowBusy || autoBusy || !project.duration} onClick={() => editModern(false)}>Edit in CapRocket</button>
          <button disabled={busy || flowBusy || autoBusy || !project.duration} onClick={() => editModern(true)}>Export MP4</button>
          <button disabled={!video} onClick={() => finalRef.current?.play().catch(e => setError(e.message))}>Preview Final Video</button>
          <button disabled={busy} onClick={() => action(() => window.api.studioShow(selected))}>Open Output Folder</button>
          <button onClick={() => {setShowLogs(!showLogs);if(!showLogs)window.api.studioLogs(selected).then(r=>setLogs(r.lines)).catch(e=>setError(e.message));}}>View Logs</button>
        </div>
        {!project.automated&&<label><input type="checkbox" checked={force} disabled={busy} onChange={e => setForce(e.target.checked)} /> Force regeneration (includes narration API requests)</label>}
        <p className="studio-status" role="status">{busy && <progress />} {stage}</p>
        {!project.automated&&<FlowPanel key={selected} projectId={selected} busy={busy||autoBusy} onBusyChange={setFlowBusy} onRefresh={refresh} />}
          {compatibilityNotes.length>0 && <details open><summary>CapRocket motion and effect compatibility</summary><ul>{compatibilityNotes.map(note=><li key={note}>{note}</li>)}</ul></details>}
        {video ? <video ref={finalRef} className="studio-final" src={video} controls preload="metadata" /> : <div className="studio-placeholder">The validated final video appears here after rendering.</div>}
        <p className="studio-path">{project.final || project.root}</p>
      </>}
      {(!project||project.automated)&&!showSettings&&<AutomationPanel key={selected||'new'} project={project} busy={busy||flowBusy} onBusyChange={setAutoBusy}
        onCreated={async id=>{await refresh();select(id);}} onRefresh={refresh} onPreview={async id=>setVideo(await window.api.studioVideo(id))}/>}
      {showLogs && <pre className="studio-logs">{logs.join('\n') || 'No processing logs in this session.'}</pre>}
    </section>
  </main>;
}
