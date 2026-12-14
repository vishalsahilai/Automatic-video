const fs=require('fs'),path=require('path');
const {runExport,probe}=require('../electron/ffmpeg.cjs');
const repo=path.join(require('os').homedir(),'Downloads/money-atlas-editor-main/money-atlas-editor-main');
const render=path.join(repo,'workspace/Video_027/render');
const project=JSON.parse(fs.readFileSync(path.join(render,'Video_027_CapRocket_Editable.fve.json')));
project.exportPreset='ultrafast';
const output=path.join(render,'Video_027_Studio_Export_Test.mp4');
const start=Date.now();let last=-1;
runExport(project,output,p=>{const value=Math.floor(p*20)*5;if(value!==last){last=value;console.log(value+'%');}}).promise.then(async()=>{
 const info=await probe(output);const report={output,seconds:(Date.now()-start)/1000,clips:project.videoClips.length,info};
 fs.writeFileSync(path.resolve('test-results/large-export.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}).catch(e=>{console.error(e.stack);process.exitCode=1;});
