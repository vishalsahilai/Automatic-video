"""Offline integration: real generated Alex images, real FFmpeg, no Google calls."""
import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

from money_atlas.flow.batch import FlowBatch, atomic, digest, exclusive, parse_prompts, read
from money_atlas.flow.mcp import GoogleFlowProvider
from money_atlas.flow.provider import FlowFailure
from money_atlas.flow.replay import ReplayImageProvider
from money_atlas.models import ScriptLine
from money_atlas.script_io import require_images

FIXTURES = Path(__file__).parents[1] / 'fixtures' / 'flow'
PROMPTS = [{'scene_id': f'{i:03d}', 'prompt': f'Alex scene {i:03d}'} for i in range(1, 4)]


class Tracked(ReplayImageProvider):
    def __init__(self):
        super().__init__(FIXTURES)
        self.generated, self.recovered, self.prepared = [], [], []

    def prepare(self, req):
        self.prepared.append(req.scene_id)
        return super().prepare(req)

    def generate(self, req):
        self.generated.append(req.scene_id)
        return super().generate(req)

    def recover(self, req):
        self.recovered.append(req.scene_id)
        return super().recover(req)


@pytest.fixture
def batch(tmp_path):
    b = FlowBatch(tmp_path / 'VIDEO')
    b.configure(PROMPTS, [FIXTURES / 'alex.png'], 'https://flow.google.com/project/offline-test',
                b.project / 'input/images')
    return b


def test_offline_prepare_run_and_no_regeneration(batch):
    p = Tracked()
    assert batch.run(p, prepare_only=True)['status'] == 'prepared'
    assert not p.generated and not list((batch.project / 'input').rglob('*.png'))
    assert batch.run(p)['status'] == 'completed'
    assert p.generated == ['001', '002', '003']
    state = batch.status()
    assert state['completed'] == 3 and not state['active']
    for row in state['items']:
        assert (row['width'], row['height']) == (1376, 768)
        assert Path(row['target']).read_bytes()[:8] == b'\x89PNG\r\n\x1a\n'
    mapping = require_images([ScriptLine(i, 'caption', i) for i in range(1,4)], batch.project/'input/images', 'L{number:03d}')
    assert len(mapping) == 3
    fresh = Tracked()
    assert FlowBatch(batch.project).run(fresh)['completed'] == 3
    assert not fresh.generated and not fresh.prepared and not fresh.recovered


@pytest.mark.parametrize('command,expected', [('pause','paused'), ('cancel','canceled')])
def test_pause_cancel_and_resume_without_repeating_completed(batch, command, expected):
    def progress(state):
        if state['completed'] == 1:
            result=subprocess.run([sys.executable,'-m','money_atlas.flow.cli',command,'--project',str(batch.project)],capture_output=True,text=True,timeout=20)
            assert result.returncode==0,result.stderr
    batch.event = progress
    p=Tracked()
    assert batch.run(p)['status'] == expected
    assert p.generated == ['001']
    batch.event = lambda state: None
    p=Tracked()
    assert FlowBatch(batch.project).run(p)['status'] == 'completed'
    assert p.generated == ['002', '003']


def test_crash_after_provider_completion_recovers_without_resubmit(batch):
    class Crash(Tracked):
        def generate(self, req):
            super().generate(req)
            raise SystemExit('simulated worker crash after download')
    with pytest.raises(SystemExit):
        batch.run(Crash())
    assert batch.status()['status'] == 'interrupted'
    p=Tracked()
    assert batch.run(p)['status'] == 'completed'
    assert p.recovered == ['001']
    assert p.generated == ['002','003']


def test_crash_before_publish_recovers_from_receipt(batch):
    def progress(state):
        if state['items'][0]['status'] == 'publishing':
            raise SystemExit('simulated crash before publish')
    batch.event=progress
    with pytest.raises(SystemExit):
        batch.run(Tracked())
    batch.event=lambda state: None
    p=Tracked()
    assert batch.run(p)['completed'] == 3
    assert p.generated == ['002','003'] and not p.recovered


