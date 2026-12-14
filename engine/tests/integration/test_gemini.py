"""Gemini provider integration: mock transports only; never calls Google."""
import copy
import io
import json
from pathlib import Path
from email.utils import formatdate
from urllib.error import HTTPError,URLError
import pytest
from money_atlas.gemini import GeminiAPI
from money_atlas.gemini_keys import GeminiKeys,GeminiUnavailable,classify_error
from money_atlas.planning import make_planner,ScriptPlanner,PlannerAPI
from money_atlas.api_usage import UsageLedger
from money_atlas.secure_settings import SettingsStore,SECRETS
from money_atlas.automation import create_video,VideoWorkflow
from money_atlas.config import Settings
from money_atlas.checkpoints import atomic,read
from tests.integration.test_automation import preferences,MemoryStore


def prefs(tmp_path,keys=6):
    value=dict(preferences(),provider='gemini',gemini_model='gemini-offline-test',_gemini_state_path=str(tmp_path/'gemini-state.json'))
    for n in range(1,7):value[f'gemini_key_{n}']=f'never-live-key-{n}' if n<=keys else ''
    return value


def answer(data):
    return {'candidates':[{'finishReason':'STOP','content':{'parts':[{'text':json.dumps(data)}]}}],
            'usageMetadata':{'promptTokenCount':100,'candidatesTokenCount':20,'thoughtsTokenCount':5,'cachedContentTokenCount':30}}


def reject(code=400,reason='API_KEY_INVALID',headers=None,extra=None):
    details=[{'@type':'type.googleapis.com/google.rpc.ErrorInfo','reason':reason}]
    if extra:details.extend(extra)
    return HTTPError('https://generativelanguage.googleapis.com/v1beta/models/test:generateContent',code,'UNSAFE never-live-key-1',headers or {},io.BytesIO(json.dumps({'error':{'message':'UNSAFE never-live-key-1','details':details}}).encode()))


def api(tmp_path,transport,clock=None,keys=6):
    p=prefs(tmp_path,keys);result=GeminiAPI(p,transport=transport,**({'clock':clock} if clock else {}));result.ledger=UsageLedger(tmp_path/'planning',result.settings);return result


def test_factory_selects_all_three_without_changing_existing_contract(tmp_path):
    p=prefs(tmp_path)
    assert isinstance(make_planner(p),GeminiAPI)
    for name in ('openai','qwen'):
        old=dict(p,provider=name,qwen_key='offline',qwen_model='offline')
        assert type(make_planner(old)) is PlannerAPI


def test_six_credentials_sequential_failover_persists_active_key(tmp_path):
    calls=[]
    def transport(url,key,payload):
        calls.append(key)
        if key!='never-live-key-6':raise reject()
        return answer({'end_units':[1]})
    first=api(tmp_path,transport);assert first.json('Group original words',{'units':[]})=={'end_units':[1]}
    assert calls==[f'never-live-key-{n}' for n in range(1,7)]
    reopened=api(tmp_path,lambda url,key,payload:(calls.append(key) or answer({'end_units':[1]})))
    reopened.json('A different source window',{'units':[]})
    assert calls[-1]=='never-live-key-6' and reopened.keys.public()['active_key']==6
    rows=reopened.keys.public()['keys'];assert rows[5]['input_tokens']==200 and rows[5]['output_tokens']==50 and rows[5]['cached_input_tokens']==60
    assert first.ledger.totals()['input_tokens']==100 and first.ledger.totals()['output_tokens']==25


def test_exhausted_keys_pause_and_cycle_to_key_one_after_cooldown(tmp_path):
    now=[1000.];calls=[]
    def reject_all(url,key,payload):calls.append(key);raise reject()
    first=api(tmp_path,reject_all,lambda:now[0])
    with pytest.raises(GeminiUnavailable) as exc:first.json('Group',{'units':[]})
    identifier=exc.value.interruption_id
    assert len(calls)==6 and first.keys.public()['active_key']==1
    with pytest.raises(GeminiUnavailable) as second:first.json('Group',{'units':[]})
    assert len(calls)==6 and second.value.interruption_id==identifier
    now[0]+=301
    recovered=api(tmp_path,lambda url,key,payload:(calls.append(key) or answer({'end_units':[1]})),lambda:now[0])
    assert recovered.json('Group',{'units':[]})=={'end_units':[1]} and calls[-1]=='never-live-key-1'


