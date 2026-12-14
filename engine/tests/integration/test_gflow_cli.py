import json
import shutil
import subprocess
import time
from pathlib import Path
import pytest
from money_atlas.flow.batch import FlowBatch, atomic, read
from money_atlas.flow.gflow_cli import GflowCLIProvider, classify_error
from money_atlas.flow.configuration import selected_config
from money_atlas.flow.provider import FlowFailure, ImageRequest

FIXTURES=Path(__file__).parents[1]/'fixtures/flow'


class CLI:
    def __init__(self, result=None):self.commands=[];self.result=result;self.generated=[]
    def __call__(self,cmd,**kwargs):
        self.commands.append((cmd,kwargs))
        if '-c' in cmd:return subprocess.CompletedProcess(cmd,0,'0.118.0\n','')
        if '--money-atlas-guard-check' in cmd:return subprocess.CompletedProcess(cmd,0,json.dumps({'guard':1,'version':'0.118.0'}),'')
        if 'capabilities' in cmd:return subprocess.CompletedProcess(cmd,0,json.dumps({'capabilities':{'generate.image':'partial','idempotent_submit':'no'}}),'')
        if 'auth' in cmd:return subprocess.CompletedProcess(cmd,0,'Authenticated','')
        self.generated.append(cmd)
        if self.result:return self.result(cmd)
        folder=Path(cmd[cmd.index('--out')+1]);folder.mkdir(parents=True,exist_ok=True)
        number=len(self.generated);target=folder/'download.png';shutil.copy2(FIXTURES/f'{number:03d}.png',target)
        data=dict(status='ok',project_id='offline',count=1,route='ui_automation',retried=False,ref_count=cmd.count('--ref'),images=[dict(media_name=f'media-{number}',local_path=str(target),aspect_ratio='IMAGE_ASPECT_RATIO_LANDSCAPE')])
        proof=dict(quoted_credits=0,checked_at=time.time(),request_id=kwargs['env']['MONEY_ATLAS_FLOW_REQUEST_ID'])
        return subprocess.CompletedProcess(cmd,0,json.dumps(data),'sensitive stderr must never be persisted\nMA_FLOW_ZERO_QUOTE '+json.dumps(proof))


def provider(tmp_path, cli, enabled=True):
    python=tmp_path/'python.exe';python.touch();config=tmp_path/'provider.json'
    atomic(config,dict(provider='gflow-cli',python=str(python),home=str(tmp_path/'isolated-home'),profile='default',generation_enabled=enabled))
    return GflowCLIProvider(config,tmp_path/'project',runner=cli)


def request(tmp_path, refs=True):
    return ImageRequest('001','Exact original prompt — no rewriting.',(FIXTURES/'alex.png',) if refs else (), 'https://flow.google.com/project/offline',tmp_path/'download')


def test_public_cli_exact_arguments_and_clean_environment(tmp_path,monkeypatch):
    cli=CLI();p=provider(tmp_path,cli);q=request(tmp_path)
    monkeypatch.setenv('OPENAI_API_KEY','private');monkeypatch.setenv('GFLOW_CLI_TRANSPORT','bearer');monkeypatch.setenv('HTTPS_PROXY','http://unverified.invalid')
    p.prepare(q);r=p.generate(q);cmd,options=cli.commands[-1]
    assert q.prompt in cmd and '--tool' not in cmd and 'batch' not in cmd
    assert cmd[cmd.index('--model')+1]=='nano21' and cmd[cmd.index('--aspect')+1]=='16:9'
    assert cmd[cmd.index('--count')+1]=='1' and cmd[cmd.index('--ui-mode')+1]=='classic'
    assert cmd[cmd.index('--ref')+1]==str(q.references[0])
    env=options['env'];assert 'OPENAI_API_KEY' not in env and 'HTTPS_PROXY' not in env
    assert env['GFLOW_CLI_TRANSPORT']=='ui_automation' and env['GFLOW_CLI_BROWSER_ENGINE']=='playwright'
    assert env['GFLOW_CLI_MAX_CREDITS']=='0' and env['GFLOW_CLI_EXPERIMENTAL_TRANSPORTS']=='0'
    assert r['references_attached']==1 and Path(r['files'][0]).is_file()
    assert 'gflow_guard.py' in cmd[2] and r['quote']['quoted_credits']==0
    p.generate(q);p.recover(q);assert len(cli.generated)==1


def test_generation_gate_never_starts_cli_generation(tmp_path):
    cli=CLI();p=provider(tmp_path,cli,enabled=False)
    with pytest.raises(FlowFailure,match='disabled'):p.generate(request(tmp_path))
    assert not cli.generated


def test_text_only_uses_t2i(tmp_path):
    cli=CLI();p=provider(tmp_path,cli);q=request(tmp_path,False);p.generate(q)
    assert cli.generated[0][cli.generated[0].index('image')+1]=='t2i' and '--ref' not in cli.generated[0]


