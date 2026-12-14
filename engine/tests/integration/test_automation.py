import copy
import json
import os
import shutil
from pathlib import Path
import pytest
from money_atlas.secure_settings import SettingsStore,DEFAULTS,qwen_endpoint
from money_atlas.planning import PlannerAPI,ScriptPlanner,source_units
from money_atlas.automation import create_video,VideoWorkflow
from money_atlas.config import Settings
from money_atlas.flow.batch import digest,read,atomic
from money_atlas.flow.replay import ReplayImageProvider
from money_atlas.flow.mcp import GoogleFlowProvider

FIXTURES=Path(__file__).parents[1]/'fixtures/flow'

def preferences():
    return dict(DEFAULTS,openai_key='offline-openai-key',openai_model='offline-model',deepgram_key='offline-deepgram-key',
                image_provider='google-flow-mcp',character_reference=str(FIXTURES/'alex.png'),flow_project_url='https://flow.google.com/project/offline-test',
                width=320,height=180,slack_enabled=True,slack_webhook='https://hooks.slack.com/services/OFFLINE/TEST/fixture')

class MemoryStore:
    def __init__(self,values):self.values=values
    def load(self):return copy.deepcopy(self.values)

class FixtureAPI:
    provider='openai';model='offline-model'
    def __init__(self,prefs=None):self.calls=[]
    def json(self,instruction,data):
        self.calls.append(data)
        if 'units' in data:return {'end_units':[u['id'] for u in data['units']]}
        return {'scenes':[{'scene_id':s['scene_id'],'prompt':'Alex scene '+s['scene_id']} for s in data['scenes']]}

@pytest.mark.skipif(os.name!='nt',reason='Windows DPAPI')
def test_windows_settings_encrypt_and_never_echo_secrets(tmp_path):
    store=SettingsStore(tmp_path/'settings.dpapi',engine=tmp_path)
    public=store.save(preferences())
    raw=store.path.read_bytes()
    assert b'offline-openai-key' not in raw and b'hooks.slack' not in raw
    assert 'openai_key' not in public and public['configured']['openai_key']
    assert store.load()['deepgram_key']=='offline-deepgram-key'
    store.save({'openai_key':''})
    assert store.load()['openai_key']=='offline-openai-key'
    store.save({'clear_secrets':['openai_key']})
    assert not store.public()['configured']['openai_key']
    store.path.write_bytes(b'corrupted')
    with pytest.raises(RuntimeError,match='decrypt'):store.load()

@pytest.mark.parametrize('script',[' \nMarkets grew 3.5%. Alex said, “Keep it.”\r\nThen wait!', 'One sentence.\n\nNext one?', ' '.join(['word']*100)])
def test_segmentation_preserves_every_source_character(tmp_path,script):
    assert ''.join(u['text'] for u in source_units(script))==script
    api=FixtureAPI();planner=ScriptPlanner(api,tmp_path)
    lines,prompts=planner.plan(script,'Title')
    assert ''.join(line['source_text'] for line in lines)==script
    assert len(lines)==len(prompts)
    calls=len(api.calls);assert planner.plan(script,'Title')==(lines,prompts);assert len(api.calls)==calls

def test_rewritten_or_missing_lines_are_rejected(tmp_path):
    api=FixtureAPI();api.json=lambda *args:{'lines':['rewritten']}
    with pytest.raises(ValueError,match='coverage'):ScriptPlanner(api,tmp_path).plan('Original words.','Title')

def test_invalid_prompt_mapping_stops_before_images(tmp_path):
    api=FixtureAPI();original=api.json
    api.json=lambda instruction,data:original(instruction,data) if 'units' in data else {'scenes':[]}
    with pytest.raises(ValueError,match='scene IDs'):ScriptPlanner(api,tmp_path).plan('Keep the source.','Title')

@pytest.mark.parametrize('provider',['openai','qwen'])
def test_selected_api_contract_and_no_key_in_request_body(provider):
    prefs=preferences();prefs.update(provider=provider,qwen_key='offline-qwen-key',qwen_model='offline-model')
    captured=[]
    def transport(url,key,payload):
        captured.append((url,key,payload));return {'choices':[{'message':{'content':'{"end_units":[1]}'}}]}
    api=PlannerAPI(prefs,transport=transport);assert api.json('Return boundaries',{})=={'end_units':[1]}
    url,key,body=captured[0]
    assert key not in json.dumps(body)
    assert body['response_format']=={'type':'json_object'}
    assert url.startswith('https://api.openai.com/') if provider=='openai' else url.startswith('https://dashscope-intl.aliyuncs.com/')

