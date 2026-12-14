const fs=require('fs'),path=require('path');
const {runExport,probe}=require('../electron/ffmpeg.cjs');
const project=JSON.parse(fs.readFileSync(path.join(require('os').homedir(),'Downloads/money-atlas-editor-main/money-atlas-editor-main/workspace/Video_027/render/Video_027_CapRocket_Editable.fve.json')));
project.width=320;project.height=180;project.textClips=[];project.exportPreset='ultrafast';
const output=path.resolve('test-results/full-clock-320.mp4');const start=Date.now();
runExport(project,output).promise.then(async()=>{
 const info=await probe(output);const report={output,seconds:(Date.now()-start)/1000,clips:project.videoClips.length,info};
 fs.writeFileSync(path.resolve('test-results/full-clock.json'),JSON.stringify(report,null,2));console.log('FULL CLOCK PASS',JSON.stringify(report));
}).catch(e=>{console.error(e.stack);process.exitCode=1;});
