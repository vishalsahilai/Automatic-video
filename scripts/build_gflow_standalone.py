"""Build beside an existing verified application; never overwrite production."""
from pathlib import Path
import argparse,hashlib,json,os,shutil,subprocess

def copy_tree(source,dest,ignore=None):
    # Bundled Playwright contains deep documentation paths. Use Windows' normal
    # extended-path form without changing system policy or excluding package files.
    def extended(value):
        value=str(Path(value).resolve())
        return '\\\\?\\'+value if os.name=='nt' and not value.startswith('\\\\?\\') else value
    shutil.copytree(extended(source),extended(dest),dirs_exist_ok=True,ignore=ignore or shutil.ignore_patterns('__pycache__','.git'))

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--baseline',type=Path,required=True);parser.add_argument('--gflow-venv',type=Path,required=True);parser.add_argument('--out',type=Path);args=parser.parse_args()
    root=Path(__file__).resolve().parents[1];out=(args.out or root/'studio/release/MoneyAtlasStudio-Standalone').resolve();baseline=args.baseline.resolve()
    if out.exists() or out==baseline or out.is_relative_to(baseline):raise SystemExit('Choose a new output directory; existing application builds are preserved.')
    if not (baseline/'BUNDLE_VERIFIED.json').is_file():raise SystemExit('Verified baseline application required.')
    rtk=os.environ.get('RTK_EXECUTABLE') or shutil.which('rtk')
    subprocess.run([rtk,'npm','run','build'] if rtk else ['npm.cmd','run','build'],cwd=root/'studio',check=True)
    if os.name=='nt':
        result=subprocess.run(['robocopy',str(baseline),str(out),'/E','/COPY:DAT','/R:1','/W:1','/MT:16','/XJ','/XD','google-flow-mcp','/NFL','/NDL','/NJH','/NJS','/NP'],capture_output=True)
        if result.returncode>=8:raise SystemExit('Baseline copy failed; production was not altered.')
    else:copy_tree(baseline,out)
    app=out/'resources/app';engine=out/'resources/engine'
    # Prune only the new, unreleased candidate. Baseline and recovery copies stay intact.
    for obsolete in (engine/'integrations/google-flow-mcp',engine/'src/money_atlas/flow/mcp.py',engine/'flow-provider.json',engine/'runtime/node.exe'):
        target=obsolete.resolve()
        if not target.is_relative_to(out) or target==out:raise SystemExit('Unsafe build cleanup target.')
        if target.is_dir():shutil.rmtree(target)
        elif target.exists():target.unlink()
    copy_tree(root/'studio/electron',app/'electron');copy_tree(root/'studio/dist',app/'dist');copy_tree(root/'engine/src',engine/'src')
    for stale in (engine/'src/money_atlas/flow/__pycache__').glob('mcp.*.pyc'):
        if not stale.resolve().is_relative_to(out):raise SystemExit('Unsafe bytecode cleanup target.')
        stale.unlink()
    if (engine/'integrations/google-flow-mcp').exists() or (engine/'src/money_atlas/flow/mcp.py').exists():raise SystemExit('Legacy provider was not removed from candidate.')
    runtime=engine/'integrations/gflow-cli/runtime'
    # Keep provider dependencies separate from narration/planning dependencies.
    copy_tree(engine/'runtime',runtime,shutil.ignore_patterns('site-packages','__pycache__','test','tests'))
    copy_tree(args.gflow_venv/'Lib/site-packages',runtime/'Lib/site-packages')
    # Editable engine launcher belongs only to the engine runtime, never this one.
    for p in (runtime/'Lib/site-packages').glob('__editable__*'):
        if p.is_file():p.unlink()
    env={k:v for k,v in os.environ.items() if not k.startswith(('CODEX','GFLOW_','FLOW_CLI_')) and k not in {'PYTHONHOME','PYTHONPATH','VIRTUAL_ENV'}}
    result=subprocess.run([str(runtime/'python.exe'),'-I','-c','import importlib.metadata; print(importlib.metadata.version("gflow-cli"))'],capture_output=True,text=True,env=env,check=True)
    if result.stdout.strip()!='0.118.0':raise SystemExit('Bundled gflow version mismatch.')
    guard=engine/'src/money_atlas/flow/gflow_guard.py'
    result=subprocess.run([str(runtime/'python.exe'),'-I',str(guard),'--money-atlas-guard-check'],capture_output=True,text=True,env=env,check=True)
    if json.loads(result.stdout)!={'guard':1,'version':'0.118.0'}:raise SystemExit('Bundled zero-credit quote guard failed verification.')
    files={str(p.relative_to(engine/'src')):hashlib.sha256(p.read_bytes()).hexdigest() for p in (engine/'src').rglob('*.py')}
    proof={'provider':'gflow-cli','version':'0.118.0','generation_enabled':False,'zero_credit_guard':True,'baseline_preserved':str(baseline),'engine_source_sha256':files,'isolated_provider_runtime':str(runtime)}
    (out/'GFLOW_BUILD_VERIFIED.json').write_text(json.dumps(proof,indent=2))
    print(json.dumps({'executable':str(out/'MoneyAtlasStudio.exe'),'gflow':'0.118.0','generation_enabled':False}))

if __name__=='__main__':main()
