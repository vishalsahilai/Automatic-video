// Installed v2 runtime export integration; no installed files are changed.
module.exports=function install(){
 const electron=process.mainModule.require('electron'),fs=process.mainModule.require('fs'),path=process.mainModule.require('path'),os=process.mainModule.require('os'),{spawn}=process.mainModule.require('child_process');
 const handlers=electron.ipcMain._invokeHandlers;
 if(global.__atlasShortExportInstalled)return true;
 const original=handlers.get('export:run'),cancel=handlers.get('export:cancel'),abort=handlers.get('export:abort');if(!original)throw Error('Native export handler unavailable');
 electron.ipcMain.removeHandler('export:cancel');electron.ipcMain.handle('export:cancel',(event)=>{global.__atlasExportJob?.cancel();return cancel(event)});
 electron.ipcMain.removeHandler('export:run');
 electron.ipcMain.handle('export:run',async(event,project,target,textFrames,stickerPngs={})=>{
  if((!project.moneyAtlasModern&&!(project.effectClips||[]).some(e=>['camera_zoom_in','camera_zoom_out','camera_glow'].includes(e.fx))) || (project.videoClips.length<24 && !(project.height>=2160&&project.videoClips.length>=2)))return original(event,project,target,textFrames,stickerPngs);
  if(global.__atlasResolveFxProject)project=global.__atlasResolveFxProject(project);
  const safe=!project.overlayClips?.length&&!project.stickerClips?.length&&project.videoClips.every(c=>!c.gap&&(!c.transition||c.transition.type==='none'||c.transition.id==='none'));
  if(!safe){await abort(event,target.frameDir);global.__atlasClearFx?.();return {ok:false,error:'Large bounded exports currently require a main picture track without overlay/sticker tracks, gaps or transitions. Zoom, Glow, captions, narration and native picture effects are retained. Export shorter sections for other track arrangements.'};}
  const native=process.mainModule.require(path.join(path.dirname(process.mainModule.filename),'ffmpeg.cjs'));
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'ma-'));let active=null,canceled=false;
  global.__atlasExportJob={cancel(){canceled=true;active?.cancel?.();active?.kill?.()}};
  const run=args=>new Promise((resolve,reject)=>{if(canceled)return reject(Error('Canceled'));const p=spawn(native.ffmpegPath,native.graphFile(args,directory),{windowsHide:true,stdio:['ignore','ignore','pipe']});active=p;let err='';p.stderr.on('data',d=>{err=(err+d).slice(-3000)});p.on('error',reject);p.on('close',code=>code===0?resolve():reject(Error(err||'FFmpeg stopped '+code)))});
  try{
   const media=project.media.map((m,index)=>{const file=path.join(directory,String(index).padStart(3,'0')+path.extname(m.path));try{fs.linkSync(m.path,file)}catch{fs.copyFileSync(m.path,file)}return {...m,path:file}});
   project={...project,media};
   const batch=project.height>=2160?2:project.height>=1080?4:8;
   const clips=project.videoClips,total=clips.reduce((s,c)=>s+(c.out-c.in)/(c.speed||1),0);let start=0;const parts=[];
   const textFile=path.join(target.frameDir,'text.mov');
   for(let first=0;first<clips.length;first+=batch){
    if(canceled)throw Error('Canceled');const selected=clips.slice(first,first+batch),duration=selected.reduce((s,c)=>s+(c.out-c.in)/(c.speed||1),0),ids=new Set(selected.map(c=>c.id));
    let overlay;
    if(textFrames>0&&fs.existsSync(textFile)){const file=path.join(directory,'text-part.mov');await run(['-y','-v','error','-ss',String(start),'-i',textFile,'-t',String(duration),'-an','-c:v','copy','-avoid_negative_ts','make_zero',file]);overlay={file,count:Math.round(duration*project.fps)}}
    const part=path.join(directory,'part-'+parts.length+'.mp4');
    const subset={...project,videoClips:selected.map(c=>({...c,muted:true})),audioClips:[],textClips:[],textOverlay:overlay,
     maskImages:Object.fromEntries(Object.entries(project.maskImages||{}).filter(([id])=>ids.has(id))),decoImages:Object.fromEntries(Object.entries(project.decoImages||{}).filter(([id])=>ids.has(id)))};
    active=native.runExport(subset,part,p=>event.sender.send('export:progress',(start+p*duration)/total),{});await active.promise;parts.push(part);start+=duration;
   }
   const list=path.join(directory,'parts.txt');fs.writeFileSync(list,parts.map(file=>"file '"+file.replace(/\\/g,'/').replace(/'/g,"'\\''")+"'").join('\n'));
   const audio=path.join(directory,'audio.m4a');await run(native.buildAudioExportArgs(project,audio,'m4a'));
   await run(['-y','-v','error','-f','concat','-safe','0','-i',list,'-i',audio,'-map','0:v:0','-map','1:a:0','-c','copy','-t',String(total),'-movflags','+faststart',target.file]);
   event.sender.send('export:progress',1);return {ok:true,file:target.file};
  }catch(error){return canceled?{canceled:true}:{ok:false,error:error.message}}
  finally{delete global.__atlasExportJob;await abort(event,target.frameDir);global.__atlasClearFx?.();for(const name of fs.readdirSync(directory)){const file=path.join(directory,name);if(fs.statSync(file).isFile())fs.unlinkSync(file)}fs.rmdirSync(directory)}
 });global.__atlasShortExportInstalled=true;return true;
};
