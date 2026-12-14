"""No real provider calls or long sleeps: deterministic 503 recovery tests."""
import json
from pathlib import Path
from urllib.error import URLError
import pytest
from money_atlas.gemini import GeminiAPI
from money_atlas.gemini_keys import GeminiUnavailable
from money_atlas.api_usage import UsageLedger
from money_atlas.planning import ScriptPlanner
from money_atlas.automation import VideoWorkflow,create_video
from money_atlas.config import Settings
from money_atlas.secure_settings import SettingsStore
from money_atlas.checkpoints import read,atomic
from money_atlas.gemini_recovery import repair_legacy_503
from tests.integration.test_gemini import prefs,reject,answer

class Clock:
    def __init__(self):self.now=1000.;self.sleeps=[]
    def __call__(self):return self.now
    def sleep(self,seconds):self.sleeps.append(seconds);self.now+=seconds


def setup_api(tmp_path,transport,clock):
    api=GeminiAPI(prefs(tmp_path),transport=transport,clock=clock,sleeper=clock.sleep)
    api.ledger=UsageLedger(tmp_path/'planning',api.settings);return api


def test_503_retries_30_60_120_same_request_and_key_then_success(tmp_path):
    clock=Clock();calls=[];events=[]
    def transport(url,key,payload):
        calls.append((clock(),key,payload))
        if len(calls)<=3:raise reject(503,'UNAVAILABLE')
        return answer({'end_units':[1]})
    api=setup_api(tmp_path,transport,clock);api.retry_event=events.append
    assert api.json('Original request',{'units':[]})=={'end_units':[1]}
    assert [call[0] for call in calls]==[1000,1030,1090,1210]
    assert len({call[1] for call in calls})==1 and all(call[2]==calls[0][2] for call in calls)
    row=api.ledger.state['requests'][0];assert row['status']=='completed' and row['retry_503_count']==3 and row['extra_retry_attempts']==3
    assert len(api.ledger.state['requests'])==1 and api.ledger.totals()['input_tokens']==100
    assert not api.ledger.totals()['cost_complete'] and api.ledger.totals()['unmeasured_requests']==3
    assert events[-1] is None and {event['attempt'] for event in events if event}=={1,2,3}
    api.transport=lambda *_:pytest.fail('Completed output must not repeat');api.json('Original request',{'units':[]})


def test_provider_retry_after_and_retry_info_are_not_shortened(tmp_path):
    clock=Clock();times=[]
    def transport(*args):
        times.append(clock())
        if len(times)==1:raise reject(503,'UNAVAILABLE',{'Retry-After':'75'},[{'@type':'type.googleapis.com/google.rpc.RetryInfo','retryDelay':'90s'}])
        return answer({'end_units':[1]})
    assert setup_api(tmp_path,transport,clock).json('Original',{'units':[]})=={'end_units':[1]}
    assert times==[1000,1090]


def test_503_exhaustion_pauses_without_infinite_resume_and_sends_slack_once(tmp_path):
    clock=Clock();values=prefs(tmp_path);values.pop('_gemini_state_path');store=SettingsStore(tmp_path/'settings.dpapi',engine=tmp_path);store.save(values)
    root=create_video(tmp_path/'workspace','Retry exhaustion','Original text.',store.load());engine=tmp_path/'engine';engine.mkdir();atomic(engine/'flow-provider.json',{'provider':'replay','browser':{}})
    calls=[];notices=[]
    def transport(*args):calls.append(clock());raise reject(503,'UNAVAILABLE')
    def factory(settings):return GeminiAPI(settings,transport=transport,clock=clock,sleeper=clock.sleep)
    workflow=VideoWorkflow(root,engine,Settings(),store,planner_factory=factory,notifier=lambda url,body,timeout:(notices.append(json.loads(body)) or (200,'ok')),provider_factory=lambda *_:pytest.fail('Exhausted Gemini must not generate images'))
    assert workflow.run()['status']=='paused' and calls==[1000,1030,1090,1210] and len(notices)==1
    state=workflow.status();assert state['api_recovery'][0]['status']=='retry_exhausted' and state['gemini_retry']['status']=='exhausted'
    assert workflow.run()['status']=='paused' and len(calls)==4 and len(notices)==1
    assert 'retries exhausted' in notices[0]['text']


def test_retry_wait_checkpoint_resumes_affected_request_without_resending_completed_segmentation(tmp_path):
    clock=Clock();calls=[]
    def transport(url,key,payload):
        data=json.loads(payload['contents'][0]['parts'][0]['text']);calls.append((clock(),data))
        if 'units' in data:return answer({'end_units':[1]})
        raise reject(503,'UNAVAILABLE')
    api=setup_api(tmp_path,transport,clock)
    class Paused(RuntimeError):pass
    def stop(info):
        if info and info['status']=='waiting':raise Paused('offline pause')
    api.retry_event=stop;planner=ScriptPlanner(api,tmp_path/'planning')
    with pytest.raises(Paused):planner.plan('Original line.','Title')
    assert api.ledger.current(api.ledger.state['requests'][-1]['id'])['status']=='retry_wait'
    boundary=(tmp_path/'planning/boundaries-000000.json').read_bytes()
    def resumed(url,key,payload):
        data=json.loads(payload['contents'][0]['parts'][0]['text']);assert 'scenes' in data;calls.append((clock(),data));return answer({'scenes':[{'scene_id':'001','prompt':'Detailed original visual'}]})
    other=setup_api(tmp_path,resumed,clock);lines,prompts=ScriptPlanner(other,tmp_path/'planning').plan('Original line.','Title')
    assert len(calls)==3 and calls[-1][0]==1030 and (tmp_path/'planning/boundaries-000000.json').read_bytes()==boundary
    assert lines[0]['source_text']=='Original line.' and len(prompts)==1


