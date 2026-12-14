const {execFile}=require('child_process');
function decode(ffmpeg,file,start,length){
  return new Promise((resolve,reject)=>execFile(ffmpeg,['-v','error','-ss',String(start),'-i',file,'-t',String(length),'-vn','-ac','1','-ar','8000','-f','s16le','pipe:1'],
    {windowsHide:true,encoding:'buffer',maxBuffer:256*1024,timeout:60000},(error,stdout,stderr)=>{
      if(error)return reject(new Error(`Audio decode failed: ${stderr.toString().slice(-1000)}`));
      if(!stdout.length)return reject(new Error('Export audio decoded to no samples'));
      resolve(stdout);
    }));
}
module.exports=async function validateAudio(project,output,total,ffmpeg){
  await decode(ffmpeg,output,0,Math.min(1,total));
  const clip=project.audioClips.length===1?project.audioClips[0]:null;
  const allStills=project.videoClips.every(c=>{
    const m=project.media.find(m=>m.id===c.mediaId);
    return m?.type==='image' || !m?.hasAudio || c.muted;
  });
  if(!clip || clip.muted || (clip.volume??1)<=0 || !allStills)return {decoded:true,compared:false,reason:'Intentional mute or additional audio mix'};
  const media=project.media.find(m=>m.id===clip.mediaId);
  const beginning=Math.max(0,clip.start),ending=Math.min(total,clip.start+clip.out-clip.in);
  if(ending<=beginning)return {decoded:true,compared:false,reason:'Audio clip outside exported range'};
  const length=Math.min(1.5,ending-beginning),samples=[];
  for(const fraction of [.1,.5,.9]){
    const start=beginning+(ending-beginning-length)*fraction;
    const [a,b]=await Promise.all([decode(ffmpeg,media.path,clip.in+start-clip.start,length),decode(ffmpeg,output,start,length)]);
    const count=Math.min(a.length,b.length)/2;let best={correlation:-1,sourceRms:0,outputRms:0,lagMs:0};
    // Seeking/resampling different codecs can shift the decoded sample phase by
    // one sample. Allow at most 1 ms; this does not hide timeline drift.
    for(let lag=-8;lag<=8;lag++){
      let aa=0,bb=0,ab=0,n=0;
      for(let i=Math.max(0,-lag);i<Math.min(count,count-lag);i++){const x=a.readInt16LE(i*2),y=b.readInt16LE((i+lag)*2);aa+=x*x;bb+=y*y;ab+=x*y;n++;}
      const correlation=aa&&bb?ab/Math.sqrt(aa*bb):0;
      if(correlation>best.correlation)best={correlation,sourceRms:Math.sqrt(aa/n),outputRms:Math.sqrt(bb/n),lagMs:lag/8};
    }
    samples.push({start,...best});
  }
  const audible=samples.filter(s=>s.sourceRms>2);
  if(!audible.length || audible.filter(s=>s.correlation>=.85).length<Math.min(2,audible.length))throw new Error(`Export audio does not match the intended narration: ${JSON.stringify(samples)}`);
  return {decoded:true,compared:true,source:media.path,samples};
};
