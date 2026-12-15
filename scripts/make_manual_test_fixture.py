"""Seed a disposable local acceptance project from cached audio; no service calls."""
from pathlib import Path
import argparse,hashlib,json,shutil,sys


def main():
    p=argparse.ArgumentParser();p.add_argument('--engine',type=Path,required=True);p.add_argument('--project',type=Path,required=True);p.add_argument('--output',type=Path,required=True);a=p.parse_args()
    sys.path.insert(0,str(a.engine/'src'))
    from money_atlas.planning import ScriptPlanner
    from money_atlas.checkpoints import atomic
    root=a.project.resolve();cache=Path(r'C:\Users\sahil\MoneyAtlasTests\accept-20261213-134228\workspace\FLOW_COMPAT')
    class Fixture:
        provider='offline';model='cached-fixture'
        def json(self,instruction,data):
            if 'units' in data:return {'end_units':[x['id'] for x in data['units']]}
            return {'scenes':[{'scene_id':x['scene_id'],'prompt':'Saved offline image prompt '+x['scene_id']} for x in data['scenes']]}
    script=(root/'input/script.txt').read_text(encoding='utf8')
    ScriptPlanner(Fixture(),root/'automation/planning').plan(script,'Manual acceptance')
    (root/'tts').mkdir(exist_ok=True);shutil.copy2(cache/'input/narration.wav',root/'tts/narration.wav');shutil.copytree(cache/'transcription',root/'transcription')
    a.output.mkdir(parents=True,exist_ok=True);files=[]
    for i in range(1,4):
        dest=a.output/f'L{i:03d}.png';shutil.copy2(Path(__file__).resolve().parents[1]/f'engine/tests/fixtures/flow/{i:03d}.png',dest);files.append(str(dest))
    atomic(root/'flow/mcp-state/jobs/uncertain.json',{'phase':'sent','job_id':'offline-preserved-history'})
    fingerprint={str(f.relative_to(root)):hashlib.sha256(f.read_bytes()).hexdigest() for f in (root/'automation/planning').rglob('*.json')}
    print(json.dumps({'files':files,'cached_planning':fingerprint,'audio_sha256':hashlib.sha256((root/'tts/narration.wav').read_bytes()).hexdigest()}))


if __name__=='__main__':main()
