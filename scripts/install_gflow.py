"""Install only the pinned optional provider into a fresh isolated environment."""
from pathlib import Path
import argparse,subprocess,sys,json

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--destination',type=Path,required=True);args=parser.parse_args()
    destination=args.destination.resolve()
    if destination.exists():raise SystemExit('Destination exists; choose a new directory. Existing gflow installations are never replaced.')
    subprocess.run([sys.executable,'-m','venv',str(destination)],check=True)
    python=destination/('Scripts/python.exe' if sys.platform=='win32' else 'bin/python')
    lock=Path(__file__).resolve().parents[1]/'engine/integrations/gflow-cli/requirements.lock.txt'
    subprocess.run([str(python),'-m','pip','install','--disable-pip-version-check','-r',str(lock)],check=True)
    result=subprocess.run([str(python),'-I','-c','import importlib.metadata;print(importlib.metadata.version("gflow-cli"))'],check=True,capture_output=True,text=True)
    if result.stdout.strip()!='0.118.0':raise SystemExit('Pinned version verification failed.')
    print(json.dumps({'python':str(python),'version':'0.118.0','login_required':True,'generation_enabled':False}))

if __name__=='__main__':main()