@pytest.mark.parametrize('headers,extra,delay',[({'Retry-After':'120'},None,120),({'Retry-After':formatdate(1700000180,usegmt=True)},None,180),({},[{'@type':'type.googleapis.com/google.rpc.RetryInfo','retryDelay':'240s'}],240),({},[{'@type':'type.googleapis.com/google.rpc.QuotaFailure','violations':[{'quotaMetric':'requests_per_day'}]}],86400)])
def test_shared_quota_never_rotates_keys_and_honors_retry(headers,extra,delay,tmp_path):
    now=[1700000000.];calls=[]
    def transport(url,key,payload):calls.append(key);raise reject(429,'RATE_LIMIT_EXCEEDED',headers,extra)
    first=api(tmp_path,transport,lambda:now[0])
    with pytest.raises(GeminiUnavailable):first.json('Group',{'units':[]})
    assert calls==['never-live-key-1'] and all(not row['eligible'] for row in first.keys.public()['keys'])
    assert first.keys.state['global_until']>=now[0]+delay
    # Editing a credential and restarting must not clear the shared cooldown.
    changed=prefs(tmp_path);changed['gemini_key_1']='new-but-same-project';keys=GeminiKeys(changed,tmp_path/'gemini-state.json',lambda:now[0]);keys.load()
    assert not any(row['eligible'] for row in keys.public()['keys'])
    now[0]+=delay+1
    recovered=api(tmp_path,lambda *_:answer({'end_units':[1]}),lambda:now[0]);assert recovered.json('Group',{'units':[]})=={'end_units':[1]}


@pytest.mark.parametrize('code',[403,500])
def test_restrictions_and_uncertain_errors_do_not_rotate(code,tmp_path):
    calls=[]
    def transport(url,key,payload):calls.append(key);raise reject(code,'PERMISSION_DENIED')
    first=api(tmp_path,transport)
    with pytest.raises(GeminiUnavailable) as exc:first.json('Group',{'units':[]})
    assert len(calls)==1 and 'never-live-key' not in str(exc.value)
    if code>=500:
        recovered=api(tmp_path,lambda *_:pytest.fail('Unknown generation cannot be repeated'))
        with pytest.raises(RuntimeError,match='uncertain'):recovered.json('Group',{'units':[]})


def test_timeout_is_persistent_unknown_not_next_key(tmp_path):
    calls=[]
    def transport(*args):calls.append(1);raise URLError('UNSAFE never-live-key-1')
    first=api(tmp_path,transport)
    with pytest.raises(GeminiUnavailable):first.json('Group',{'units':[]})
    recovered=api(tmp_path,lambda *_:pytest.fail('Must not repeat unknown request'))
    with pytest.raises(RuntimeError,match='uncertain'):recovered.json('Group',{'units':[]})
    assert calls==[1] and 'never-live-key' not in (tmp_path/'gemini-state.json').read_text()


def test_response_cache_recovery_and_no_duplicate_key_usage(tmp_path):
    first=api(tmp_path,lambda *_:answer({'end_units':[1]}));first.json('Group',{'units':[]})
    # Crash after receipt but before ledger commit: recreate a pending state.
    ledger=read(first.ledger.file);ledger['requests'][0]['status']='pending';atomic(first.ledger.file,ledger)
    recovered=api(tmp_path,lambda *_:pytest.fail('Completed request must not regenerate'))
    assert recovered.json('Group',{'units':[]})=={'end_units':[1]}
    assert recovered.keys.public()['keys'][0]['input_tokens']==100 and recovered.ledger.totals()['requests']==1


