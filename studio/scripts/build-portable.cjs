// Assemble the installed Electron runtime with the built app and Windows tools.
const fs=require('fs'),path=require('path');
const crypto=require('crypto');
function same(src,dst){if(!fs.existsSync(dst)||fs.statSync(src).size!==fs.statSync(dst).size)return false;const a=fs.openSync(src,'r'),b=fs.openSync(dst,'r'),x=Buffer.allocUnsafe(1024*1024),y=Buffer.allocUnsafe(x.length);try{let n;while((n=fs.readSync(a,x,0,x.length,null))>0){if(fs.readSync(b,y,0,n,null)!==n||!x.subarray(0,n).equals(y.subarray(0,n)))return false;}return true;}finally{fs.closeSync(a);fs.closeSync(b)}}
function copy(src,dst){if(fs.statSync(src).isDirectory()){fs.mkdirSync(dst,{recursive:true});for(const n of fs.readdirSync(src))if(!n.endsWith('.bak'))copy(path.join(src,n),path.join(dst,n));return;}if(same(src,dst))return;fs.mkdirSync(path.dirname(dst),{recursive:true});fs.copyFileSync(src,dst);}
const root=path.resolve(__dirname,'..');
const out=path.join(root,'release/MoneyAtlasStudio');
fs.mkdirSync(out,{recursive:true});
copy(path.join(root,'node_modules/electron/dist'),out);
const app=path.join(out,'resources/app');fs.mkdirSync(app,{recursive:true});
for(const dir of ['electron','dist'])copy(path.join(root,dir),path.join(app,dir));
const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json')));pkg.name='money-atlas-studio';pkg.productName='Money Atlas Video Studio';
fs.writeFileSync(path.join(app,'package.json'),JSON.stringify(pkg,null,2));
for(const name of ['ffmpeg-static','ffprobe-static']){
 const src=path.join(root,'node_modules',name),dest=path.join(app,'node_modules',name);fs.mkdirSync(dest,{recursive:true});
 for(const file of ['index.js','package.json','LICENSE','README.md','ffmpeg.exe.LICENSE','ffmpeg.exe.README'])if(fs.existsSync(path.join(src,file)))fs.copyFileSync(path.join(src,file),path.join(dest,file));
 if(name==='ffmpeg-static')fs.copyFileSync(path.join(src,'ffmpeg.exe'),path.join(dest,'ffmpeg.exe'));
 else fs.cpSync(path.join(src,'bin/win32/x64'),path.join(dest,'bin/win32/x64'),{recursive:true});
}
copy(path.join(root,'node_modules/ws'),path.join(app,'node_modules/ws'));
copy(path.join(out,'electron.exe'),path.join(out,'MoneyAtlasStudio.exe'));
fs.writeFileSync(path.join(out,'README.txt'),'Open MoneyAtlasStudio.exe. Keep this entire folder together.\r\nEditing and MP4 export open the modern CapRocket Camera Effects build in the adjacent CapRocket-MoneyAtlas folder. Generation uses the local Money Atlas repository and its Python virtual environment.\r\nChoose Open Existing Workspace if you move the Python repository.\r\nThis is an unsigned portable Windows build, not a self-contained Python distribution.\r\n');
console.log(out);
// Inventory every packaged file so generated runtime assets are reviewable too.
function files(directory){return fs.readdirSync(directory,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?files(path.join(directory,entry.name)):[path.join(directory,entry.name)]);}
(async()=>{
 const manifest=[];
 for(const file of files(out).filter(file=>path.basename(file)!=='BUILD-MANIFEST.json').sort()){
   const hash=crypto.createHash('sha256');
   for await(const chunk of fs.createReadStream(file))hash.update(chunk);
   manifest.push({path:path.relative(out,file).replace(/\\/g,'/'),bytes:fs.statSync(file).size,sha256:hash.digest('hex')});
 }
 fs.writeFileSync(path.join(out,'BUILD-MANIFEST.json'),JSON.stringify({builtAt:new Date().toISOString(),files:manifest},null,2));
})().catch(error=>{console.error(error);process.exitCode=1;});
