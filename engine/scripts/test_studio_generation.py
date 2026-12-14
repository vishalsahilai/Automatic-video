"""Exercise the actual Studio worker using cached speech from four real lines."""
import json, os, shutil, subprocess, sys
from pathlib import Path
from money_atlas.config import Settings
from money_atlas.media import FFmpeg
from money_atlas.transcription import transcription_fingerprint

repo=Path(__file__).resolve().parents[1]
source=repo/'workspace/Video_027'
envroot=repo/'test-results/generation-env'
root=envroot/'workspace/STUDIO_TEST_001'
images=root/'input/images';images.mkdir(parents=True,exist_ok=True)
entries=json.loads((source/'timing/timeline.json').read_text())['entries'][:4]
duration=entries[-1]['end_frame']/30
for i,e in enumerate(entries,1):shutil.copy2(source/'input'/e['image'],images/f'L{i:03d}.png')
(root/'input/lines.txt').write_text('\n'.join(f'LINE {i:02d}: "{e["text"]}"' for i,e in enumerate(entries,1)),encoding='utf-8')
(root/'input/script.txt').write_text(' '.join(e['text'] for e in entries),encoding='utf-8')
audio=root/'input/narration.wav'
subprocess.run(['ffmpeg','-y','-v','error','-i',str(source/'transcription/canonical.wav'),'-t',str(duration),str(audio)],check=True)
canonical=root/'transcription/canonical.wav';canonical.parent.mkdir(exist_ok=True)
FFmpeg().prepare_canonical_audio(audio,canonical)
words=json.loads((source/'transcription/whisper.json').read_text())['words']
key=transcription_fingerprint(canonical,'small.en','cpu','int8',True,'en')
(canonical.parent/'whisper.json').write_text(json.dumps({'fingerprint':key,'words':[w for w in words if w['start']<duration]}))
(envroot/'.env').write_text('MONEY_ATLAS_WORKSPACE=workspace\nTTS_ENABLED=false\nVIDEO_WIDTH=640\nVIDEO_HEIGHT=360\nVIDEO_FPS=30\nVIDEO_PRESET=ultrafast\nVIDEO_CRF=28\nSLACK_NOTIFICATIONS_ENABLED=false\nSLACK_PROGRESS_ENABLED=false\n')
env={**os.environ,'PYTHONPATH':str(repo/'src'),'PYTHONIOENCODING':'utf-8'}
result=subprocess.run([sys.executable,'-u','-m','money_atlas.studio_bridge','generate','STUDIO_TEST_001'],cwd=envroot,env=env,capture_output=True,text=True)
(envroot/'worker.jsonl').write_text(result.stdout,encoding='utf-8')
print(result.stdout[-5000:]);print(result.stderr)
assert result.returncode==0,'Studio generation failed; see worker.jsonl'
messages=[json.loads(s) for s in result.stdout.splitlines()]
assert messages[-1]['type']=='result'
assert (root/'render/STUDIO_TEST_001_final.mp4').is_file()
assert (root/'render/STUDIO_TEST_001_CapRocket_Editable.fve.json').is_file()
print('STUDIO GENERATION PASS (real cached speech; no external requests)')
