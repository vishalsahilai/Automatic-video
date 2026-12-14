import hashlib,json
from pathlib import Path
from urllib.error import HTTPError
import pytest
from money_atlas.planning import ScriptPlanner,PlannerAPI
from money_atlas.automation import VideoWorkflow,create_video
from money_atlas.config import Settings
from money_atlas.flow.batch import atomic,read,digest
from tests.integration.test_automation import preferences,MemoryStore,FixtureAPI


def legacy_identity(folder,script,title):
    atomic(folder/'identity.json',{'sha256':hashlib.sha256(json.dumps([script,title,'openai','old-model'],ensure_ascii=False).encode()).hexdigest(),'provider':'openai','model':'old-model'})


def test_partial_legacy_planning_switches_and_preserves_completed_boundaries(tmp_path):
    script='First scene. Second scene.';legacy_identity(tmp_path,script,'Title')
    atomic(tmp_path/'boundaries-000000.json',{'end_units':[1,2]})
    before=(tmp_path/'boundaries-000000.json').read_bytes()
    api=FixtureAPI();api.provider='qwen';api.model='new-model'
    lines,prompts=ScriptPlanner(api,tmp_path).plan(script,'Title')
    assert len(api.calls)==1 and 'scenes' in api.calls[0]
    assert (tmp_path/'boundaries-000000.json').read_bytes()==before
    assert ''.join(x['source_text'] for x in lines)==script
    saved={p.name:p.read_bytes() for p in tmp_path.glob('*.json') if p.name!='identity.json'}
    api.provider='openai';api.model='another-model'
    ScriptPlanner(api,tmp_path).plan(script,'Title')
    assert len(api.calls)==1
    assert all((tmp_path/name).read_bytes()==data for name,data in saved.items())
    assert read(tmp_path/'identity-before-provider-resume.json')['provider']=='openai'
    with pytest.raises(ValueError,match='Script/title'):ScriptPlanner(api,tmp_path).plan('Changed script.','Title')


def test_resume_reads_current_ai_settings_not_frozen_snapshot(tmp_path):
    old=preferences();root=create_video(tmp_path/'workspace','Title','Original script.',old)
    engine=tmp_path/'engine';engine.mkdir();atomic(engine/'flow-provider.json',{'provider':'replay','browser':{}})
    current=dict(old,provider='qwen',qwen_model='current-qwen',qwen_key='current-key',qwen_base_url='https://dashscope.aliyuncs.com/compatible-mode/v1',width=640)
    script_hash=digest(root/'input/script.txt');job_before=read(root/'automation/job.json');captured=[];events=[]
    def factory(prefs):
        captured.append(prefs.copy())
        raise RuntimeError('offline stop before API')
    w=VideoWorkflow(root,engine,Settings(),MemoryStore(current),planner_factory=factory,event=events.append,provider_factory=lambda *_:pytest.fail('Planning-only test must not generate images'))
    with pytest.raises(RuntimeError,match='offline stop'):w.run()
    p=captured[0]
    assert (p['provider'],p['qwen_model'],p['qwen_key'],p['qwen_base_url'])==('qwen','current-qwen','current-key',current['qwen_base_url'])
    assert p['width']==old['width']
    assert digest(root/'input/script.txt')==script_hash
    assert read(w.file)['preferences']==job_before['preferences']
    assert w.status()['active_ai']==dict(provider='qwen',model='current-qwen',base_url=current['qwen_base_url'])
    assert 'current-key' not in json.dumps(events)


@pytest.mark.parametrize('provider',['openai','qwen'])
def test_connection_non_generating_model_listing(provider):
    prefs=dict(preferences(),provider=provider,qwen_key='offline-qwen',qwen_model='selected')
    prefs[provider+'_model']='selected';calls=[]
    api=PlannerAPI(prefs,transport=lambda url,key,body:(calls.append((url,key,body)) or {'data':[{'id':'selected'}]}))
    result=api.test_connection()
    assert result['provider']==provider and calls[0][0].endswith('/models') and calls[0][2] is None
    assert 'key' not in json.dumps(result)
    api.transport=lambda *args:{'data':[{'id':'different'}]}
    with pytest.raises(ValueError,match='not listed'):api.test_connection()


def test_connection_429_is_safe_and_no_retry():
    count=[]
    def transport(*args):
        count.append(1);raise HTTPError('https://api.openai.com/v1/models',429,'secret error',{},None)
    with pytest.raises(RuntimeError,match='HTTP 429') as err:PlannerAPI(preferences(),transport=transport).test_connection()
    assert len(count)==1 and 'secret error' not in str(err.value)