def test_native_structured_payload_no_image_for_segmentation_and_original_words(tmp_path):
    calls=[]
    def transport(url,key,payload):
        calls.append(payload);data=json.loads(payload['contents'][0]['parts'][0]['text'])
        if 'units' in data:return answer({'end_units':[x['id'] for x in data['units']]})
        return answer({'scenes':[{'scene_id':s['scene_id'],'prompt':'Detailed selected-character financial illustration '+s['text']} for s in data['scenes']]})
    first=api(tmp_path,transport);planner=ScriptPlanner(first,tmp_path/'planning')
    original='Exact wording.\r\nKeep all punctuation!';lines,prompts=planner.plan(original,'Title')
    assert ''.join(row['source_text'] for row in lines)==original
    assert len(calls[0]['contents'][0]['parts'])==1 and 'inlineData' not in json.dumps(calls[0])
    assert calls[0]['generationConfig']['responseMimeType']=='application/json' and 'responseSchema' in calls[0]['generationConfig']
    assert 'inlineData' in calls[1]['contents'][0]['parts'][1]
    count=len(calls);planner.plan(original,'Title');assert len(calls)==count and len(prompts)==2


def test_connection_test_uses_metadata_not_generation(tmp_path):
    calls=[]
    def transport(url,key,payload):calls.append((url,key,payload));return {'name':'models/gemini-offline-test','supportedGenerationMethods':['generateContent']}
    first=api(tmp_path,transport);result=first.test_connection(key_number=3)
    assert result['key_number']==3 and calls==[('https://generativelanguage.googleapis.com/v1beta/models/gemini-offline-test','never-live-key-3',None)]
    assert first.ledger.totals()['requests']==0


def test_six_keys_are_encrypted_masked_and_excluded_from_project(tmp_path):
    values=prefs(tmp_path);values.pop('_gemini_state_path');store=SettingsStore(tmp_path/'settings.dpapi',engine=tmp_path)
    public=store.save(values)
    for n in range(1,7):
        assert f'gemini_key_{n}' in SECRETS and f'gemini_key_{n}' not in public and public['configured'][f'gemini_key_{n}']
        assert f'never-live-key-{n}'.encode() not in store.path.read_bytes()
    original=store.load()['gemini_key_6'];store.save({'gemini_key_6':''});assert store.load()['gemini_key_6']==original
    root=create_video(tmp_path/'workspace','Secret-free project','Original script.',store.load())
    assert 'never-live-key' not in (root/'automation/job.json').read_text()
    store.save({'clear_secrets':['gemini_key_6']});assert not store.public()['configured']['gemini_key_6']


def test_duplicate_credentials_are_not_tried_twice(tmp_path):
    values=prefs(tmp_path,keys=1);values['gemini_key_2']=values['gemini_key_1'];calls=[]
    def transport(*args):calls.append(1);raise reject()
    first=GeminiAPI(values,transport=transport)
    with pytest.raises(GeminiUnavailable):first.json('Group',{'units':[]})
    assert len(calls)==1 and first.keys.public()['keys'][1]['status']=='duplicate'


@pytest.mark.parametrize('delivery',['sent','timeout'])
def test_pause_slack_is_exact_and_not_duplicated_on_resume(tmp_path,delivery):
    values=prefs(tmp_path);values.pop('_gemini_state_path');values['slack_enabled']=False;store=SettingsStore(tmp_path/'settings.dpapi',engine=tmp_path);store.save(values)
    root=create_video(tmp_path/'workspace','Gemini interrupted title','Original scene.',store.load())
    engine=tmp_path/'engine';engine.mkdir();atomic(engine/'flow-provider.json',{'provider':'replay','browser':{}})
    calls=[];notices=[]
    def transport(url,key,payload):calls.append(key);raise reject(429,'RATE_LIMIT_EXCEEDED',{'Retry-After':'120'})
    def notify(url,body,timeout):
        notices.append(json.loads(body))
        if delivery=='timeout':raise TimeoutError('offline Slack uncertainty')
        return 200,'ok'
    workflow=VideoWorkflow(root,engine,Settings(),store,planner_factory=lambda p:GeminiAPI(p,transport=transport),notifier=notify,provider_factory=lambda *_:pytest.fail('Paused Gemini must not generate images'))
    assert workflow.run()['status']=='paused' and len(calls)==1 and len(notices)==1
    text=notices[0]['text'];assert text.startswith('⚠️ Money Atlas Studio: All configured Gemini API credentials are currently unavailable.')
    assert 'Video: Gemini interrupted title' in text and 'Current stage:' in text and 'Production has been paused. Completed work is saved.' in text
    assert workflow.run()['status']=='paused' and len(calls)==1 and len(notices)==1
    assert list(read(workflow.file)['gemini_pause_notifications'].values())==(['sent'] if delivery=='sent' else ['unknown'])


