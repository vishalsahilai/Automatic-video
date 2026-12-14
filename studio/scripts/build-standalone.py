"""Assemble existing local runtimes; no installer, dependency update or paid request."""
from pathlib import Path
import argparse,json,shutil,sys,subprocess,os,hashlib

def copy(src,dst):
    if src.is_dir():
        dst.mkdir(parents=True,exist_ok=True)
        for p in src.iterdir():
            if p.name not in {'__pycache__','.pytest_cache','.git'} and not p.name.endswith('.bak'):copy(p,dst/p.name)
    else:
        dst.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(src,dst)

def build():
    parser=argparse.ArgumentParser();parser.add_argument('--engine',type=Path,required=True);parser.add_argument('--out',type=Path)
    args=parser.parse_args();studio=Path(__file__).resolve().parents[1];engine=args.engine.resolve();out=(args.out or studio/'release/MoneyAtlasStudio-Standalone').resolve()
    if (out/'BUNDLE_VERIFIED.json').exists():raise RuntimeError('Use a new output directory; do not overwrite a verified standalone build.')
    runtime=out/'resources/engine/runtime';runtime.mkdir(parents=True,exist_ok=True)
    if not (out/'PYTHON-RUNTIME-ORIGIN.json').exists():
        base=Path(sys.base_prefix)
        for p in base.iterdir():
            if p.is_file() and (p.suffix.lower() in {'.exe','.dll','.zip'} or 'license' in p.name.lower()):copy(p,runtime/p.name)
        for folder in ['DLLs','Lib']:
            shutil.copytree(base/folder,runtime/folder,dirs_exist_ok=True,ignore=shutil.ignore_patterns('site-packages','__pycache__','test','tests'))
        copy(engine/'venv/Lib/site-packages',runtime/'Lib/site-packages')
        copy(Path(shutil.which('node')),runtime/'node.exe')
        (out/'PYTHON-RUNTIME-ORIGIN.json').write_text(json.dumps({'source':str(base),'existing_local_packages':True},indent=2))
    site=runtime/'Lib/site-packages'
    for p in site.glob('*'):
        # Remove only copied editable-install launchers inside this new bundle.
        if p.is_file() and (p.name.startswith('__editable__') or p.name.endswith('.egg-link')):
            if not p.resolve().is_relative_to(runtime.resolve()):raise RuntimeError('Bundle path safety check failed.')
            p.unlink()
    for p in site.glob('*.pth'):
        if p.name=='money_atlas_bundled.pth':continue
        content=p.read_text(encoding='utf8',errors='replace')
        if str(engine).lower() in content.lower() or '__editable__' in content:
            if not p.resolve().is_relative_to(runtime.resolve()):raise RuntimeError('Bundle path safety check failed.')
            p.unlink()
    (site/'money_atlas_bundled.pth').write_text('../../../src\n')
    packaged=out/'resources/engine'
    copy(engine/'src',packaged/'src');copy(engine/'assets',packaged/'assets')
    copy(engine/'integrations/google-flow-mcp',packaged/'integrations/google-flow-mcp')
    copy(studio/'node_modules/electron/dist',out)
    app=out/'resources/app'
    copy(studio/'electron',app/'electron');copy(studio/'dist',app/'dist')
    for name in ['ffmpeg-static','ffprobe-static','ws']:copy(studio/'node_modules'/name,app/'node_modules'/name)
    pkg=json.loads((studio/'package.json').read_text());pkg.update(name='money-atlas-studio',productName='Money Atlas Video Studio');(app/'package.json').write_text(json.dumps(pkg,indent=2))
    copy(studio/'release/CapRocket-MoneyAtlas',out/'resources/CapRocket')
    copy(out/'electron.exe',out/'MoneyAtlasStudio.exe')
    options=json.loads((engine/'flow-provider.json').read_text());options.update(node='runtime/node.exe',server='integrations/google-flow-mcp/dist/cli.js',reference_images=['assets/flow-references/alex-original.png'])
    options['browser']['userDataDir']=r'%LOCALAPPDATA%\MoneyAtlasStudio\FlowProfile';options['browser']['stateDir']='flow-state'
    options['browser']['cdpPort']=9467
    (packaged/'flow-provider.json').write_text(json.dumps(options,indent=2))
    (packaged/'.env').write_text('TTS_ENABLED=false\nSLACK_NOTIFICATIONS_ENABLED=false\nSLACK_PROGRESS_ENABLED=false\n')
    (out/'README.txt').write_text('Launch MoneyAtlasStudio.exe. Keep the entire folder together.\nPython, Node, FFmpeg and the modern CapRocket editor are bundled. Chrome and your own provider accounts/API keys are required. Configure Settings once, sign into Flow normally, then enter title and complete script. No Codex or ChatGPT subscription is required.\nAPI usage can be billed by your providers. Existing unresolved Flow jobs are never resubmitted automatically.\n')
    copy(engine/'docs/AUTONOMOUS_STUDIO.md',out/'GUIDE.md')
    license=Path(shutil.which('node')).parent/'LICENSE'
    if license.is_file():copy(license,runtime/'NODE-LICENSE.txt')
    env={k:v for k,v in os.environ.items() if k not in {'PYTHONHOME','PYTHONPATH','VIRTUAL_ENV'}}
    code="import sys,json,money_atlas,numpy,faster_whisper; print(json.dumps({'python':sys.executable,'prefix':sys.prefix,'engine':money_atlas.__file__,'numpy':numpy.__file__,'whisper':faster_whisper.__file__}))"
    result=subprocess.run([str(runtime/'python.exe'),'-I','-c',code],capture_output=True,text=True,env=env,timeout=180)
    if result.returncode:raise RuntimeError('Standalone Python validation failed: '+result.stderr[-2000:])
    proof=json.loads(result.stdout)
    for key in ['python','prefix','engine','numpy','whisper']:
        if not Path(proof[key]).resolve().is_relative_to(out):raise RuntimeError('Runtime escaped bundle: '+key)
    node=subprocess.check_output([str(runtime/'node.exe'),'--version'],text=True).strip();proof['node']=node
    (out/'BUNDLE_VERIFIED.json').write_text(json.dumps(proof,indent=2))
    print(json.dumps({'bundle':str(out),'verification':proof},indent=2))

if __name__=='__main__':build()