def test_ambiguous_submission_stops_instead_of_regenerating(batch):
    state=read(batch.manifest)
    state['items'][0]['status']='in_flight'
    atomic(batch.manifest,state)
    p=Tracked()
    with pytest.raises(FlowFailure,match='manual recovery'):
        batch.run(p)
    assert not p.generated and batch.status()['status']=='blocked'


def test_duplicate_prompt_ids_and_changed_batch_are_rejected(batch):
    with pytest.raises(ValueError,match='Duplicate'):
        parse_prompts('001: first\n1: second')
    with pytest.raises(FlowFailure,match='different Flow batch'):
        batch.configure('001: changed', [FIXTURES/'alex.png'], 'https://flow.google.com/project/offline-test', batch.project/'input/images')


def test_existing_files_and_changed_completed_outputs_are_preserved(batch):
    batch.run(Tracked())
    target=Path(batch.status()['items'][0]['target'])
    target.write_bytes(b'changed by user')
    with pytest.raises(FlowFailure,match='changed'):
        batch.run(Tracked())
    assert target.read_bytes()==b'changed by user'
    other=FlowBatch(batch.project/'other')
    images=other.project/'input/images'
    images.mkdir(parents=True)
    (images/'L001.jpg').write_bytes(b'existing')
    with pytest.raises(FlowFailure,match='Existing image'):
        other.configure(PROMPTS, [FIXTURES/'alex.png'], 'https://flow.google.com/project/offline-test', images)


def test_project_lock_prevents_parallel_workers(batch):
    with exclusive(batch.lock):
        with pytest.raises(FlowFailure,match='already running'):
            batch.run(Tracked())


def test_missing_reference_stops_before_provider_call(batch):
    Path(batch.status()['references'][0]['path']).unlink()
    p=Tracked()
    with pytest.raises(FlowFailure,match='reference'):
        batch.run(p)
    assert not p.generated and not p.prepared


def test_duplicate_image_bytes_stop_batch(batch):
    class Duplicate(Tracked):
        def generate(self, req):
            result=super().generate(req)
            shutil.copy2(FIXTURES/'001.png',result['files'][0])
            return result
    with pytest.raises(FlowFailure,match='Duplicate image'):
        batch.run(Duplicate())
    assert batch.status()['completed']==1


