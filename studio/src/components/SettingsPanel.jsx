import React,{useEffect,useState} from 'react';

const secretFields=['openai_key','qwen_key','deepgram_key','slack_webhook'];
export default function SettingsPanel({onClose}){
 const [values,setValues]=useState(null),[error,setError]=useState(''),[saving,setSaving]=useState(false),[saved,setSaved]=useState(false),[testing,setTesting]=useState(false),[connection,setConnection]=useState(''),[keyStatus,setKeyStatus]=useState(null);
 const [flowHealth,setFlowHealth]=useState(null),[flowUpdates,setFlowUpdates]=useState(null);
 useEffect(()=>{window.api.settingsGet().then(r=>{setValues(r.settings);setKeyStatus(r.settings.gemini_status);}).catch(e=>setError(e.message));},[]);
 useEffect(()=>{if(values?.provider!=='gemini')return;const timer=setInterval(()=>window.api.settingsGet().then(r=>setKeyStatus(r.settings.gemini_status)).catch(()=>{}),5000);return()=>clearInterval(timer);},[values?.provider]);
 const set=(key,value)=>{setSaved(false);setConnection('');setValues(old=>({...old,[key]:value}));};
 const field=(key,label,type='text')=><label key={key}>{label}<input aria-label={label} type={type} value={values[key]??''} autoComplete="off" onChange={e=>set(key,type==='number'?Number(e.target.value):e.target.value)} /></label>;
 const secret=(key,label)=><label key={key}>{label}<input aria-label={label} type="password" autoComplete="new-password" value={values[key]||''} placeholder={values.configured?.[key]?'Saved securely — leave blank to keep':'Not configured'} onChange={e=>set(key,e.target.value)} /><small>{values.configured?.[key]?'Configured':'Enter once; encrypted for your Windows account'}</small></label>;
 const test=async(keyNumber)=>{setTesting(true);setError('');setConnection('');try{const payload={...values};delete payload.configured;delete payload.gemini_status;const saved=await window.api.settingsSave(payload);setValues(saved.settings);setSaved(true);const result=await window.api.settingsTest(typeof keyNumber==='number'?{key_number:keyNumber}:{});const c=result.connection;setConnection(`${c.provider} · ${c.model} · ${c.base_url}: ${c.message}`);const fresh=await window.api.settingsGet();setKeyStatus(fresh.settings.gemini_status);}catch(e){setError(e.message);}finally{setTesting(false);}};
 const save=async()=>{setSaving(true);setError('');try{const payload={...values};delete payload.configured;delete payload.gemini_status;const result=await window.api.settingsSave(payload);setValues(result.settings);setKeyStatus(result.settings.gemini_status);setSaved(true);}catch(e){setError(e.message);}finally{setSaving(false);}};
 return <section className="settings-panel" aria-label="Studio Settings">
  <div className="studio-buttons"><h2>Settings</h2><button disabled={saving||testing} onClick={onClose}>Close Settings</button></div>
  <p>Credentials use Windows account encryption. Saved secrets are never displayed. API usage is billed by your providers; no ChatGPT or Codex subscription is used.</p>
  {error&&<pre className="studio-error" role="alert">{error}</pre>}
  {values&&<>
   <h3>Script planning and visual prompts</h3>
   <label>AI provider<select aria-label="AI provider" value={values.provider} onChange={e=>set('provider',e.target.value)}><option value="openai">OpenAI API</option><option value="qwen">Qwen API</option><option value="gemini">Google Gemini API</option></select></label>
   {values.provider==='openai'?<>{secret('openai_key','OpenAI API key')}{field('openai_model','OpenAI model')}</>:values.provider==='qwen'?<>{secret('qwen_key','Qwen API key')}{field('qwen_model','Qwen model')}{field('qwen_base_url','Qwen API base URL')}</>:<>
    {field('gemini_model','Gemini model name')}
    <p aria-label="Active Gemini key">Active API key number: {keyStatus?.active_key||1}</p>
    {[1,2,3,4,5,6].map(number=>{const status=keyStatus?.keys?.find(row=>row.number===number);return <div className="gemini-key" key={number}>
     {secret(`gemini_key_${number}`,`Gemini API Key ${number} (optional)`)}
     <small aria-label={`Gemini Key ${number} status`}>{status?.configured?(status.status||'untested'):'Not configured'} · {status?.requests||0} requests · {status?.input_tokens||0} input · {status?.output_tokens||0} output · {status?.cached_input_tokens||0} cached{status?.cooldown_until>Date.now()/1000?` · Eligible after ${new Date(status.cooldown_until*1000).toLocaleString()}`:''}{status?.error?` · ${status.error}`:''}</small>
     <button disabled={saving||testing} onClick={()=>test(number)}>Test Key {number}</button>
    </div>;})}
    <label><input type="checkbox" checked={!!values.gemini_pause_slack_enabled} onChange={e=>set('gemini_pause_slack_enabled',e.target.checked)}/> Notify Slack when Gemini credentials pause production (requires the saved webhook)</label>
    <p>Keys are optional; configure at least one for generation. Invalid/expired credentials can fail over sequentially. Quota, billing and project restrictions pause all keys. Restarting does not reset cooldowns. Model metadata tests do not verify generation quota.</p>
   </>}
   <small>Choose a model supporting structured JSON. OpenAI/Qwen require vision input for referenced prompts; Gemini receives text for segmentation and the character image only for visual prompts. Qwen keys must match the endpoint region.</small>
   <button disabled={saving||testing} onClick={test}>{testing?'Testing…':'Test API Connection'}</button>
   <small>Saves these settings, then checks authentication and model listing without generating text. This does not test generation quota or JSON support.</small>
   {connection&&<p role="status">{connection}</p>}
   <h3>API Usage</h3>
   {field('ai_input_token_budget','Per-video input token budget','number')}
   {field('ai_output_token_budget','Per-video output token budget','number')}
   {field('ai_request_output_limit','Per-request output token limit','number')}
   {field('visual_style','Visual style instructions')}
   <p>Prices for {values.provider}: USD per million tokens. Leave blank for unknown cost; enter your model/region pricing. These estimates are separate from provider billing.</p>
   {['input','output','cached'].map(kind=><label key={kind}>{kind} USD per million<input aria-label={`${kind} USD per million`} type="number" min="0" step="any" value={values[`${values.provider}_${kind}_usd_per_million`]??''} onChange={e=>set(`${values.provider}_${kind}_usd_per_million`,e.target.value===''?'':Number(e.target.value))}/></label>)}
   <label><input type="checkbox" checked={false} disabled/> Optional RTK API proxy — disabled (local daemon unavailable; compatibility unverified)</label>
   <small>Completed planning is cached locally. Requests contain only the needed scene text, style and reference. Limits reserve estimated input and capped output before submission; actual usage comes from provider responses. Unknown outcomes stop automatically. RTK terminal savings do not reduce API tokens.</small>
   <h3>Narration</h3>{secret('deepgram_key','Deepgram API key')}{field('deepgram_model','Deepgram voice/model')}
   <label>Deepgram endpoint<select aria-label="Deepgram endpoint" value={values.deepgram_endpoint} onChange={e=>set('deepgram_endpoint',e.target.value)}><option value="https://api.deepgram.com/v2/speak">v2 Speak</option><option value="https://api.deepgram.com/v1/speak">v1 Speak</option></select></label>
   {field('deepgram_speed','Narration speed','number')}
   <small>Existing local Deepgram credentials remain available for legacy projects. Enter a key here to store it securely for the new workflow.</small>
   <h3>Google Flow and character</h3>
   <p aria-label="Image provider">gflow-cli — exclusive image provider</p>
   {field('flow_project_url','Google Flow project URL')}
    {field('gflow_python','Isolated gflow Python runtime')}{field('gflow_version','Verified gflow version')}{field('gflow_home','Isolated gflow data directory')}{field('gflow_profile','gflow profile name')}
    <p role="status">Live generation {values.gflow_generation_enabled?'enabled':'disabled — provider restriction review and one-image acceptance approval required'}. Public CLI, visible Playwright Chrome, Direct Mode, Nano Banana 2.1, 16:9, x1, zero-credit cap. No proxy or experimental transport.</p>
    <button disabled={saving||testing} onClick={async()=>{setTesting(true);setError('');try{const r=await window.api.gflowHealth();setFlowHealth(r.gflow);}catch(e){setError(e.message);}finally{setTesting(false);}}}>Test Flow Authentication (no generation)</button>
    <button disabled={saving||testing} onClick={async()=>{setError('');try{await window.api.gflowLogin();}catch(e){setError(e.message);}}}>Open Isolated Flow Login</button>
    <small>Save changes before testing. Sign in manually. This never copies the older browser session or clears Google's restrictions.</small>
    {flowHealth&&<p role="status">gflow {flowHealth.version}: {flowHealth.authenticated?'Authenticated':'Login required'} · {flowHealth.message} · live generation compatibility unverified.</p>}
    <button disabled={saving||testing} onClick={async()=>{setTesting(true);setError('');try{setFlowUpdates((await window.api.gflowUpdates()).updates);}catch(e){setError(e.message);}finally{setTesting(false);}}}>Check Upstream Releases (no installation)</button>
    {flowUpdates&&<p role="status">{flowUpdates.status}: installed selection {flowUpdates.current}{flowUpdates.latest?` · upstream ${flowUpdates.latest} · ${flowUpdates.latest_verified?'verified':'not verified for Studio'}`:''}. {flowUpdates.message}</p>}
   {field('character_reference','Default character reference')}
   <button onClick={async()=>{const refs=await window.api.flowPickReferences();if(refs?.[0])set('character_reference',refs[0]);}}>Choose Default Character</button>
   <small>Uses the local Flow browser integration. Sign in normally; provider confirmations and uncertain jobs require review.</small>
   <h3>Completion notifications</h3>{secret('slack_webhook','Slack webhook')}
   <label><input type="checkbox" checked={!!values.slack_enabled} onChange={e=>set('slack_enabled',e.target.checked)} /> Notify Slack when the video and editable project are ready</label>
   <h3>Video defaults</h3>{field('width','Video width','number')}{field('height','Video height','number')}{field('fps','Video FPS','number')}
   <label>Image fit<select aria-label="Image fit" value={values.image_mode} onChange={e=>set('image_mode',e.target.value)}><option value="cover">Cover</option><option value="contain">Contain</option><option value="blur_pad">Blurred background</option></select></label>
   <button className="primary" disabled={saving||testing} onClick={save}>{saving?'Saving…':'Save Settings'}</button>
   {saved&&<p role="status">Settings saved with Windows encryption.</p>}
  </>}
 </section>;
}
