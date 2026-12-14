import json
from pathlib import Path
from io import BytesIO
import subprocess
import sys
import pytest
from money_atlas.flow.batch import atomic
from money_atlas.flow.factory import make_provider
from money_atlas.flow.configuration import selected_config
from money_atlas.flow.versions import check_upstream, verified_version
from money_atlas.secure_settings import SettingsStore,crypt
from tests.integration.test_automation import preferences


def test_retired_provider_cannot_start_or_transfer_jobs(tmp_path,monkeypatch):
    project=tmp_path/'project';file=project/'automation/flow-provider.json'
    legacy={'provider':'google-flow-mcp','node':'old-node','server':'old-server'}
    atomic(file,legacy);atomic(project/'flow/batch.json',{'items':[{'status':'needs_review','prompt':'saved prompt'}]})
    atomic(project/'flow/mcp-state/jobs/old.json',{'phase':'sent','job_id':'uncertain'})
    before={str(f):f.read_bytes() for f in project.rglob('*.json')}
    monkeypatch.setattr(subprocess,'Popen',lambda *a,**kw:pytest.fail('Retired provider must not spawn'))
    assert selected_config(tmp_path,preferences(),project)==legacy
    with pytest.raises(RuntimeError,match='LEGACY_PROVIDER_RETIRED'):make_provider(file,project)
    assert before=={str(f):f.read_bytes() for f in project.rglob('*.json')}


def test_only_new_batches_use_gflow_regardless_of_old_preferences(tmp_path):
    assert selected_config(tmp_path,dict(preferences(),image_provider='google-flow-mcp'))['provider']=='gflow-cli'


def test_lost_batch_manifest_does_not_authorize_historical_resubmission(tmp_path):
    project=tmp_path/'project'
    atomic(project/'flow/mcp-state/jobs/old.json',{'phase':'sent'})
    atomic(project/'automation/flow-provider.json',{'provider':'gflow-cli'})
    before=(project/'flow/mcp-state/jobs/old.json').read_bytes()
    assert selected_config(tmp_path,preferences(),project)['provider']=='retired-historical'
    assert (project/'flow/mcp-state/jobs/old.json').read_bytes()==before


def test_settings_preserve_credentials_without_exposing_old_controls(tmp_path):
    store=SettingsStore(tmp_path/'settings.dpapi',tmp_path)
    store.path.write_bytes(crypt(json.dumps(dict(preferences(),image_provider='google-flow-mcp',flow_port=9467,flow_profile='old-profile',gflow_generation_enabled=True)).encode()))
    before=store.path.read_bytes();public=store.public()
    assert store.path.read_bytes()==before
    assert public['image_provider']=='gflow-cli' and not public['gflow_generation_enabled']
    assert 'flow_port' not in public and 'flow_profile' not in public and 'openai_key' not in public
    store.save({'openai_model':'new-offline-model'})
    assert store.load()['openai_key']==preferences()['openai_key']
    with pytest.raises(ValueError):store.save({'image_provider':'google-flow-mcp'})
    with pytest.raises(ValueError,match='Unverified'):store.save({'gflow_version':'99.0.0'})


def test_release_check_cannot_install_or_send_credentials(monkeypatch):
    monkeypatch.setattr(subprocess,'run',lambda *a,**kw:pytest.fail('No installation'))
    def open_url(request,timeout):
        assert request.full_url=='https://api.github.com/repos/ffroliva/gflow-cli/releases/latest'
        assert not request.has_header('Authorization') and not request.has_header('Cookie')
        return BytesIO(json.dumps({'tag_name':'v0.119.0','draft':False,'prerelease':False}).encode())
    result=check_upstream('0.118.0',open_url)
    assert result['update_available'] and not result['latest_verified'] and not result['auto_installed']
    with pytest.raises(ValueError):verified_version('0.119.0')


@pytest.mark.parametrize('data',[{'tag_name':'v99.0.0','draft':True},{'tag_name':'bad'},{'tag_name':'v1.0.0','prerelease':True}])
def test_invalid_release_does_not_change_runtime(data):
    result=check_upstream('0.118.0',lambda *a,**k:BytesIO(json.dumps(data).encode()))
    assert result['status']=='unavailable' and not result['auto_installed']


def test_unverified_installer_refuses_before_creating_environment(tmp_path):
    root=Path(__file__).resolve().parents[3];dest=tmp_path/'new-runtime'
    r=subprocess.run([sys.executable,str(root/'scripts/install_gflow.py'),'--destination',str(dest),'--version','99.0.0'],capture_output=True,text=True,timeout=30)
    assert r.returncode and not dest.exists() and 'Unverified' in r.stderr
