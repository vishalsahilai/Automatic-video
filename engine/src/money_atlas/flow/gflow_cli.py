"""Pinned gflow public CLI adapter. No MCP server, coding agent or wire replay."""
from __future__ import annotations
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import time

from .batch import atomic, digest, exclusive, read
from .provider import FlowFailure

VERSION = '0.118.0'


def redact(value):
    text = re.sub(r'https?://\S+', '[URL omitted]', str(value))
    text = re.sub(r'(?i)bearer\s+\S+|AIza[\w-]+|sk-[\w-]{15,}', '[REDACTED]', text)
    return text[:1200]


def classify_error(body, exit_code):
    error = body.get('error', {}) if isinstance(body, dict) else {}
    identity = str(error.get('class', '')) + ' ' + str(error.get('type', '')) + ' ' + str(error.get('detail', ''))
    blocked = bool(re.search(r'policy|waf|unusual.activity|restriction|recaptcha', identity, re.I))
    action = error.get('next_action', 'reconcile')
    kind = 'ZERO_CREDIT_QUOTE_REQUIRED' if 'ZERO_CREDIT_QUOTE_REQUIRED' in identity else 'POLICY_BLOCKED' if blocked else 'RATE_LIMITED' if action == 'retry_after' or error.get('status') == 429 else 'AUTH_REQUIRED' if action == 'reauth' else 'NEEDS_REVIEW'
    try: cooldown = max(0, float(error.get('retry_after', 0)))
    except (ValueError, TypeError): cooldown = 0
    return dict(code=kind, title=redact(error.get('title', 'gflow stopped')), detail=redact(error.get('detail', 'No confirmed complete result; inspect the saved operation before retrying.')),
                charged=error.get('charged', 'maybe'), next_action=action,
                operation_id=redact(error.get('operation_id', '')), completed_media_ids=error.get('completed_media_ids', []),
                cooldown_until=time.time() + cooldown, exit_code=exit_code, retryable=bool(error.get('retryable', False)))