def test_unknown_retry_requires_scoped_acknowledgment_and_keeps_accounting(tmp_path):
    clock=Clock()
    def timeout(*args):raise URLError('offline timeout')
    api=setup_api(tmp_path,timeout,clock)
    with pytest.raises(GeminiUnavailable):api.json('Only this request',{'units':[]})
    identity=api.ledger.state['requests'][-1]['id']
    with pytest.raises(ValueError,match='warning'):api.ledger.authorize_retry(identity,False)
    api.ledger.authorize_retry(identity,True);clock.now+=301
    api.transport=lambda *_:answer({'end_units':[1]})
    with pytest.raises(RuntimeError,match='does not match'):api.json('Another request',{'units':[]})
    assert api.json('Only this request',{'units':[]})=={'end_units':[1]}
    assert len(api.ledger.state['requests'])==2 and api.ledger.state['requests'][0]['status']=='authorized_unknown'
    assert api.ledger.totals()['unmeasured_requests']==1 and api.ledger.totals()['input_tokens']==100


def test_retry_budget_stop_preserves_waiting_state(tmp_path):
    clock=Clock();calls=[]
    def transport(*args):calls.append(1);raise reject(503,'UNAVAILABLE')
    api=setup_api(tmp_path,transport,clock);api.settings['ai_output_token_budget']=300
    with pytest.raises(RuntimeError,match='budget'):api.json('Group',{'units':[]})
    assert calls==[1] and api.ledger.state['requests'][0]['status']=='retry_wait'


def test_quota_during_retry_stops_all_keys_instead_of_rotating(tmp_path):
    clock=Clock();calls=[]
    def transport(url,key,payload):
        calls.append(key);raise reject(503 if len(calls)==1 else 429,'UNAVAILABLE' if len(calls)==1 else 'RATE_LIMIT_EXCEEDED')
    api=setup_api(tmp_path,transport,clock)
    with pytest.raises(GeminiUnavailable):api.json('Group',{'units':[]})
    assert calls==['never-live-key-1']*2 and not any(row['eligible'] for row in api.keys.public()['keys'])


def test_legacy_repair_requires_explicit_503_evidence_and_preserves_data(tmp_path):
    clock=Clock();values=prefs(tmp_path);root=create_video(tmp_path/'workspace','Legacy repair','Original words.',values);folder=root/'automation/planning'
    api=GeminiAPI(values,transport=lambda *_:answer({'end_units':[1]}),clock=clock,sleeper=clock.sleep);api.ledger=UsageLedger(folder,api.settings);api.json('Group',{'units':[]})
    completed=next((folder/'responses').glob('*.json'));original=completed.read_bytes()
    payload={'messages':[{'role':'user','content':'unfinished prompts'}],'max_tokens':256};identity,_=api.ledger.prepare('gemini',api.model,api.url,payload);api.ledger.failed(identity,True)
    state=read(root/'automation/job.json');atomic(root/'automation/job.json',dict(state,status='blocked',stage='Writing prompts'))
    (root/'logs').mkdir();log={'type':'automation','status':'paused','error':'Gemini HTTP 503: request outcome uncertain; no automatic resubmission.','api_usage':{'requests':2,'unknown_outcomes':1},'updated':api.ledger.current(identity)['started']+1,'active_ai':{'active_key':1}}
    (root/'logs/studio.jsonl').write_text(json.dumps(log)+'\n')
    script=(root/'input/script.txt').read_bytes();ref=Path(state['preferences']['character_reference']).read_bytes()
    audit=repair_legacy_503(root);assert audit['http_status']==503
    assert read(folder/'api-usage.json')['requests'][-1]['status']=='retry_wait'
    assert completed.read_bytes()==original and (root/'input/script.txt').read_bytes()==script and Path(state['preferences']['character_reference']).read_bytes()==ref
    with pytest.raises(ValueError):repair_legacy_503(root)

def test_503_quota_detail_does_not_start_retry_cycle(tmp_path):
    clock=Clock();calls=[]
    def transport(*args):
        calls.append(1);raise reject(503,'RESOURCE_EXHAUSTED',extra=[{'@type':'type.googleapis.com/google.rpc.QuotaFailure','violations':[{'quotaMetric':'requests_per_day'}]}])
    api=setup_api(tmp_path,transport,clock)
    with pytest.raises(GeminiUnavailable):api.json('Group',{'units':[]})
    assert calls==[1] and not clock.sleeps and not any(row['eligible'] for row in api.keys.public()['keys'])
    assert api.keys.state['global_until']>=clock()+86400


def test_manual_retry_of_exhausted_request_starts_one_new_bounded_cycle(tmp_path):
    clock=Clock();calls=[]
    def failure(*args):calls.append(clock());raise reject(503,'UNAVAILABLE')
    api=setup_api(tmp_path,failure,clock)
    with pytest.raises(GeminiUnavailable):api.json('Group',{'units':[]})
    identity=api.ledger.state['requests'][-1]['id'];api.ledger.authorize_retry(identity,True);clock.now+=121
    api.transport=lambda *_:(calls.append(clock()) or answer({'end_units':[1]}))
    assert api.json('Group',{'units':[]})=={'end_units':[1]}
    assert len(calls)==5 and api.ledger.state['requests'][0]['status']=='authorized_exhausted'
    assert api.ledger.state['requests'][-1]['status']=='completed' and 'manual_retry' not in api.ledger.state