def test_api_keys_cannot_be_sent_to_an_arbitrary_host():
    with pytest.raises(ValueError):qwen_endpoint('https://attacker.invalid/compatible-mode/v1')
    assert qwen_endpoint('https://workspace1.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1').endswith('/chat/completions')

def test_legacy_flow_job_never_connects_or_resubmits(tmp_path):
    from money_atlas.flow.provider import ImageRequest,FlowFailure
    options=tmp_path/'provider.json';atomic(options,{'node':'unused','server':'unused','browser':{}})
    project=tmp_path/'VIDEO';provider=GoogleFlowProvider(options,project)
    req=ImageRequest('001','same prompt',(), 'https://flow.google.com/project/offline',project/'downloads')
    job={'kind':'image','phase':'sent','project_url':req.project_url,'output_dir':str(req.output_dir),'job_id':'legacy-unresolved'}
    atomic(provider.jobs/'legacy.json',job)
    provider.connect=lambda *args:pytest.fail('Legacy job must not open browser')
    with pytest.raises(FlowFailure,match='legacy Flow job'):provider.recover(req)
    assert read(provider.jobs/'legacy.json')==job

def test_full_workflow_cached_audio_editable_export_and_resume(tmp_path):
    # Reuse the validated 8.9-second cached real narration, not a paid TTS request.
    cached=Path(r'C:\Users\sahil\MoneyAtlasTests\accept-20261213-134228\workspace\FLOW_COMPAT')
    if not cached.exists():pytest.skip('Local cached-audio acceptance fixture is not available')
    prefs=preferences();script=(cached/'input/script.txt').read_text(encoding='utf8')
    engine=tmp_path/'engine';engine.mkdir();atomic(engine/'flow-provider.json',{'provider':'replay','fixtures':str(FIXTURES),'browser':{}})
    root=create_video(tmp_path/'workspace','Offline automatic test',script,prefs)
    shutil.copy2(cached/'input/narration.wav',root/'input/narration.wav');shutil.copytree(cached/'transcription',root/'transcription')
    from money_atlas.pipeline import Pipeline
    def pipeline_factory(settings,project_id):return Pipeline(settings.override(tts_enabled=False),project_id)
    api=FixtureAPI();notices=[];events=[]
    def notify(url,body,timeout):
        assert (root/'render'/f'{root.name}_CapRocket_Effects.caprocket.json').is_file()
        assert '<!channel>' not in body.decode();notices.append(json.loads(body));return 200,'ok'
    workflow=VideoWorkflow(root,engine,Settings(workspace=root.parent,preset='ultrafast',crf=28,caption_font_size=16),MemoryStore(prefs),
        event=events.append,planner_factory=lambda _:api,provider_factory=lambda *_:ReplayImageProvider(FIXTURES),pipeline_factory=pipeline_factory,notifier=notify)
    assert workflow.run()['status']=='awaiting_review'
    state=read(workflow.file);native=json.loads(Path(state['editable']).read_text())
    assert len(native['videoClips'])==len(native['textClips'])==3 and len(native['audioClips'])==1
    assert len(notices)==1 and notices[0]['text']
    assert (root/'input/script.txt').read_text(encoding='utf8')==script
    count=len(api.calls);sha=digest(Path(state['final']))
    assert workflow.run()['status']=='awaiting_review' and len(api.calls)==count and len(notices)==1
    assert digest(Path(state['final']))==sha
    assert workflow.approve()['status']=='approved'
    assert any(e['stage']=='Generating scene images' for e in events)
    # Pause at a stage boundary; no API call happens before the requested pause.
    second=create_video(tmp_path/'workspace','Pause test','A short script.',prefs)
    other=VideoWorkflow(second,engine,Settings(),MemoryStore(prefs),planner_factory=lambda _:api)
    def stop(state):
        if state['stage']=='Planning scenes':other.control('pause')
    other.event=stop
    assert other.run()['status']=='paused' and len(api.calls)==count