def test_zero_configured_keys_pause_without_any_submission(tmp_path):
    first=api(tmp_path,lambda *_:pytest.fail('No key must not submit'),keys=0)
    with pytest.raises(GeminiUnavailable):first.json('Group',{'units':[]})
    assert first.ledger.totals()['requests']==0

def test_native_budget_stops_before_submission(tmp_path):
    first=api(tmp_path,lambda *_:pytest.fail('Budget must stop before generation'))
    first.settings['ai_output_token_budget']=1
    with pytest.raises(RuntimeError,match='budget'):first.json('Group',{'units':[]})
    assert first.ledger.totals()['requests']==0


def test_unknown_still_blocks_after_cooldown_expiry(tmp_path):
    now=[1000.]
    def timeout(*args):raise TimeoutError('offline only')
    first=api(tmp_path,timeout,lambda:now[0])
    with pytest.raises(GeminiUnavailable):first.json('Group',{'units':[]})
    now[0]+=10000
    resumed=api(tmp_path,lambda *_:pytest.fail('Expired cooldown must not repeat unknown outcome'),lambda:now[0])
    with pytest.raises(RuntimeError,match='uncertain outcome'):resumed.json('Group',{'units':[]})


def test_gemini_staged_native_response_is_recovered_without_generation(tmp_path):
    first=api(tmp_path,lambda *_:answer({'end_units':[1]}));first.json('Group',{'units':[]})
    receipt=next((tmp_path/'planning/responses').glob('*.json'));original=receipt.read_bytes()
    staged=receipt.with_name(receipt.name+'.offline-crash.pending');receipt.rename(staged)
    ledger=read(first.ledger.file);ledger['requests'][0]['status']='pending';atomic(first.ledger.file,ledger)
    resumed=api(tmp_path,lambda *_:pytest.fail('Staged native receipt must not generate'))
    assert resumed.json('Group',{'units':[]})=={'end_units':[1]}
    assert receipt.read_bytes()==original and resumed.ledger.totals()['input_tokens']==100


def test_native_real_http_uses_header_key_no_query_and_structured_json(tmp_path,monkeypatch):
    from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
    import threading
    import money_atlas.gemini as module
    calls=[]
    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*args):pass
        def do_GET(self):
            calls.append(('GET',self.path,self.headers.get('x-goog-api-key'),None))
            body=json.dumps({'name':'models/gemini-offline-test','supportedGenerationMethods':['generateContent']}).encode()
            self.send_response(200);self.end_headers();self.wfile.write(body)
        def do_POST(self):
            payload=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            calls.append(('POST',self.path,self.headers.get('x-goog-api-key'),payload))
            body=json.dumps(answer({'end_units':[1]})).encode();self.send_response(200);self.end_headers();self.wfile.write(body)
    server=ThreadingHTTPServer(('127.0.0.1',0),Handler);thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
    monkeypatch.setattr(module,'BASE',f'http://127.0.0.1:{server.server_port}/v1beta')
    try:
        first=api(tmp_path,None);first.test_connection();first.json('Group original words',{'units':[]})
        assert calls[0][0:2]==('GET','/v1beta/models/gemini-offline-test')
        assert calls[1][0:2]==('POST','/v1beta/models/gemini-offline-test:generateContent')
        assert all(call[2]=='never-live-key-1' and '?' not in call[1] for call in calls)
        assert calls[1][3]['generationConfig']['responseSchema']['properties']['end_units']['items']['type']=='INTEGER'
    finally:server.shutdown();server.server_close();thread.join()


