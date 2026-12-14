"""Offline acceptance using only the bundle's Python/imports and cached media."""
import argparse,json,os,shutil,sys
from pathlib import Path
from money_atlas.automation import create_video,VideoWorkflow
from money_atlas.secure_settings import DEFAULTS
from money_atlas.config import Settings
from money_atlas.flow.replay import ReplayImageProvider
from money_atlas.flow.batch import digest
from money_atlas.media import FFmpeg
from money_atlas.transcription import transcription_fingerprint
from money_atlas.validation import validate_output
from money_atlas.models import Timeline
from money_atlas.audio_validation import compare_narration

parser=argparse.ArgumentParser();parser.add_argument('--bundle',type=Path,required=True);parser.add_argument('--output',type=Path,required=True);parser.add_argument('--cached',type=Path,required=True);parser.add_argument('--images',type=Path,required=True);args=parser.parse_args()
bundle=args.bundle.resolve();engine=bundle/'resources/engine';out=args.output.resolve();out.mkdir(parents=True,exist_ok=False)
os.environ['HF_HUB_OFFLINE']='1';os.environ['TRANSFORMERS_OFFLINE']='1'
fixtures=out/'fixtures';fixtures.mkdir()
for name in ['001.png','002.png','003.png']:shutil.copy2(args.images/name,fixtures/name)
ffmpeg=str(bundle/'resources/app/node_modules/ffmpeg-static/ffmpeg.exe');ffprobe=str(bundle/'resources/app/node_modules/ffprobe-static/bin/win32/x64/ffprobe.exe')
prefs=dict(DEFAULTS,provider='openai',openai_key='offline-fixture',openai_model='offline-fixture',deepgram_key='offline-fixture',
           character_reference=str(engine/'assets/flow-references/alex-original.png'),flow_project_url='https://flow.google.com/project/offline-test',
           width=640,height=360,slack_enabled=True,slack_webhook='https://hooks.slack.com/services/OFFLINE/TEST/fixture')
class Store:
    def load(self):return dict(prefs)
class API:
    provider='openai';model='offline-fixture'
    def __init__(self):self.calls=0
    def json(self,instruction,data):
        self.calls+=1
        if 'units' in data:return {'end_units':[row['id'] for row in data['units']]}
        return {'scenes':[{'scene_id':row['scene_id'],'prompt':'Offline visual fixture '+row['scene_id']} for row in data['scenes']]}
script=(args.cached/'input/script.txt').read_text(encoding='utf8');project=create_video(out/'workspace','Offline standalone workflow',script,prefs)
shutil.copy2(args.cached/'input/narration.wav',project/'input/narration.wav')
media=FFmpeg(ffmpeg,ffprobe);canonical=media.prepare_canonical_audio(project/'input/narration.wav',project/'transcription/canonical.wav')
words=json.loads((args.cached/'transcription/whisper.json').read_text())['words'];key=transcription_fingerprint(canonical,'small.en','cpu','int8',True,'en')
(canonical.parent/'whisper.json').write_text(json.dumps({'fingerprint':key,'words':words}))
from money_atlas.pipeline import Pipeline
def pipeline(settings,id):return Pipeline(settings.override(tts_enabled=False),id)
api=API();notifications=[]
def notify(url,body,timeout):
    assert (project/'render'/f'{project.name}_CapRocket_Effects.caprocket.json').exists()
    notifications.append(json.loads(body));return 200,'ok'
workflow=VideoWorkflow(project,engine,Settings(workspace=project.parent,ffmpeg=ffmpeg,ffprobe=ffprobe,preset='ultrafast',crf=26,caption_font_size=24),Store(),
    planner_factory=lambda _:api,provider_factory=lambda *_:ReplayImageProvider(fixtures),pipeline_factory=pipeline,notifier=notify)
assert workflow.run()['status']=='awaiting_review'
state=json.loads(workflow.file.read_text());native=json.loads(Path(state['editable']).read_text());timeline=Timeline.from_dict(json.loads((project/'timing/timeline.json').read_text()))
info=validate_output(Path(state['final']),timeline,Settings(width=640,height=360,fps=30,ffmpeg=ffmpeg,ffprobe=ffprobe))
audio=compare_narration(canonical,Path(state['final']),timeline.audio_duration,ffmpeg);assert audio['passed']
calls=api.calls;sha=digest(Path(state['final']));workflow.run();assert api.calls==calls and digest(Path(state['final']))==sha and len(notifications)==1
assert all(Path(m['path']).exists() for m in native['media'])
assert len(native['videoClips'])==len(native['textClips'])==3 and len(native['audioClips'])==1
import money_atlas,numpy,faster_whisper
result={'status':'OFFLINE_STANDALONE_ACCEPTANCE_PASSED','python':sys.executable,'engine_module':money_atlas.__file__,'numpy_module':numpy.__file__,
        'whisper_module':faster_whisper.__file__,'project':str(project),'final':state['final'],'editable':state['editable'],'validation':info,
        'audio_validation':audio,'images':3,'captions':3,'audio_tracks':1,'effects':len(native['effectClips']),'planner_fixture_calls':api.calls,
        'notification_fixture_calls':len(notifications),'billable_api_calls':0,'new_google_generations':0,'resume_repeated_completed_steps':False}
for key in ['python','engine_module','numpy_module','whisper_module']:assert Path(result[key]).resolve().is_relative_to(bundle)
(out/'standalone-workflow-results.json').write_text(json.dumps(result,indent=2));print(json.dumps(result,indent=2))
