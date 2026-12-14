const fs=require('fs'),path=require('path');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
module.exports=async (win,app,dir)=>{
  win.show();win.focus();
  fs.mkdirSync(dir,{recursive:true});
  const wc=win.webContents,errors=[];
  wc.on('console-message',(_e,level,message)=>{if(level>=3)errors.push(message);});
  const run=js=>wc.executeJavaScript(js);
  const checks={};
  try {
    await wait(2500);
    const config=await run(`window.api.studioConfig()`);
    if(process.env.ATLAS_SMOKE_MODE==='create'){
      const dialog=require('electron').dialog,original=dialog.showOpenDialog;
      const source=path.join(config.root,'workspace/STUDIO_TEST_001/input');
      const id='STUDIO_COPY_TEST_'+Date.now();
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[source]});
      try{
        const result=await run(`window.api.studioCreate(${JSON.stringify(id)})`);
        checks.createdProject=fs.existsSync(path.join(result.project.root,'input/script.txt')) && fs.readdirSync(path.join(result.project.root,'input/images')).length===4;
      }finally{dialog.showOpenDialog=original;}
    }
    checks.dashboard=await run(`document.body.textContent.includes(${JSON.stringify(config.projectId || 'Video_027')})`);
    if(process.env.ATLAS_SMOKE_MODE==='generate'){
      await run(`document.querySelectorAll('button').forEach(b=>{if(b.textContent==='Generate Video')b.click();})`);
      for(let i=0;i<90;i++){await wait(500);if(await run(`document.querySelector('.studio-status')?.textContent.includes('Ready for editing')`)){checks.generatedFromUI=true;break;}}
      if(!checks.generatedFromUI)throw new Error(await run(`document.querySelector('.studio-error')?.textContent || 'Generation timed out'`));
    }
    for(let i=0;i<100;i++){
      if(await run(`Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='Edit in CapRocket' && !b.disabled)`))break;
      await wait(100);
    }
    checks.finalPlayer=await run(`!!document.querySelector('.studio-final')?.src`);
    await wc.executeJavaScript(`document.querySelector('.studio-final').play()`,true);await wait(900);
    checks.finalPlayback=await run(`(()=>{const v=document.querySelector('.studio-final');return {time:v.currentTime,width:v.videoWidth,height:v.videoHeight,muted:v.muted,volume:v.volume,error:v.error?.message};})()`);
    await run(`document.querySelector('.studio-final').pause()`);
    await run(`document.querySelectorAll('button').forEach(b=>{if(b.textContent==='Edit in CapRocket')b.click();})`);
    for(let i=0;i<100;i++){
      await wait(100);
      if(await run(`window.__fve.getProject().videoClips.length>0 && !!document.querySelector('.stage img')?.naturalWidth`))break;
    }
    checks.imageLoaded=await run(`!!document.querySelector('.stage img')?.naturalWidth`);
    checks.mediaPlayers=await run(`document.querySelectorAll('.stage video').length`);
    checks.clipCount=await run(`window.__fve.getProject().videoClips.length`);
    checks.captionCount=await run(`window.__fve.getProject().textClips.length`);
    checks.visibleTimelineClips=await run(`document.querySelectorAll('.clip').length`);
    checks.zoom=await run(`document.querySelector('.stage img').style.transform`);
    await run(`window.__fve.seek(1.5)`);await wait(200);
    fs.writeFileSync(path.join(dir,'editor.png'),(await win.capturePage()).toPNG());
    const performance=await run(`(async()=>{const duration=window.__fve.getProject().videoClips.reduce((s,c)=>s+c.out-c.in,0);const measure=async()=>{let worst=0,timeouts=0;for(let i=0;i<12;i++){const start=performance.now();window.__fve.seek(i*(duration-.1)/12);await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));let ready=false;for(let j=0;j<200;j++){const img=document.querySelector('.stage img');if(img.complete && img.naturalWidth && img.style.opacity!=='0'){ready=true;break;}await new Promise(r=>setTimeout(r,20));}if(!ready)timeouts++;worst=Math.max(worst,performance.now()-start);}return {worst,timeouts};};const cold=await measure(),warm=await measure();return {worstSeekMs:cold.worst,warmSeekMs:warm.worst,previewTimeouts:cold.timeouts+warm.timeouts,previewWidth:document.querySelector('.stage img').naturalWidth};})()`);
    Object.assign(checks,performance);
    await run(`window.__fve.seek(1);window.__fve.play()`);await wait(1800);
    await run(`window.__fve.pause()`);await wait(150);
    checks.timecode=await run(`document.querySelector('.tc').textContent`);
    checks.audio=await run(`Array.from(document.querySelectorAll('.stage audio')).map(e=>({ready:e.readyState,time:e.currentTime,duration:e.duration,muted:e.muted,volume:e.volume,error:e.error?.message}))`);
    checks.memory=await run(`window.performance.memory ? {usedJSHeapSize:window.performance.memory.usedJSHeapSize} : {}`);
    checks.errors=errors;
    const snapshot=await run(`JSON.stringify(window.__fve.getProject())`);
    await wc.executeJavaScript(`window.__fve.seek(1);window.__fve.dispatch({type:'update',track:'audio',id:window.__fve.getProject().audioClips[0].id,patch:{volume:2}});window.__fve.play()`,true);
    await wait(800);
    checks.boostedAudio=await run(`window.__fve.audioLevels()[0]`);
    await run(`window.__fve.pause();window.__fve.dispatch({type:'update',track:'audio',id:window.__fve.getProject().audioClips[0].id,patch:{volume:1}})`);
    const reopened=JSON.parse(snapshot);
    reopened.videoClips[0].zoom.end=1.1;
    reopened.textClips[0].glow={enabled:true,color:'#55ffcc',strength:.6,blur:12};
    reopened.audioClips[0].id+='_reopened';
    const saved=path.join(dir,'reopened.fve.json');fs.writeFileSync(saved,JSON.stringify(reopened));
    await run(`window.__previousAudio=document.querySelector('.stage audio');window.__fve.play()`);await wait(250);
    require('child_process').spawn(process.execPath,[...(process.defaultApp?[app.getAppPath()]:[]),'--project',saved],{windowsHide:true,stdio:'ignore'});
    await wait(1500);
    checks.secondInstance=await run(`({zoom:window.__fve.getProject().videoClips[0].zoom.end,glow:window.__fve.getProject().textClips[0].glow.enabled})`);
    checks.saveReopen=checks.secondInstance.zoom===1.1 && checks.secondInstance.glow===true;
    checks.previousAudioStopped=await run(`window.__previousAudio.paused`);
    await run(`window.__fve.seek(1.5)`);await wait(250);
    fs.writeFileSync(path.join(dir,'reopened.png'),(await win.capturePage()).toPNG());
    require('child_process').spawn(process.execPath,[...(process.defaultApp?[app.getAppPath()]:[]),'--studio-root',config.root,'--project-id',config.projectId || 'Video_027'],{windowsHide:true,stdio:'ignore'});
    for(let i=0;i<50;i++){
      await wait(100);
      if(await run(`document.querySelector('.studio-dashboard').getBoundingClientRect().width>0 && document.querySelector('.studio-detail h1').textContent===${JSON.stringify(config.projectId || 'Video_027')}`)){checks.cliProjectSelection=true;break;}
    }
    fs.writeFileSync(path.join(dir,'dashboard.png'),(await win.capturePage()).toPNG());
  }catch(e){checks.error=String(e.stack||e);}
  fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(checks,null,2));
  app.quit();
};
