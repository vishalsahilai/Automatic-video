const fs=require('fs'),path=require('path'),assert=require('assert');
const {execFileSync}=require('child_process');
const {runExport,ffmpegPath,probe}=require(process.env.ATLAS_EXPORT_MODULE || '../electron/ffmpeg.cjs');
(async()=>{
 const repo=path.join(require('os').homedir(),'Downloads/money-atlas-editor-main/money-atlas-editor-main');
 const input=JSON.parse(fs.readFileSync(path.join(repo,'workspace/Video_027/render/Video_027_CapRocket_Editable.fve.json'),'utf8'));
 const dir=path.resolve('test-results/stills');fs.mkdirSync(dir,{recursive:true});
 const p={...input,width:640,height:360,videoClips:input.videoClips.slice(0,4),textClips:input.textClips.slice(0,4).map(t=>({...t,size:24,outline:1}))};
 p.videoClips[0].zoom={...p.videoClips[0].zoom,start:1,end:1.10};
 p.videoClips[1].zoom={...p.videoClips[1].zoom,start:1.10,end:1};
 p.textClips[0].glow={enabled:true,color:'#55ffcc',strength:.6,blur:12};
 p.videoClips[0].glow={enabled:true,color:'#55ffcc',strength:.4,blur:12};
 const duration=p.videoClips.reduce((s,c)=>s+c.out-c.in,0);p.audioClips=p.audioClips.map(a=>({...a,out:duration}));
 const used=new Set([...p.videoClips,...p.audioClips].map(c=>c.mediaId));p.media=p.media.filter(m=>used.has(m.id));
 const saved=path.join(dir,'project.fve.json');fs.writeFileSync(saved,JSON.stringify(p,null,2));
 assert.deepStrictEqual(JSON.parse(fs.readFileSync(saved)),p);
 const out=path.join(dir,'edited.mp4');await runExport(p,out).promise;
 const info=await probe(out);assert.equal(info.width,640);assert.equal(info.height,360);assert(info.hasAudio);assert(Math.abs(info.duration-duration)<.1);
 const pcm=(file,extra=[])=>execFileSync(ffmpegPath,['-v','error','-i',file,...extra,'-t',String(duration),'-vn','-ac','1','-ar','8000','-f','s16le','pipe:1'],{maxBuffer:16*1024*1024});
 const source=pcm(p.media.find(m=>m.type==='audio').path),actual=pcm(out);
 let dot=0,a2=0,b2=0;const count=Math.min(source.length,actual.length)/2;
 for(let i=0;i<count;i++){let a=source.readInt16LE(i*2),b=actual.readInt16LE(i*2);dot+=a*b;a2+=a*a;b2+=b*b;}
 const correlation=dot/Math.sqrt(a2*b2);assert(correlation>.9,`Narration correlation ${correlation}`);
 for(const [name,t] of [['start',.3],['zoom',2.5],['out',5.5]])execFileSync(ffmpegPath,['-y','-v','error','-ss',String(t),'-i',out,'-frames:v','1',path.join(dir,name+'.png')]);
 fs.writeFileSync(path.join(dir,'results.json'),JSON.stringify({info,duration,correlation,saveReopen:true,clips:p.videoClips.length,output:out},null,2));
 console.log('STUDIO EXPORT PASS',JSON.stringify({info,correlation,duration}));
})().catch(e=>{console.error(e);process.exitCode=1;});
