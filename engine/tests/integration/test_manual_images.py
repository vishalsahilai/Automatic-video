import hashlib,json,shutil
from pathlib import Path
import pytest
import subprocess
from money_atlas.manual_images import ManualImages
from money_atlas.automation import create_video,VideoWorkflow
from money_atlas.planning import ScriptPlanner
from money_atlas.config import Settings
from money_atlas.checkpoints import atomic,read
from money_atlas.flow.batch import digest,exclusive
from tests.integration.test_automation import preferences,MemoryStore,FixtureAPI,FIXTURES


@pytest.fixture
def project(tmp_path):
    root=create_video(tmp_path/'workspace','Manual test','One scene. Two scenes. Three scenes.',preferences())
    ScriptPlanner(FixtureAPI(),root/'automation/planning').plan((root/'input/script.txt').read_text(),'Manual test')
    atomic(root/'flow/mcp-state/jobs/old.json',{'phase':'sent','job_id':'preserve-uncertain'})
    return root


def sources(tmp_path):
    folder=tmp_path/'selected';folder.mkdir(exist_ok=True)
    for i in range(1,4):shutil.copy2(FIXTURES/f'{i:03d}.png',folder/f'L{i:03d}.png')
    return list(folder.glob('*.png'))


def test_partial_complete_reopen_skip_and_historical_preservation(project,tmp_path):
    before={str(f):digest(f) for f in (project/'automation/planning').rglob('*.json')}
    old=(project/'flow/mcp-state/jobs/old.json').read_bytes();files=sources(tmp_path);m=ManualImages(project)
    assert not m.import_files(files[:1])['ready']
    assert m.import_files(files[1:])['ready']
    hashes={str(f):digest(f) for f in (project/'input/images').glob('*.png')}
    assert ManualImages(project).recover()['ready']
    assert m.import_files(files)['completed']==3
    assert hashes=={str(f):digest(f) for f in (project/'input/images').glob('*.png')}
    assert before=={str(f):digest(f) for f in (project/'automation/planning').rglob('*.json')}
    assert (project/'flow/mcp-state/jobs/old.json').read_bytes()==old


@pytest.mark.parametrize('problem',['unknown','duplicate','corrupt','existing'])
def test_invalid_selection_has_no_partial_publication(project,tmp_path,problem):
    files=sources(tmp_path)
    if problem=='unknown':files[1].rename(files[1].with_name('999.png'));files[1]=files[1].with_name('999.png')
    elif problem=='duplicate':shutil.copy2(files[0],files[0].with_name('001.png'));files.append(files[0].with_name('001.png'))
    elif problem=='corrupt':files[1].write_bytes(b'not an image')
    else:shutil.copy2(files[1],project/'input/images/L001.png')
    before={str(f):f.read_bytes() for f in (project/'input/images').glob('*')}
    with pytest.raises((ValueError,OSError,subprocess.CalledProcessError)):ManualImages(project).import_files(files)
    assert before=={str(f):f.read_bytes() for f in (project/'input/images').glob('*')}
    assert not (project/'automation/manual-images.json').exists()


def test_import_crash_recovers_local_staging_without_remote_requests(project,tmp_path,monkeypatch):
    m=ManualImages(project);original=m._publish
    monkeypatch.setattr(m,'_publish',lambda *_:(_ for _ in ()).throw(SystemExit('simulated import crash')))
    with pytest.raises(SystemExit):m.import_files(sources(tmp_path))
    assert read(project/'automation/job.json')['manual_images_enabled']
    assert ManualImages(project).recover()['ready']


def test_changed_completed_image_and_script_stop(project,tmp_path):
    m=ManualImages(project);m.import_files(sources(tmp_path));target=project/'input/images/L001.png';target.write_bytes(b'changed')
    with pytest.raises(ValueError,match='changed'):m.recover()
    assert target.read_bytes()==b'changed'


