// Non-invasive integration with the modern CapRocket 2.0 application.
// The original installed application is preserved. Both inspector sockets are
// ephemeral loopback-only, on an isolated Studio-managed application profile.
const fs=require('fs'),path=require('path'),os=require('os');
const {spawn}=require('child_process');
const CDP=require('./cdp-client.cjs');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
class ModernCapRocket {
  constructor(directory,{exe}={}){
    this.directory=directory;fs.mkdirSync(directory,{recursive:true});
    this.profile=path.join(directory,'profile');this.sessionFile=path.join(directory,'session.json');
    this.exe=exe || path.resolve(__dirname,'../../../../CapRocket-MoneyAtlas/CapRocket.exe');
    if(!exe&&!fs.existsSync(this.exe))this.exe=path.resolve(__dirname,'../release/CapRocket-MoneyAtlas/CapRocket.exe');
    if(!exe&&!fs.existsSync(this.exe))throw new Error('The modern CapRocket camera-effects build is missing; run build-modern-caprocket.cjs.');
  }
  async connect(session){
    const main=await CDP.connect(session.mainUrl);
    try{
      const info=await main.evaluate(`({exe:process.execPath,version:process.mainModule.require('electron').app.getVersion(),profile:process.mainModule.require('electron').app.getPath('userData')})`);
      if(path.resolve(info.exe).toLowerCase()!==path.resolve(this.exe).toLowerCase() || path.resolve(info.profile).toLowerCase()!==path.resolve(this.profile).toLowerCase())throw new Error('CapRocket identity/profile mismatch');
      if(info.version!=='2.0.0')throw new Error('This adapter requires the inspected CapRocket 2.0.0 schema; found '+info.version);
      const edition=await main.evaluate('global.__atlasCameraEdition||0');if(!edition)throw new Error('Native camera-effects edition is required');
      const targets=await fetch('http://127.0.0.1:'+session.port+'/json/list').then(r=>r.json());
      const expected=path.join(path.dirname(this.exe),fs.existsSync(path.join(path.dirname(this.exe),'resources/app/dist/index.html'))?'resources/app/dist/index.html':'resources/app.asar/dist/index.html').replace(/\\/g,'/').toLowerCase();
      const target=targets.find(t=>t.type==='page' && decodeURIComponent(t.url).replace('file:///','').toLowerCase()===expected);
      if(!target)throw new Error('Modern CapRocket editor target not found');
      const renderer=await CDP.connect(target.webSocketDebuggerUrl);
      for(let i=0;i<100;i++){
        if(await renderer.evaluate(`!!(window.__fve?.exportData && document.querySelector('button[aria-label="Open"]'))`)){
          const compatibility=fs.readFileSync(path.join(__dirname,'modern-export-compat.cjs'),'utf8').replace('module.exports=','').replace(/;\s*$/,'');
          await main.evaluate('('+compatibility+')()');
          return {main,renderer,info,session};
        }
        await sleep(100);
      }
      renderer.close();throw new Error('Modern CapRocket did not finish initializing');
    }catch(error){main.close();throw error;}
  }
  async ensure(){
    if(!fs.existsSync(this.exe))throw new Error('Modern CapRocket executable missing: '+this.exe);
    try{return await this.connect(JSON.parse(fs.readFileSync(this.sessionFile,'utf8')));}catch{}
    fs.mkdirSync(this.profile,{recursive:true});
    const env={...process.env};for(const key of ['FVE_SMOKE','FVE_SMOKE_MODE','VITE_DEV_SERVER_URL','ELECTRON_RUN_AS_NODE','NODE_OPTIONS','ATLAS_SMOKE'])delete env[key];
    const child=spawn(this.exe,['--inspect=0','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--user-data-dir='+this.profile],{env,windowsHide:true,stdio:['ignore','ignore','pipe']});
    let stderr='',spawnError;child.on('error',error=>{spawnError=error;});
    child.stderr.on('data',data=>{stderr=(stderr+data.toString()).slice(-16000);});
    let session;
    for(let i=0;i<300;i++){
      if(spawnError)throw spawnError;
      const node=/Debugger listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s]+)/.exec(stderr);
      const chrome=/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(stderr);
      if(node && chrome){session={mainUrl:node[1],port:Number(chrome[1]),pid:child.pid,exe:this.exe};break;}
      if(child.exitCode!==null)throw new Error('CapRocket exited before its integration interface initialized');
      await sleep(100);
    }
    if(!session)throw new Error('Modern CapRocket did not expose its local integration endpoints');
    fs.writeFileSync(this.sessionFile,JSON.stringify(session,null,2));
    return this.connect(session);
  }
  async dialog(connection,kind,file){
    const method=kind==='open'?'showOpenDialog':'showSaveDialog';
    const title=kind==='open'?'Open project':kind==='export'?'Export video':'Save project';
    return connection.main.evaluate(`(()=>{const dialog=process.mainModule.require('electron').dialog;
      if(global.__atlasDialogReset)global.__atlasDialogReset();
      const original=dialog[${JSON.stringify(method)}];let timer;
      const restore=()=>{dialog[${JSON.stringify(method)}]=original;clearTimeout(timer);delete global.__atlasDialogReset;};
      global.__atlasDialogReset=restore;
      dialog[${JSON.stringify(method)}]=function(...args){const options=args[args.length-1]||{};
        if(options.title===${JSON.stringify(title)} || (${JSON.stringify(kind)}==='save' && options.title==='Save project as')){restore();return Promise.resolve(${JSON.stringify(kind==='open'?{canceled:false,filePaths:[file]}:{canceled:false,filePath:file})});}
        return original.apply(this,args);};timer=setTimeout(restore,15000);return true;})()`);
  }
  async open(file,{exportNow=false,forceOpen=false}={}){
    file=path.resolve(file);const project=JSON.parse(fs.readFileSync(file,'utf8'));
    if(!project.moneyAtlasModern && project.videoClips.some(c=>c.zoom || c.glow))throw new Error('Legacy zoom/glow schema detected. Select the Money Atlas project and use Edit in CapRocket to convert it.');
    for(const m of project.media)if(!fs.existsSync(m.path))throw new Error('Missing project media: '+m.path);
    const c=await this.ensure();
    try{
      const current=await c.renderer.evaluate(`window.__fve.exportData().project`);
      const same=!forceOpen && current.moneyAtlasModern && current.moneyAtlasModern.projectId===project.moneyAtlasModern?.projectId && current.moneyAtlasModern.sourceHash===project.moneyAtlasModern?.sourceHash;
      if(!same){
        await c.renderer.evaluate(`window.__fve.pause()`);await sleep(1100);
        const recovery=await c.renderer.evaluate(`JSON.parse(localStorage.getItem('caprocket.recovery') || 'null')`);
        if(recovery?.project?.media?.length){const history=path.join(this.directory,'session-backups');fs.mkdirSync(history,{recursive:true});fs.writeFileSync(path.join(history,'project-'+Date.now()+'.caprocket.json'),JSON.stringify(recovery.project,null,2));}
        await this.dialog(c,'open',file);
        await c.renderer.evaluate(`document.querySelector('button[aria-label="Open"]').click()`);
        let loaded=false;
        for(let i=0;i<300;i++){
          loaded=await c.renderer.evaluate(`(()=>{const p=window.__fve.exportData().project;return p.name===${JSON.stringify(project.name)} && p.media.length===${project.media.length} && p.videoClips.length===${project.videoClips.length};})()`);
          if(loaded)break;await sleep(100);
        }
        if(!loaded)throw new Error('CapRocket opened but did not load the requested project');
        await c.renderer.evaluate(`window.__fve.seek(0);window.__fve.tab('media')`);
      }
      await c.main.evaluate(`(()=>{const w=process.mainModule.require('electron').BrowserWindow.getAllWindows()[0];if(w.isMinimized())w.restore();w.show();w.focus();return true;})()`);
      if(exportNow)await c.renderer.evaluate(`void window.__fve.exportNow()`);
      return {external:true,executable:this.exe,version:c.info.version,projectFile:file,project:project.name,images:project.videoClips.length,captions:project.textClips.length,reused:!!same,notes:project.moneyAtlasModern?.notes || []};
    }finally{
      await c.main.evaluate(`if(global.__atlasDialogReset)global.__atlasDialogReset()`).catch(()=>{});
      c.renderer.close();c.main.close();
    }
  }
}
module.exports=ModernCapRocket;
