"""Install only the pinned optional provider into a fresh isolated environment."""
from pathlib import Path
import argparse,subprocess,sys,json

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--destination',type=Path,required=True);parser.add_argument('--version',default='0.118.0');args=parser.parse_args()
    root=Path(__file__).resolve().parents[1]
    profile=json.loads((root/'engine/src/money_atlas/flow/gflow_verified.json').read_text())['versions'].get(args.version)
    if not profile or profile.get('guard_contract')!=1:raise SystemExit('Unverified version; no environment was created or dependencies installed.')
    lock=(root/profile['requirements']).resolve()
    if not lock.is_relative_to(root) or not lock.is_file():raise SystemExit('Reviewed dependency lock missing.')
    destination=args.destination.resolve()
    if destination.exists():raise SystemExit('Destination exists; choose a new directory. Existing gflow installations are never replaced.')
    subprocess.run([sys.executable,'-m','venv',str(destination)],check=True)
    python=destination/('Scripts/python.exe' if sys.platform=='win32' else 'bin/python')
    subprocess.run([str(python),'-m','pip','install','--disable-pip-version-check','-r',str(lock)],check=True)
    result=subprocess.run([str(python),'-I','-c','import importlib.metadata;print(importlib.metadata.version("gflow-cli"))'],check=True,capture_output=True,text=True)
    if result.stdout.strip()!=args.version:raise SystemExit('Pinned version verification failed.')
    print(json.dumps({'python':str(python),'version':args.version,'login_required':True,'generation_enabled':False}))

if __name__=='__main__':main()
