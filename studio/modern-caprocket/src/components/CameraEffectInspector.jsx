import React from 'react';
import {defaults} from '../cameraEffects.js';
export default function CameraEffectInspector({effect:c,project,dispatch}){
 const p={...defaults(c.fx),...c.params},glow=c.fx==='camera_glow';
 const set=patch=>dispatch({type:'update',track:'effect',id:c.id,patch});
 const params=patch=>{const next={...p,...patch};delete next.samples;delete next.positionSamples;delete next.animationDuration;set({params:next});};
 const number=(label,value,fn,min,max,step=.01)=><label className="field"><span>{label}</span><input aria-label={label} type="number" min={min} max={max} step={step} value={Number(value.toFixed(4))} onChange={e=>{if(e.target.value!==''){const v=Number(e.target.value);if(Number.isFinite(v))fn(Math.max(min,Math.min(max,v)));}}}/></label>;
 return <div className="fields camera-effect-settings"><div className="fx-head"><b>{glow?'Glow':c.fx==='camera_zoom_in'?'Zoom In':'Zoom Out'}</b><span>Effects track · target {project.media.find(m=>m.id===project.videoClips.find(v=>v.id===c.targetClipId)?.mediaId)?.name||'picture clip'}</span></div>
 <label className="field"><span>Effect enabled</span><input aria-label="Effect enabled" type="checkbox" checked={!c.disabled} onChange={e=>set({disabled:!e.target.checked})}/></label>
 {number('Start (s)',c.start,start=>set({start}),0,86400,.01)}
 {number('Duration (s)',c.duration,duration=>{set({duration,params:{...p,animationDuration:undefined,samples:undefined}})},.1,86400,.01)}
 {glow?<>{number('Glow intensity',p.intensity,intensity=>params({intensity}),0,1)}{number('Glow radius',p.radius,radius=>params({radius}),0,120,1)}<label className="field"><span>Glow color</span><input aria-label="Glow color" type="color" value={p.color} onChange={e=>params({color:e.target.value})}/></label></>:<>
 {number('Zoom intensity (%)',(Math.max(p.startScale,p.endScale)-1)*100,intensity=>params(c.fx==='camera_zoom_out'?{startScale:1+intensity/100,endScale:1}:{startScale:1,endScale:1+intensity/100}),0,200,.1)}
 {number('Start scale',p.startScale,startScale=>params({startScale}),1,3)}{number('End scale',p.endScale,endScale=>params({endScale}),1,3)}
 <label className="field"><span>Easing</span><select aria-label="Easing" value={p.easing} onChange={e=>params({easing:e.target.value})}><option value="linear">Linear</option><option value="in">Ease In</option><option value="out">Ease Out</option><option value="sine">Ease In Out Sine</option></select></label>
 {number('Focal point X',p.focalX,focalX=>params({focalX}),0,1)}{number('Focal point Y',p.focalY,focalY=>params({focalY}),0,1)}
 <p className="dim small">Start and end scale are held outside the animation span. Basic image scale and position remain independent.</p>{p.samples&&<p className="hint">Imported edited keyframes are preserved. Changing a zoom setting replaces them with this editable curve.</p>}</>}
 <div className="row-btns"><button className="btn" onClick={()=>set({params:{...defaults(c.fx),coverScale:p.coverScale||1},disabled:false})}>Reset</button><button className="btn" onClick={()=>dispatch({type:'duplicate',track:'effect',id:c.id,newId:crypto.randomUUID()})}>Duplicate effect</button></div>
 <button className="btn btn-danger" onClick={()=>dispatch({type:'delete',track:'effect',id:c.id})}>Remove effect</button></div>;
}
