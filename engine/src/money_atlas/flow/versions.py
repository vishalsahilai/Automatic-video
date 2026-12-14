"""Reviewed runtime compatibility and an opt-in, credential-free release check."""
import json
from pathlib import Path
import re
from urllib.request import Request, build_opener, ProxyHandler

REGISTRY = Path(__file__).with_name('gflow_verified.json')
RELEASE_URL = 'https://api.github.com/repos/ffroliva/gflow-cli/releases/latest'


def verified_version(version):
    profile = json.loads(REGISTRY.read_text(encoding='utf-8'))['versions'].get(version)
    if not profile or profile.get('guard_contract') != 1:
        raise ValueError('Unverified gflow version. Keep the tested runtime; review compatibility and run offline/approved acceptance tests before registering an update.')
    return profile


def check_upstream(current, opener=None):
    verified_version(current)
    request = Request(RELEASE_URL, headers={'Accept':'application/vnd.github+json','User-Agent':'MoneyAtlasStudio-release-check'})
    try:
        # Do not forward provider keys, cookies, proxy credentials or GitHub tokens.
        open_url = opener or build_opener(ProxyHandler({})).open
        with open_url(request, timeout=15) as response:
            data = json.loads(response.read(1024*1024))
        tag = data.get('tag_name','')
        if not re.fullmatch(r'v?\d+\.\d+\.\d+', tag) or data.get('prerelease') or data.get('draft'):
            raise ValueError('Unrecognized stable release metadata')
        latest = tag.lstrip('v')
        known = latest in json.loads(REGISTRY.read_text(encoding='utf-8'))['versions']
        return dict(status='checked', current=current, latest=latest, latest_verified=known,
                    update_available=tuple(map(int,latest.split('.')))>tuple(map(int,current.split('.'))),
                    url='https://github.com/ffroliva/gflow-cli/releases/tag/'+tag,
                    auto_installed=False, message='Release metadata only. Untested versions are never installed or enabled automatically.')
    except Exception:
        return dict(status='unavailable', current=current, auto_installed=False,
                    message='Official release check unavailable. Existing runtime/settings unchanged; no installation attempted.')
