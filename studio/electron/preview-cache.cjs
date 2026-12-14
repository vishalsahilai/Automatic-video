const fs=require('fs'),path=require('path'),crypto=require('crypto');
const {spawn}=require('child_process');
const {pathToFileURL}=require('url');
const {ffmpegPath}=require('./ffmpeg.cjs');
module.exports=function createPreviewCache(directory){
  fs.mkdirSync(directory,{recursive:true});
  const pending=new Map(),queue=[];let active=0;
  function pump(){
    if(active>=2 || !queue.length)return;
    const job=queue.shift();active++;
    const proc=spawn(ffmpegPath,['-y','-v','error','-threads','1','-i',job.file,'-frames:v','1','-vf','scale=960:540:force_original_aspect_ratio=decrease','-threads','1','-q:v','4',job.output],{windowsHide:true});
    let error='';proc.stderr.on('data',d=>{error=(error+d).slice(-2000);});
    let finished=false;
    const finish=(err)=>{if(finished)return;finished=true;active--;pending.delete(job.output);if(err){try{fs.unlinkSync(job.output);}catch{}job.reject(err);}else job.resolve(pathToFileURL(job.output).href);pump();};
    proc.on('error',finish);proc.on('close',code=>finish(code===0?null:new Error(error||`Preview conversion exited ${code}`)));pump();
  }
  return async (file,priority=false)=>{
    if(!/\.(png|jpe?g|webp|bmp|tiff?)$/i.test(file))throw new Error('Preview cache accepts still images only');
    const stat=await fs.promises.stat(file);
    const key=crypto.createHash('sha256').update(`${path.resolve(file)}:${stat.size}:${stat.mtimeMs}:960x540-v1`).digest('hex');
    const output=path.join(directory,key+'.jpg');
    if(fs.existsSync(output) && !pending.has(output))return pathToFileURL(output).href;
    if(!pending.has(output))pending.set(output,new Promise((resolve,reject)=>{queue[priority?'unshift':'push']({file,output,resolve,reject});setImmediate(pump);}));
    return pending.get(output);
  };
};