@pytest.mark.parametrize('extension,format',[('png','PNG'),('jpg','JPEG'),('webp','WEBP')])
def test_project_character_copy_is_independent_and_retained(tmp_path,extension,format):
    import subprocess
    source=tmp_path/('other-character.'+extension);subprocess.run(['ffmpeg','-v','error','-y','-f','lavfi','-i','color=red:s=80x60','-frames:v','1',str(source)],check=True)
    prefs=preferences();prefs['character_reference']=str(source)
    root=create_video(tmp_path/'workspace','Other character','Exact original script.',prefs)
    project=read(root/'automation/job.json');ref=Path(project['preferences']['character_reference']);before=ref.read_bytes()
    assert ref.parent==root/'automation' and ref.suffix==source.suffix and before==source.read_bytes()
    subprocess.run(['ffmpeg','-v','error','-y','-f','lavfi','-i','color=blue:s=80x60','-frames:v','1',str(source)],check=True)
    assert ref.read_bytes()==before and digest(ref)==project['reference_sha256']
    other=create_video(tmp_path/'workspace','Different character','Another original script.',prefs)
    assert digest(Path(read(other/'automation/job.json')['preferences']['character_reference']))!=digest(ref)
    # Reopening the checkpoint recovers its own reference, independent of global defaults.
    assert Path(read(root/'automation/job.json')['preferences']['character_reference']).is_file()


def test_optional_reference_and_invalid_reference_preflight(tmp_path):
    prefs=dict(preferences(),character_reference='')
    root=create_video(tmp_path/'optional-workspace','Title','Script.',prefs)
    assert read(root/'automation/job.json')['reference_sha256'] is None
    bad=tmp_path/'fake.png';bad.write_bytes(b'not an image');prefs['character_reference']=str(bad)
    with pytest.raises(Exception):create_video(tmp_path/'workspace','Title','Script.',prefs)
    assert not (tmp_path/'workspace').exists()


@pytest.mark.parametrize('provider',['openai','qwen'])
def test_prompt_request_uses_selected_image_without_hardcoded_alex(provider,tmp_path):
    import subprocess
    import base64,io
    ref=tmp_path/'character.webp';subprocess.run(['ffmpeg','-v','error','-y','-f','lavfi','-i','color=red:s=100x80','-frames:v','1',str(ref)],check=True)
    prefs=dict(preferences(),provider=provider,qwen_key='offline-qwen',qwen_model='offline-vision',character_reference=str(ref))
    captured=[]
    def transport(url,key,payload):
        captured.append(payload)
        content=payload['messages'][1]['content']
        data=json.loads(content if isinstance(content,str) else content[0]['text'])
        response={'end_units':[1]} if 'units' in data else {'scenes':[{'scene_id':'001','prompt':'Selected red character at a market'}]}
        return {'choices':[{'message':{'content':json.dumps(response)}}]}
    ScriptPlanner(PlannerAPI(prefs,transport=transport),tmp_path/'plan').plan('Exact source words.','Title')
    assert isinstance(captured[0]['messages'][1]['content'],str)
    prompt=captured[1];content=prompt['messages'][1]['content'];assert content[1]['type']=='image_url'
    encoded=base64.b64decode(content[1]['image_url']['url'].split(',',1)[1]);assert encoded.startswith(b'\xff\xd8')
    pixels=subprocess.run(['ffmpeg','-v','error','-i','pipe:0','-vf','scale=1:1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],input=encoded,capture_output=True,check=True).stdout
    assert pixels[0]>240 and pixels[1]<20 and pixels[2]<20
    assert 'Alex' not in prompt['messages'][0]['content'] and 'navy blazer' not in prompt['messages'][0]['content']


def test_workflow_passes_project_reference_to_flow_not_current_default(tmp_path):
    from money_atlas.flow.provider import FlowFailure
    old=preferences();root=create_video(tmp_path/'workspace','Project-specific character','One scene.',old)
    frozen=Path(read(root/'automation/job.json')['preferences']['character_reference']);original=digest(frozen)
    current=dict(old,character_reference=str(Path(__file__).parents[1]/'fixtures/flow/002.png'))
    engine=tmp_path/'engine';engine.mkdir();atomic(engine/'flow-provider.json',{'provider':'replay','browser':{}})
    captured=[]
    class StopBeforeGeneration:
        def prepare(self,request):return {'status':'ready_for_confirmation'}
        def recover(self,request):return None
        def generate(self,request):
            captured.append(request);raise FlowFailure('offline stop before generation')
        def close(self):pass
    w=VideoWorkflow(root,engine,Settings(),MemoryStore(current),planner_factory=FixtureAPI,provider_factory=lambda *_:StopBeforeGeneration())
    with pytest.raises(RuntimeError,match='offline stop before generation'):w.run()
    assert w.status()['status']=='blocked' and len(captured)==1
    assert len(captured[0].references)==1 and digest(captured[0].references[0])==original