def test_provider_switch_on_existing_project_keeps_completed_segmentation(tmp_path):
    values=prefs(tmp_path);values.pop('_gemini_state_path');store=SettingsStore(tmp_path/'settings.dpapi',engine=tmp_path)
    store.save(dict(values,provider='openai'));root=create_video(tmp_path/'workspace','Existing project','Keep these exact words.',store.load())
    from tests.integration.test_automation import FixtureAPI
    original=FixtureAPI();original.json=lambda instruction,data:{'end_units':[1]} if 'units' in data else {'scenes':[]}
    with pytest.raises(ValueError):ScriptPlanner(original,root/'automation/planning').plan('Keep these exact words.','Existing project')
    before=(root/'automation/planning/boundaries-000000.json').read_bytes();store.save({'provider':'gemini'})
    captured=[]
    def transport(url,key,payload):captured.append(payload);return answer({'scenes':[{'scene_id':'001','prompt':'Detailed character and visual context'}]})
    api_settings=store.load();api_settings['_gemini_state_path']=str(store.path.with_name('gemini-state.json'))
    lines,prompts=ScriptPlanner(GeminiAPI(api_settings,transport=transport),root/'automation/planning').plan('Keep these exact words.','Existing project')
    assert len(captured)==1 and 'scenes' in json.loads(captured[0]['contents'][0]['parts'][0]['text'])
    assert (root/'automation/planning/boundaries-000000.json').read_bytes()==before and ''.join(row['source_text'] for row in lines)=='Keep these exact words.'

def test_gemini_full_cached_media_workflow_native_export_and_resume(tmp_path):
    import shutil
    from money_atlas.pipeline import Pipeline
    from money_atlas.flow.replay import ReplayImageProvider
    from tests.integration.test_automation import FIXTURES
    cached=Path(r'C:\Users\sahil\MoneyAtlasTests\accept-20261213-134228\workspace\FLOW_COMPAT')
    if not cached.exists():pytest.skip('Local cached narration fixture unavailable')
    values=prefs(tmp_path,keys=1);values.pop('_gemini_state_path');store=SettingsStore(tmp_path/'settings.dpapi',engine=tmp_path);store.save(values)
    script=(cached/'input/script.txt').read_text(encoding='utf8');root=create_video(tmp_path/'workspace','Gemini cached-media acceptance',script,store.load())
    shutil.copy2(cached/'input/narration.wav',root/'input/narration.wav');shutil.copytree(cached/'transcription',root/'transcription')
    engine=tmp_path/'engine';engine.mkdir();atomic(engine/'flow-provider.json',{'provider':'replay','fixtures':str(FIXTURES),'browser':{}})
    calls=[];notifications=[]
    def transport(url,key,payload):
        calls.append(payload);data=json.loads(payload['contents'][0]['parts'][0]['text'])
        if 'units' in data:return answer({'end_units':[row['id'] for row in data['units']]})
        return answer({'scenes':[{'scene_id':row['scene_id'],'prompt':'Detailed character scene '+row['text']} for row in data['scenes']]})
    def notify(url,body,timeout):notifications.append(json.loads(body));return 200,'ok'
    workflow=VideoWorkflow(root,engine,Settings(workspace=root.parent,preset='ultrafast',crf=28,caption_font_size=16),store,
        planner_factory=lambda p:GeminiAPI(p,transport=transport),provider_factory=lambda *_:ReplayImageProvider(FIXTURES),
        pipeline_factory=lambda settings,name:Pipeline(settings.override(tts_enabled=False),name),notifier=notify)
    assert workflow.run()['status']=='awaiting_review'
    state=read(workflow.file);native=json.loads(Path(state['editable']).read_text())
    assert len(native['videoClips'])==len(native['textClips'])==3 and len(native['audioClips'])==1
    assert state['active_ai']['provider']=='gemini' and state['active_ai']['active_key']==1
    assert state['api_usage']['input_tokens']==200 and state['api_usage']['output_tokens']==50
    assert len(calls)==2 and len(notifications)==1 and (root/'input/script.txt').read_text(encoding='utf8')==script
    assert workflow.run()['status']=='awaiting_review' and len(calls)==2 and len(notifications)==1
