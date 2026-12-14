"""Explicit live test: one short Deepgram narration and offline cached Whisper."""
import json, os, shutil, subprocess, sys
from pathlib import Path
from money_atlas.config import _read_env_file

repo=Path(__file__).resolve().parents[1]
envroot=repo/'test-results/live-generation-env'
root=envroot/'workspace/STUDIO_LIVE_001'
images=root/'input/images';images.mkdir(parents=True,exist_ok=True)
lines=['Every budget starts with a plan.', 'Track your income and your spending.',
       'Review each purchase before you pay.', 'Small habits can help you save.']
for i in range(1,5):shutil.copy2(repo/f'workspace/Video_027/input/images27/{i:03d}.png',images/f'L{i:03d}.png')
(root/'input/lines.txt').write_text('\n'.join(f'LINE {i:02d}: "{line}"' for i,line in enumerate(lines,1)),encoding='utf-8')
(root/'input/script.txt').write_text(' '.join(lines),encoding='utf-8')
(envroot/'.env').write_text('MONEY_ATLAS_WORKSPACE=workspace\nTTS_ENABLED=true\nVIDEO_WIDTH=640\nVIDEO_HEIGHT=360\nVIDEO_FPS=30\nVIDEO_PRESET=ultrafast\nVIDEO_CRF=28\nWHISPER_MODEL=small.en\nWHISPER_DEVICE=cpu\nWHISPER_COMPUTE_TYPE=int8\nSLACK_NOTIFICATIONS_ENABLED=false\nSLACK_PROGRESS_ENABLED=false\n')
# Credentials remain in the original .env and this child process environment.
# They are never copied into the fixture or printed.
configuration=_read_env_file(repo/'.env')
env={**os.environ,**{key:value for key,value in configuration.items() if key.startswith(('TTS_','DEEPGRAM_'))},
     'PYTHONPATH':str(repo/'src'),'PYTHONIOENCODING':'utf-8','HF_HUB_OFFLINE':'1'}
result=subprocess.run([sys.executable,'-u','-m','money_atlas.studio_bridge','generate','STUDIO_LIVE_001'],cwd=envroot,env=env,capture_output=True,text=True)
(envroot/'worker.jsonl').write_text(result.stdout,encoding='utf-8')
messages=[json.loads(line) for line in result.stdout.splitlines()]
for message in messages:
    if message['type'] in {'stage','error'}:print(json.dumps(message))
assert result.returncode==0, 'Live generation failed; inspect the redacted worker log'
assert messages[-1]['type']=='result'
print('LIVE GENERATION PASS (fresh Deepgram, offline cached Whisper, four images)')
