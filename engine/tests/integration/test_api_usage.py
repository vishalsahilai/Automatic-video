import json
from pathlib import Path
import pytest
from money_atlas.planning import PlannerAPI,ScriptPlanner
from money_atlas.api_usage import UsageLedger
from money_atlas.flow.batch import read,atomic
from money_atlas.secure_settings import SettingsStore
from tests.integration.test_automation import preferences


def api_for(folder,transport,**updates):
    prefs=dict(preferences(),character_reference='',openai_input_usd_per_million=2,openai_output_usd_per_million=6,openai_cached_usd_per_million=.5,**updates)
    api=PlannerAPI(prefs,transport=transport);api.ledger=UsageLedger(folder,api.settings);return api


def response(value,usage=True):
    result={'choices':[{'message':{'content':json.dumps(value)}}]}
    if usage:result['usage']={'prompt_tokens':100,'completion_tokens':20,'prompt_tokens_details':{'cached_tokens':40}}
    return result


@pytest.mark.parametrize('provider',['openai','qwen'])
def test_usage_cache_cost_and_output_cap(provider,tmp_path):
    calls=[]
    def transport(url,key,payload):calls.append(payload);return response({'end_units':[1]})
    updates={'provider':provider,'qwen_key':'offline-qwen','qwen_model':'offline-model','qwen_input_usd_per_million':2,'qwen_output_usd_per_million':6,'qwen_cached_usd_per_million':.5}
    api=api_for(tmp_path,transport,**updates)
    assert api.json('Group source units',{'units':[{'id':1,'text':'Exact text.'}]})=={'end_units':[1]}
    first=api.ledger.totals();assert first['input_tokens']==100 and first['output_tokens']==20 and first['cached_input_tokens']==40
    assert first['estimated_usd']==pytest.approx(.00026) and first['cost_complete']
    cap='max_completion_tokens' if provider=='openai' else 'max_tokens'
    assert calls[0][cap]<=4096
    restarted=api_for(tmp_path,lambda *_:pytest.fail('Cached request must not be resent'),**updates)
    assert restarted.json('Group source units',{'units':[{'id':1,'text':'Exact text.'}]})=={'end_units':[1]}
    assert restarted.ledger.totals()['requests']==1
    raw=(tmp_path/'api-usage.json').read_text();assert 'offline-openai-key' not in raw and 'offline-qwen' not in raw


def test_budget_rejects_before_transport_and_can_resume_with_larger_limit(tmp_path):
    calls=[];api=api_for(tmp_path,lambda *args:(calls.append(1) or response({'end_units':[1]})),ai_output_token_budget=5)
    with pytest.raises(RuntimeError,match='budget'):api.json('Group',{'units':[]})
    assert not calls and api.ledger.totals()['requests']==0
    api.settings['ai_output_token_budget']=1000
    assert api.json('Group',{'units':[]})=={'end_units':[1]}
    assert calls==[1]


def test_missing_usage_is_unknown_not_fabricated(tmp_path):
    api=api_for(tmp_path,lambda *_:response({'end_units':[1]},usage=False));api.json('Group',{'units':[]})
    total=api.ledger.totals();assert total['unmeasured_requests']==1 and total['input_tokens']==0 and not total['cost_complete']
    assert total['input_budget_used']>0 and total['output_budget_used']>0


def test_unknown_outcome_is_not_repeated_after_restart(tmp_path):
    def timeout(*_):raise TimeoutError('offline timeout')
    api=api_for(tmp_path,timeout)
    with pytest.raises(TimeoutError):api.json('Group',{'units':[]})
    other=api_for(tmp_path,lambda *_:pytest.fail('Uncertain request must not be resubmitted'))
    with pytest.raises(RuntimeError,match='uncertain outcome'):other.json('A different request',{'units':[]})


def test_response_receipt_crash_recovers_without_submission(tmp_path):
    api=api_for(tmp_path,None);payload={'messages':[{'role':'user','content':'test'}],'max_tokens':256,'model':'fixture'}
    identity,_=api.ledger.prepare('openai','fixture','https://api.openai.com/v1/chat/completions',payload)
    atomic(tmp_path/'responses'/(identity+'.json'),response({'end_units':[1]}))
    recovered=UsageLedger(tmp_path,api.settings)
    assert recovered.totals()['input_tokens']==100 and recovered.totals()['unknown_outcomes']==0


def test_partial_prompt_results_are_not_regenerated(tmp_path):
    from tests.integration.test_automation import FixtureAPI
    api=FixtureAPI();calls=[]
    def generate(instruction,data):
        calls.append(data)
        if 'units' in data:return {'end_units':[1,2]}
        if len(calls)==2:return {'scenes':[['001','First detailed visual prompt']]}
        assert [x['scene_id'] for x in data['scenes']]==['002']
        return {'scenes':[['002','Second detailed visual prompt']]}
    api.json=generate;planner=ScriptPlanner(api,tmp_path)
    with pytest.raises(ValueError,match='missing scene IDs'):planner.plan('First sentence. Second sentence.','Title')
    lines,prompts=planner.plan('First sentence. Second sentence.','Title')
    assert len(calls)==3 and len(prompts)==2 and ''.join(x['source_text'] for x in lines)=='First sentence. Second sentence.'
    planner.plan('First sentence. Second sentence.','Title');assert len(calls)==3


def test_unverified_proxy_is_rejected_without_credentials_leaving_machine(tmp_path):
    with pytest.raises(ValueError,match='disabled'):PlannerAPI(dict(preferences(),rtk_proxy_enabled=True),transport=lambda *_:pytest.fail('No proxy request'))
    store=SettingsStore(tmp_path/'settings.dpapi',engine=tmp_path)
    with pytest.raises(ValueError,match='disabled'):store.save({'rtk_proxy_enabled':True})

@pytest.mark.parametrize('provider',['openai','qwen'])
def test_real_python_http_contract_against_loopback_mock_only(provider,tmp_path):
    from http.server import ThreadingHTTPServer,BaseHTTPRequestHandler
    import threading
    captured=[]
    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*args):pass
        def do_GET(self):
            captured.append(('GET',self.path,None,self.headers.get('Authorization')))
            body=json.dumps({'data':[{'id':'offline-model'}]}).encode();self.send_response(200);self.end_headers();self.wfile.write(body)
        def do_POST(self):
            raw=self.rfile.read(int(self.headers['Content-Length']));data=json.loads(raw)
            captured.append(('POST',self.path,raw,self.headers.get('Authorization')))
            body=json.dumps(response({'end_units':[1]})).encode();self.send_response(200);self.end_headers();self.wfile.write(body)
    server=ThreadingHTTPServer(('127.0.0.1',0),Handler);thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
    try:
        api=api_for(tmp_path,None,provider=provider,qwen_key='dummy-loopback-only',qwen_model='offline-model')
        api.key='dummy-loopback-only';api.url=f'http://127.0.0.1:{server.server_port}/v1/chat/completions'
        assert api.test_connection()['model']=='offline-model'
        assert api.json('Preserve exact words',{'units':[{'id':1,'text':'Original exact words.'}]})=={'end_units':[1]}
        assert captured[0][:2]==('GET','/v1/models') and captured[1][:2]==('POST','/v1/chat/completions')
        payload=json.loads(captured[1][2]);assert payload['response_format']=={'type':'json_object'}
        assert captured[1][2].decode()==json.dumps(payload,ensure_ascii=False,separators=(',',':'))
        assert api.ledger.totals()['input_tokens']==100
    finally:server.shutdown();server.server_close();thread.join()