def test_offline_real_node_stdio_and_standalone_cli(tmp_path, monkeypatch):
    """A local MCP fixture exercises the production RPC adapter without contacting Google."""
    node=shutil.which('node')
    assert node
    monkeypatch.setenv('OPENAI_API_KEY','offline-dummy-value')
    monkeypatch.setenv('DEEPGRAM_API_KEY','offline-dummy-value')
    server=tmp_path/'mcp-fixture.cjs'
    server.write_text('''const fs=require('fs'),path=require('path'),readline=require('readline');
if(process.env.OPENAI_API_KEY || process.env.DEEPGRAM_API_KEY)throw Error('API key leaked');
const cfg=JSON.parse(fs.readFileSync(process.env.FLOW_MCP_CONFIG,'utf8'));
readline.createInterface({input:process.stdin}).on('line',line=>{
 const q=JSON.parse(line);if(!q.id)return;let result={};
 if(q.method==='initialize')result={protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'offline-fixture',version:'1'}};
 if(q.method==='tools/call'){
  const a=q.params.arguments;let body={ok:true};
  if(q.params.name==='flow_connect')body.logged_in=true;
  else if(q.params.name==='flow_generate_image'){
   body={ok:true,status:'ready_for_confirmation',references_attached:a.reference_images.length,model:'Nano Banana 2.1',ratio:'16:9'};
   if(a.auto_confirm){const id=a.prompt.match(/00[123]/)[0];fs.mkdirSync(a.output_dir,{recursive:true});const file=path.join(a.output_dir,id+'.png');fs.copyFileSync(path.join(cfg.fixtureDir,id+'.png'),file,fs.constants.COPYFILE_EXCL);body={...body,status:'completed',job_id:'mock-'+id,files:[file],media_ids:[]};}
  }result={structuredContent:body,content:[]};
 }process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:q.id,result})+'\\n');
});''',encoding='utf8')
    config=tmp_path/'flow-provider.json'
    atomic(config,{'provider':'google-flow-mcp','node':node,'server':str(server),'browser':{'fixtureDir':str(FIXTURES)}})
    project=tmp_path/'CLI'
    b=FlowBatch(project)
    b.configure(PROMPTS,[FIXTURES/'alex.png'],'https://flow.google.com/project/offline-test',project/'input/images')
    result=subprocess.run([sys.executable,'-m','money_atlas.flow.cli','run','--project',str(project),'--config',str(config)],capture_output=True,text=True,timeout=90)
    assert result.returncode==0,result.stderr
    assert json.loads(result.stdout.splitlines()[-1])['flow']['completed']==3
    assert b.status()['completed']==3
    assert not (tmp_path/'flow-provider.lock').stat().st_size==0
    one=GoogleFlowProvider(config,project)
    two=GoogleFlowProvider(config,project)
    try:
        one.connect('https://flow.google.com/project/offline-test')
        with pytest.raises(FlowFailure,match='already running'):
            two.connect('https://flow.google.com/project/offline-test')
    finally:
        one.close()
        two.close()


def test_recover_saved_mcp_job_without_browser(tmp_path):
    config=tmp_path/'config.json'
    atomic(config,{'node':'unused','server':'unused','browser':{}})
    b=FlowBatch(tmp_path/'project')
    b.configure(PROMPTS,[FIXTURES/'alex.png'],'https://flow.google.com/project/offline-test',b.project/'input/images')
    req=b.request(b.status(),b.status()['items'][0])
    provider=GoogleFlowProvider(config,b.project)
    result={'status':'completed','files':['cached.png']}
    atomic(provider.jobs/'one.json',{'kind':'image','project_url':req.project_url,'output_dir':str(req.output_dir),'phase':'done','result':result})
    assert provider.recover(req)==result and provider.process is None

def test_rebind_only_unsubmitted_batch_preserves_all_prompts_and_paths(batch):
    original=batch.status();first=read(batch.manifest);first['items'][0]['status']='preparing';atomic(batch.manifest,first)
    before=[(row['scene_id'],row['prompt'],row['target']) for row in first['items']]
    new='https://flow.google.com/project/repaired-project'
    assert batch.rebind_unsubmitted(new)['status']=='ready'
    saved=read(batch.manifest)
    assert before==[(row['scene_id'],row['prompt'],row['target']) for row in saved['items']]
    assert saved['project_rebindings'][0]['old_project_url']==original['project_url']
    assert all(row['status']=='pending' for row in saved['items'])
    assert batch.configure(PROMPTS,[FIXTURES/'alex.png'],new,batch.project/'input/images')['total']==3


@pytest.mark.parametrize('evidence',['in_flight','job','receipt','output'])
def test_rebind_refuses_any_submission_or_output_evidence(batch,evidence):
    state=read(batch.manifest)
    if evidence=='in_flight':state['items'][0]['status']='in_flight';atomic(batch.manifest,state)
    elif evidence=='job':atomic(batch.folder/'mcp-state/jobs/old.json',{'phase':'sent'})
    elif evidence=='receipt':atomic(batch.folder/'receipts/001.json',{'status':'completed'})
    else:
        target=Path(state['items'][0]['target']);target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(b'preserve')
    before=batch.manifest.read_bytes()
    with pytest.raises(FlowFailure):batch.rebind_unsubmitted('https://flow.google.com/project/repaired-project')
    assert batch.manifest.read_bytes()==before