def test_crash_between_receipt_and_workflow_flag_recovers_without_flow(project,tmp_path,monkeypatch):
    import money_atlas.manual_images as module
    original=module.atomic
    def crash(path,data):
        if Path(path)==project/'automation/job.json' and data.get('manual_images_enabled'):raise SystemExit('crash after receipt')
        return original(path,data)
    monkeypatch.setattr(module,'atomic',crash)
    with pytest.raises(SystemExit):ManualImages(project).import_files(sources(tmp_path))
    assert not read(project/'automation/job.json').get('manual_images_enabled')
    monkeypatch.setattr(module,'atomic',original)
    fail=lambda *_:pytest.fail('No AI or Flow request during manual recovery')
    def stop(*_):raise RuntimeError('offline stop after local recovery')
    w=VideoWorkflow(project,project/'no-runtime',Settings(),MemoryStore(preferences()),planner_factory=fail,provider_factory=fail,pipeline_factory=stop)
    with pytest.raises(RuntimeError,match='offline stop after local recovery'):w.run()
    assert ManualImages(project).status(verify=True)['ready']


def test_active_flow_worker_prevents_import(project,tmp_path):
    with exclusive(project/'flow/worker.lock'):
        with pytest.raises(RuntimeError):ManualImages(project).import_files(sources(tmp_path))


def test_jpeg_webp_and_transparent_png_keep_decoded_pixels_and_dimensions(project,tmp_path):
    files=sources(tmp_path);m=ManualImages(project);converted=[]
    for src,ext in zip(files,['jpg','webp','png']):
        if ext!='png':
            dest=src.with_suffix('.'+ext)
            subprocess.run([m.ffmpeg,'-nostdin','-v','error','-n','-i',str(src),'-frames:v','1',str(dest)],check=True,capture_output=True)
            src.unlink();converted.append(dest)
        else:
            src.unlink();subprocess.run([m.ffmpeg,'-nostdin','-v','error','-f','lavfi','-i','color=c=red@0.2:s=128x64,format=rgba','-frames:v','1',str(src)],check=True,capture_output=True);converted.append(src)
    before=[m.pixels(p) for p in converted]
    assert m.import_files(converted)['ready']
    assert before==[m.pixels(project/'input/images'/f'L{i:03d}.png') for i in range(1,4)]


def test_manual_resume_reuses_planning_and_waits_without_calling_providers(project):
    m=ManualImages(project);m.enable()
    before={str(f):digest(f) for f in (project/'automation/planning').rglob('*.json')}
    fail=lambda *_:pytest.fail('Cached manual continuation must not call AI or Flow')
    w=VideoWorkflow(project,project/'unused-engine',Settings(),MemoryStore(preferences()),planner_factory=fail,provider_factory=fail)
    assert w.run()['status']=='awaiting_images'
    assert before=={str(f):digest(f) for f in (project/'automation/planning').rglob('*.json')}


def test_full_manual_workflow_cached_audio_mp4_editable_and_approval(tmp_path,monkeypatch):
    cached=Path(r'C:\Users\sahil\MoneyAtlasTests\accept-20261213-134228\workspace\FLOW_COMPAT')
    if not cached.exists():pytest.skip('Cached narration fixture unavailable')
    prefs=preferences();script=(cached/'input/script.txt').read_text(encoding='utf8');root=create_video(tmp_path/'workspace','Manual documentary',script,prefs)
    ScriptPlanner(FixtureAPI(),root/'automation/planning').plan(script,'Manual documentary')
    (root/'tts').mkdir();shutil.copy2(cached/'input/narration.wav',root/'tts/narration.wav');shutil.copytree(cached/'transcription',root/'transcription')
    ManualImages(root).import_files(sources(tmp_path))
    from money_atlas.pipeline import Pipeline
    from money_atlas.tts import DeepgramTTS
    monkeypatch.setattr(DeepgramTTS,'synthesize_chunks',lambda *a,**k:pytest.fail('Cached narration must not call Deepgram'))
    fail=lambda *_:pytest.fail('Completed planning and manual images must not call AI/Flow')
    notices=[]
    w=VideoWorkflow(root,tmp_path/'no-gflow-runtime',Settings(workspace=root.parent,preset='ultrafast',crf=28,caption_font_size=16),MemoryStore(prefs),planner_factory=fail,provider_factory=fail,pipeline_factory=Pipeline,notifier=lambda *a:(notices.append(1) or (200,'ok')))
    assert w.run()['status']=='awaiting_review'
    state=read(w.file);assert Path(state['final']).is_file() and Path(state['editable']).is_file()
    native=json.loads(Path(state['editable']).read_text());assert len(native['videoClips'])==3 and len(native['textClips'])==3 and len(native['audioClips'])==1
    sha=digest(Path(state['final']));assert w.run()['status']=='awaiting_review' and digest(Path(state['final']))==sha and len(notices)==1
    assert w.approve()['status']=='approved'