@pytest.mark.parametrize('error,kind',[
 ({'class':'WafRejectionError','charged':'no','next_action':'none','detail':'PUBLIC_ERROR_UNUSUAL_ACTIVITY'},'POLICY_BLOCKED'),
 ({'status':429,'charged':'no','next_action':'retry_after','retry_after':60},'RATE_LIMITED'),
 ({'class':'AuthenticationError','charged':'no','next_action':'reauth'},'AUTH_REQUIRED'),
 ({'charged':'maybe','next_action':'reconcile','operation_id':'operation-1'},'NEEDS_REVIEW')])
def test_structured_errors_persist_and_never_retry(tmp_path,error,kind):
    cli=CLI(lambda cmd:subprocess.CompletedProcess(cmd,10,json.dumps({'status':'fail','error':error}),''));p=provider(tmp_path,cli);q=request(tmp_path)
    with pytest.raises(FlowFailure,match=kind):p.generate(q)
    with pytest.raises(FlowFailure):p.recover(q)
    with pytest.raises(FlowFailure):p.generate(q)
    assert len(cli.generated)==1
    record=read(p.record_path(q));assert record['failure']['charged']==error['charged']


def test_interrupted_process_preserves_intent(tmp_path):
    def timeout(cmd):raise subprocess.TimeoutExpired(cmd,600)
    cli=CLI(timeout);p=provider(tmp_path,cli);q=request(tmp_path)
    with pytest.raises(subprocess.TimeoutExpired):p.generate(q)
    fresh=GflowCLIProvider(p.config_file,p.project,runner=cli)
    with pytest.raises(FlowFailure):fresh.recover(q)
    with pytest.raises(FlowFailure):fresh.generate(q)
    assert len(cli.generated)==1 and read(p.record_path(q))['status']=='needs_review'


@pytest.mark.parametrize('proof', ['absent','stale','wrong_request','nonzero','multiple'])
def test_success_without_unique_fresh_zero_quote_is_uncertain_not_resubmitted(tmp_path,proof):
    cli=CLI()
    def result(cmd):
        folder=Path(cmd[cmd.index('--out')+1]);folder.mkdir(parents=True,exist_ok=True)
        target=folder/'download.png';shutil.copy2(FIXTURES/'001.png',target)
        body=dict(status='ok',project_id='offline',count=1,route='ui',ref_count=1,images=[dict(media_name='saved',local_path=str(target),aspect_ratio='IMAGE_ASPECT_RATIO_LANDSCAPE')])
        record=dict(quoted_credits=1 if proof=='nonzero' else 0,checked_at=0 if proof=='stale' else time.time(),request_id='f'*64 if proof=='wrong_request' else p.identity(q))
        stderr='' if proof=='absent' else 'MA_FLOW_ZERO_QUOTE '+json.dumps(record)
        if proof=='multiple':stderr+='\n'+stderr
        return subprocess.CompletedProcess(cmd,0,json.dumps(body),stderr)
    cli.result=result;p=provider(tmp_path,cli);q=request(tmp_path)
    with pytest.raises(FlowFailure,match='quote receipt'):p.generate(q)
    with pytest.raises(FlowFailure):p.generate(q)
    assert len(cli.generated)==1 and read(p.record_path(q))['status']=='needs_review'


def test_legacy_job_is_never_transferred(tmp_path):
    cli=CLI();p=provider(tmp_path,cli);q=request(tmp_path)
    atomic(p.project/'flow/mcp-state/jobs/old.json',{'phase':'sent','output_dir':str(q.output_dir)})
    with pytest.raises(FlowFailure,match='legacy'):p.prepare(q)
    with pytest.raises(FlowFailure,match='legacy'):p.generate(q)
    assert not cli.generated


def test_provider_configuration_freezes_existing_batch(tmp_path):
    engine=tmp_path/'engine';project=tmp_path/'project'
    atomic(project/'flow/batch.json',{'items':[{'status':'needs_review'}]})
    legacy={'provider':'google-flow-mcp','node':'old-node','server':'old-server'}
    atomic(project/'automation/flow-provider.json',legacy)
    assert selected_config(engine,{'image_provider':'gflow-cli'},project)==legacy


def test_offline_batch_pause_resume_skip_completed(tmp_path):
    cli=CLI();p=provider(tmp_path,cli);b=FlowBatch(p.project)
    b.configure([{'scene_id':str(i),'prompt':f'Saved exact scene {i}'} for i in range(1,4)],[FIXTURES/'alex.png'],'https://flow.google.com/project/offline',p.project/'input/images')
    def event(state):
        if state['completed']==1:b.control('pause')
    b.event=event;assert b.run(p)['status']=='paused' and len(cli.generated)==1
    assert (p.project/'input/images/L001.png').exists()
    b.event=lambda _:None;assert b.run(p)['completed']==3 and len(cli.generated)==3
    assert b.run(p)['completed']==3 and len(cli.generated)==3


def test_reference_optional_batch_and_project_creation(tmp_path):
    from money_atlas.automation import create_video
    root=create_video(tmp_path/'workspace','Title','Exact complete script.',{})
    state=read(root/'automation/job.json');assert state['reference_sha256'] is None
    assert (root/'input/script.txt').read_text()=='Exact complete script.'
    b=FlowBatch(root);assert b.configure([{'scene_id':'1','prompt':'No character requested'}],[],'https://flow.google.com/project/offline',root/'input/images')['total']==1
