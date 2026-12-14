from pathlib import Path
import argparse,json,shutil,hashlib,datetime
parser=argparse.ArgumentParser();parser.add_argument('--engine',type=Path,required=True);parser.add_argument('--backup',type=Path,required=True);args=parser.parse_args()
studio=Path(__file__).resolve().parents[1];bundle=studio/'release/MoneyAtlasStudio-Standalone'
if not (args.backup/'BUNDLE_VERIFIED.json').exists():raise RuntimeError('Verified pre-change backup is required.')
source=args.engine/'integrations/google-flow-mcp';target=bundle/'resources/engine/integrations/google-flow-mcp'
for folder in ['src','dist','scripts']:shutil.copytree(source/folder,target/folder,dirs_exist_ok=True)
shutil.copy2(args.engine/'src/money_atlas/flow/batch.py',bundle/'resources/engine/src/money_atlas/flow/batch.py')
shutil.copy2(args.engine/'docs/AUTONOMOUS_STUDIO.md',bundle/'GUIDE.md')
proof={str(p.relative_to(source)):hashlib.sha256(p.read_bytes()).hexdigest() for folder in ['src','dist'] for p in (source/folder).rglob('*') if p.is_file()}
for name,digest in proof.items():
 if hashlib.sha256((target/name).read_bytes()).hexdigest()!=digest:raise RuntimeError('Packaged Flow file differs.')
p=bundle/'BUNDLE_VERIFIED.json';data=json.loads(p.read_text());data['flow_ui_patch']={'built_at':datetime.datetime.now().isoformat(),'backup':str(args.backup),'sha256':proof,'generation_requests':0};p.write_text(json.dumps(data,indent=2));print(bundle/'MoneyAtlasStudio.exe')
