"""Rebuild the existing standalone app with the tested Gemini recovery, no installs."""
from pathlib import Path
import argparse,datetime,hashlib,json,shutil
parser=argparse.ArgumentParser();parser.add_argument('--engine',type=Path,required=True);parser.add_argument('--backup',type=Path,required=True);args=parser.parse_args()
studio=Path(__file__).resolve().parents[1];bundle=studio/'release/MoneyAtlasStudio-Standalone'
if not (args.backup/'BUNDLE_VERIFIED.json').exists():raise RuntimeError('Pre-change backup is required.')
proof={}
for name in ['planning.py','api_usage.py','automation.py','secure_settings.py','studio_bridge.py','gemini.py','gemini_keys.py','gemini_recovery.py']:
 source=args.engine/'src/money_atlas'/name;target=bundle/'resources/engine/src/money_atlas'/name
 compile(source.read_text(encoding='utf-8-sig'),str(source),'exec');shutil.copy2(source,target);proof[name]=hashlib.sha256(target.read_bytes()).hexdigest()
for name in ['studio.cjs','preload.cjs']:shutil.copy2(studio/'electron'/name,bundle/'resources/app/electron'/name)
shutil.copytree(studio/'dist',bundle/'resources/app/dist',dirs_exist_ok=True)
shutil.copy2(args.engine/'docs/AUTONOMOUS_STUDIO.md',bundle/'GUIDE.md')
p=bundle/'BUNDLE_VERIFIED.json';state=json.loads(p.read_text());state['gemini_recovery_patch']={'built_at':datetime.datetime.now().isoformat(),'backup':str(args.backup),'paid_requests':0,'source_sha256':proof};p.write_text(json.dumps(state,indent=2))
print(bundle/'MoneyAtlasStudio.exe')
