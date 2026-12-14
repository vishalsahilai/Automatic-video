"""Restore exact licensed font dependencies from the verified existing bundle."""
from pathlib import Path
import argparse,hashlib,json,shutil

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--baseline',type=Path,required=True);parser.add_argument('--verify-only',action='store_true');args=parser.parse_args()
    root=Path(__file__).resolve().parents[1]/'studio/modern-caprocket';base=args.baseline.resolve()
    if not (base/'BUNDLE_VERIFIED.json').exists():raise SystemExit('A verified baseline is required.')
    records=json.loads((root/'native-fonts.manifest.json').read_text())
    for row in records:
        source=(base/row['baseline_path']).resolve();target=root/'src/native-fonts'/row['target']
        if not source.is_relative_to(base) or Path(row['target']).name!=row['target']:raise SystemExit('Invalid font manifest path.')
        sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
        if not source.is_file() or sha(source)!=row['sha256']:raise SystemExit('Baseline font verification failed: '+row['target'])
        if target.exists() and sha(target)!=row['sha256']:raise SystemExit('Existing modified font preserved: '+str(target))
        if not args.verify_only and not target.exists():target.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(source,target)
    print(f'{len(records)} exact native font dependencies verified; production baseline unchanged.')

if __name__=='__main__':main()