class GflowCLIProvider:
    def __init__(self, config_file, project, runner=None):
        self.config_file = Path(config_file).resolve()
        self.options = read(self.config_file)
        from .versions import verified_version
        self.version = self.options.get('version', VERSION)
        verified_version(self.version)
        self.project = Path(project).resolve()
        self.run_process = runner or subprocess.run
        base = Path(self.options.get('runtime_root', self.config_file.parent))
        binary = Path(os.path.expandvars(self.options.get('python', '')))
        self.python = binary if binary.is_absolute() else base / binary
        self.home = Path(os.path.expandvars(self.options.get('home', ''))).expanduser()
        self.profile = self.options.get('profile', 'default')
        if not self.home.is_absolute() or not re.fullmatch(r'[\w-]{1,64}', self.profile):
            raise FlowFailure('Configure an absolute isolated gflow data directory and a plain profile name.')
        self.jobs = self.project / 'flow/gflow-jobs'
        self.verified = False

    def environment(self):
        env = {k: v for k, v in os.environ.items() if not k.startswith(('GFLOW_', 'FLOW_CLI_', 'CODEX', 'OPENAI', 'QWEN', 'GEMINI', 'DEEPGRAM', 'SLACK')) and k.upper() not in {'PYTHONPATH', 'PYTHONHOME', 'VIRTUAL_ENV', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY'}}
        env.update(GFLOW_CLI_HOME=str(self.home), GFLOW_CLI_TRANSPORT='ui_automation',
                   MONEY_ATLAS_GFLOW_VERIFIED_VERSION=self.version,
                   GFLOW_CLI_BROWSER_VISIBILITY='headed', GFLOW_CLI_BROWSER_ENGINE='playwright',
                   GFLOW_CLI_FLOW_HOST='flow.google.com', GFLOW_CLI_UI_MODE='classic',
                   GFLOW_CLI_EXPERIMENTAL_TRANSPORTS='0', GFLOW_CLI_WIRE_READS='0', GFLOW_CLI_WIRE_WRITES='0',
                   GFLOW_CLI_UPDATE_CHECK='0', GFLOW_CLI_MAX_CREDITS='0', GFLOW_CLI_CONCURRENCY='1',
                   GFLOW_CLI_BROWSER_PROXY='', PYTHONUTF8='1')
        return env

    def invoke(self, arguments, timeout=180, *, version=False, quote_identity=None, guard_check=False):
        self.home.mkdir(parents=True, exist_ok=True)
        generation = bool(arguments and arguments[0] == 'image')
        entry = [str(Path(__file__).with_name('gflow_guard.py'))] if generation or guard_check else ['-m', 'gflow_cli']
        command = [str(self.python), '-I'] + (['-c', 'import importlib.metadata;print(importlib.metadata.version("gflow-cli"))'] if version else [*entry, *arguments])
        env = self.environment()
        env.pop('MONEY_ATLAS_FLOW_REQUEST_ID', None)
        if generation:
            if not re.fullmatch(r'[a-f0-9]{64}', quote_identity or ''):
                raise FlowFailure('Missing durable quote request identity; nothing submitted.')
            env['MONEY_ATLAS_FLOW_REQUEST_ID'] = quote_identity
        return self.run_process(command, cwd=self.home, env=env, capture_output=True,
                                text=True, encoding='utf-8', errors='replace', timeout=timeout,
                                creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)

    def verify(self):
        if self.verified: return
        if not self.python.is_file(): raise FlowFailure('The pinned isolated gflow Python runtime is missing; run the documented setup script.')
        result = self.invoke([], version=True)
        if result.returncode or result.stdout.strip() != self.version:
            raise FlowFailure('Expected verified isolated gflow-cli '+self.version+'; dependencies were not changed automatically.')
        check = self.invoke(['--money-atlas-guard-check'], guard_check=True)
        try: proof = json.loads(check.stdout)
        except ValueError: proof = {}
        if check.returncode or proof != {'guard': 1, 'version': self.version}:
            raise FlowFailure('Pinned zero-credit image guard is unavailable/incompatible; generation refused.')
        self.verified = True

    def health(self):
        self.verify()
        caps = self.invoke(['capabilities', '--profile', self.profile, '--json'])
        try: capabilities = json.loads(caps.stdout)
        except ValueError: raise FlowFailure('gflow capability output was not valid JSON; no generation was attempted.') from None
        if capabilities.get('error',{}).get('next_action')=='reauth':
            # A named profile must already exist for this local inventory.
            # The unscoped inventory documents support without probing Flow.
            caps=self.invoke(['capabilities','--json'])
            try:capabilities=json.loads(caps.stdout)
            except ValueError:raise FlowFailure('gflow capability inventory was not valid JSON.') from None
        if caps.returncode or not isinstance(capabilities.get('capabilities'),dict):
            raise FlowFailure('Pinned gflow capability/configuration check failed; no generation was attempted.')
        status = self.invoke(['auth', 'status', '--profile', self.profile])
        return dict(provider='gflow-cli', version=self.version, authenticated=status.returncode == 0,
                    authentication_exit_code=status.returncode, generation_enabled=bool(self.options.get('generation_enabled', False)),
                    live_compatibility='unverified', transport='ui_automation', browser='headed/playwright', zero_credit_guard=True,
                    capabilities=capabilities, message='Authentication verified; image generation remains untested.' if status.returncode == 0 else 'No verified session in the isolated profile. Sign in manually; no existing profile was copied.')

    def generation_gate(self):
        if self.options.get('generation_enabled') is not True:
            raise FlowFailure('POLICY_BLOCKED: gflow live generation is disabled. Resolve the existing Flow restriction and approve one controlled reference-image acceptance test before enabling a batch.')

    def arguments(self, request):
        match = re.fullmatch(r'https://flow\.google\.com/project/([A-Za-z0-9-]+)', request.project_url)
        if not match: raise FlowFailure('Choose an existing flow.google.com project; this adapter never creates projects per scene.')
        args = ['image', 'i2i' if request.references else 't2i', request.prompt,
                '--provider', 'flow', '--model', 'nano21', '--aspect', '16:9', '--count', '1',
                '--project', match[1], '--profile', self.profile, '--transport', 'ui_automation',
                '--ui-mode', 'classic', '--browser-visibility', 'headed', '--out', str(request.output_dir), '--json']
        for ref in request.references:
            if not ref.is_file(): raise FlowFailure('The saved project reference is missing; nothing submitted.')
            args.extend(['--ref', str(ref)])
        return args

    def identity(self, request):
        data = dict(scene=request.scene_id, prompt=request.prompt, refs=[digest(p) for p in request.references], project=request.project_url, version=self.version)
        return hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()

    def record_path(self, request):
        return self.jobs / (self.identity(request) + '.json')

    def prepare(self, request):
        self.verify(); self.arguments(request)
        for legacy in (self.project/'flow/mcp-state/jobs').glob('*.json'):
            record = read(legacy, {})
            if record.get('output_dir') == str(request.output_dir):
                raise FlowFailure('An existing legacy Flow job belongs to this scene. It was preserved; changing providers cannot resubmit it.')
        status = self.health()
        if not status['authenticated']: raise FlowFailure('AUTH_REQUIRED: '+status['message'])
        self.generation_gate()
        return dict(status='ready_for_confirmation', provider='gflow-cli', version=self.version, references_attached=len(request.references),
                    model='Nano Banana 2.1', ratio='16:9', composer_verified=False,
                    message='Local inputs/auth checked. The pinned Direct Image guard must read a fresh zero-credit UI quote before every submit; no composer or generation was opened.')

    def generate(self, request):
        self.generation_gate(); self.verify()
        with exclusive(self.home/'money-atlas-provider.lock'):
            file = self.record_path(request)
            previous = read(file)
            if previous:
                if previous.get('status') == 'completed': return self.recover(request)
                raise FlowFailure('NEEDS_REVIEW: a durable gflow submission intent already exists. It will not be resubmitted.')
            # Refuse legacy job evidence even if callers skip prepare().
            for legacy in (self.project/'flow/mcp-state/jobs').glob('*.json'):
                if read(legacy, {}).get('output_dir') == str(request.output_dir): raise FlowFailure('Existing legacy request preserved; no gflow submission allowed.')
            request.output_dir.mkdir(parents=True, exist_ok=True)
            intent = dict(status='submitting', scene_id=request.scene_id, request_sha256=self.identity(request), created=time.time(), provider='gflow-cli', version=self.version)
            atomic(file, intent)  # OS/thread-safe checkpoint before starting a blocking CLI.
            try:
                process = self.invoke(self.arguments(request), timeout=600, quote_identity=self.identity(request))
                proofs = []
                for line in process.stderr.splitlines():
                    if line.startswith('MA_FLOW_ZERO_QUOTE '):
                        try: proofs.append(json.loads(line[len('MA_FLOW_ZERO_QUOTE '):]))
                        except ValueError: pass
                if proofs:
                    intent['quote_evidence'] = proofs
                try: body = json.loads(process.stdout)
                except ValueError: raise FlowFailure('NEEDS_REVIEW: gflow returned no valid JSON result; the request will not be repeated.') from None
                if process.returncode or body.get('status') != 'ok':
                    failure = classify_error(body, process.returncode)
                    intent.update(status='stopped', failure=failure); atomic(file, intent)
                    raise FlowFailure(failure['code']+': '+failure['title']+' — '+failure['detail']+'; next action: '+str(failure['next_action'])+'. No automatic retry.')
                if len(proofs) != 1 or proofs[0].get('request_id') != self.identity(request) or proofs[0].get('quoted_credits') != 0 or not isinstance(proofs[0].get('checked_at'), (int,float)) or not intent['created']-1 <= proofs[0]['checked_at'] <= time.time():
                    raise FlowFailure('NEEDS_REVIEW: no unique fresh zero-credit quote receipt; do not resubmit this request.')
                images = body.get('images', [])
                if len(images) != 1 or body.get('count') != 1 or body.get('missing_media_ids'):
                    raise FlowFailure('NEEDS_REVIEW: gflow did not return exactly one fully downloaded image.')
                item = images[0]; target = Path(item['local_path']).resolve(strict=True)
                if request.references and body.get('ref_count') != len(request.references):
                    raise FlowFailure('NEEDS_REVIEW: returned reference count does not match the saved request.')
                if item.get('aspect_ratio') != 'IMAGE_ASPECT_RATIO_LANDSCAPE':
                    raise FlowFailure('NEEDS_REVIEW: returned image aspect metadata does not confirm landscape 16:9.')
                if not target.is_relative_to(request.output_dir.resolve()): raise FlowFailure('gflow output is outside the scene download directory.')
                if body.get('project_id') != request.project_url.rsplit('/', 1)[-1]: raise FlowFailure('gflow returned the wrong project identity.')
                if body.get('route') not in {None, 'ui_automation', 'ui'} or body.get('retried'):
                    raise FlowFailure('NEEDS_REVIEW: unexpected transport/retry reported; no further images will be submitted.')
                result = dict(status='completed', files=[str(target)], media_ids=[item['media_name']], job_id=file.stem,
                              references_attached=len(request.references), model='Nano Banana 2.1', ratio='16:9', provider='gflow-cli', version=self.version,
                              quote=proofs[0])
                intent.update(status='completed', result=result, source_sha256=digest(target)); atomic(file, intent)
                return result
            except BaseException:
                if intent['status'] == 'submitting': intent['status'] = 'needs_review'; atomic(file, intent)
                raise

    def recover(self, request):
        record = read(self.record_path(request), {})
        if record.get('status') == 'completed':
            result = record['result']; path = Path(result['files'][0])
            if path.is_file() and digest(path) == record['source_sha256']: return result
            raise FlowFailure('Completed gflow download is missing/changed; restore it, never regenerate automatically.')
        failure = record.get('failure', {})
        if failure.get('cooldown_until', 0) > time.time(): raise FlowFailure('RATE_LIMITED: saved cooldown has not expired; no request submitted.')
        raise FlowFailure('NEEDS_REVIEW: CLI has no verified idempotent image-submit/reconcile command. Review saved operation '+str(failure.get('operation_id', ''))+'; no fresh generation was attempted.')

    def close(self): pass
