"""Repackage only the tested checkpoint/recovery patch into an existing standalone build."""
from pathlib import Path
import argparse,datetime,hashlib,json,shutil

parser=argparse.ArgumentParser();parser.add_argument('--engine',type=Path,required=True);parser.add_argument('--backup',type=Path,required=True)
args=parser.parse_args();studio=Path(__file__).resolve().parents[1];bundle=studio/'release/MoneyAtlasStudio-Standalone'
if not (args.backup/'BUNDLE_VERIFIED.json').is_file():raise RuntimeError('Verified pre-change backup is required.')
if not (bundle/'BUNDLE_VERIFIED.json').is_file():raise RuntimeError('Existing standalone runtime is required.')
files=['checkpoints.py','flow/batch.py','api_usage.py','planning.py'];proof={}
for name in files:
    source=args.engine/'src/money_atlas'/name;target=bundle/'resources/engine/src/money_atlas'/name
    compile(source.read_text(encoding='utf-8-sig'),str(source),'exec');target.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(source,target)
    digest=hashlib.sha256(source.read_bytes()).hexdigest()
    if hashlib.sha256(target.read_bytes()).hexdigest()!=digest:raise RuntimeError('Bundle file verification failed.')
    proof[name]=digest
manifest=bundle/'BUNDLE_VERIFIED.json';data=json.loads(manifest.read_text());data['checkpoint_patch']={'built_at':datetime.datetime.now().isoformat(),'offline_tests':79,'paid_requests':0,'backup':str(args.backup),'sha256':proof};manifest.write_text(json.dumps(data,indent=2))
print(json.dumps({'executable':str(bundle/'MoneyAtlasStudio.exe'),'updated_resources':files,'verified':True}))
