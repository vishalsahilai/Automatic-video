"""Replaceable Google Flow provider: Python stdlib -> local Node MCP over stdio."""
from __future__ import annotations

import json
import os
import queue
import subprocess
import threading
import time
from pathlib import Path

from .batch import atomic, exclusive, read
from .provider import FlowFailure, ImageRequest


class GoogleFlowProvider:
    def __init__(self, config_file: Path, project: Path):
        self.config_file = config_file.resolve()
        self.options = read(self.config_file)
        if not self.options:
            raise FlowFailure("Missing flow-provider.json; configure the local Node MCP runtime first.")
        from .factory import resolve_config
        self.options=resolve_config(self.options,self.config_file.parent)
        self.project = project.resolve()
        self.process = None
        self.messages = queue.Queue()
        self.sequence = 0
        self.guard = None
        self.jobs = self.project / 'flow' / 'mcp-state' / 'jobs'

    def connect(self, project_url):
        if self.process is not None:
            return
        guard = exclusive(Path(self.options.get('lock_file',self.config_file.parent / 'flow-provider.lock')))
        guard.__enter__()
        self.guard = guard
        try:
            runtime = Path(self.options['server'])
            config = dict(self.options['browser'])
            config['stateDir'] = str(self.project / 'flow' / 'mcp-state')
            config_path = self.project / 'flow' / 'mcp-config.json'
            atomic(config_path, config)
            env = os.environ.copy()
            for key in list(env):
                if key.startswith(('FLOW_MCP_', 'GFLOW_CLI_', 'FLOW_CLI_', 'CODEX')) or key in {
                    'OPENAI_API_KEY', 'QWEN_API_KEY', 'DASHSCOPE_API_KEY', 'DEEPGRAM_API_KEY', 'ELEVENLABS_API_KEY','NODE_OPTIONS','ELECTRON_RUN_AS_NODE'}:
                    env.pop(key)
            env['FLOW_MCP_CONFIG'] = str(config_path)
            self.process = subprocess.Popen([self.options['node'], str(runtime)], cwd=runtime.parent,
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                text=True, encoding='utf8', errors='replace', env=env,
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
            child = self.process
            def output():
                for line in child.stdout:
                    try:
                        self.messages.put(json.loads(line))
                    except ValueError:
                        pass
                self.messages.put(None)
            def drain_errors():
                # Provider may log signed media URLs. Deliberately do not persist stderr.
                for _ in child.stderr:
                    pass
            threading.Thread(target=output, daemon=True).start()
            threading.Thread(target=drain_errors, daemon=True).start()
            self.rpc('initialize', {'protocolVersion': '2025-06-18', 'capabilities': {},
                                    'clientInfo': {'name': 'money-atlas-flow-provider', 'version': '1.0.0'}})
            self.send({'jsonrpc': '2.0', 'method': 'notifications/initialized'})
            connected = self.call('flow_connect', {'open_url': project_url})
            if not connected.get('logged_in'):
                raise FlowFailure('Google Flow login is required in the configured normal Chrome profile.')
        except Exception:
            self.close()
            raise

    def send(self, message):
        self.process.stdin.write(json.dumps(message) + '\n')
        self.process.stdin.flush()

    def rpc(self, method, params, timeout=480):
        self.sequence += 1
        ident = self.sequence
        self.send({'jsonrpc': '2.0', 'id': ident, 'method': method, 'params': params})
        deadline = time.monotonic() + timeout
        while True:
            try:
                result = self.messages.get(timeout=max(.01, deadline - time.monotonic()))
            except queue.Empty as exc:
                raise FlowFailure('Local Flow worker timed out; resume will recover the existing job, not regenerate it.') from exc
            if result is None:
                raise FlowFailure('Local Flow worker exited; existing job requires recovery.')
            if result.get('id') != ident:
                continue
            if 'error' in result:
                raise FlowFailure('Local Flow MCP protocol error; stopped without automatic retries.')
            return result['result']

    def call(self, name, arguments):
        result = self.rpc('tools/call', {'name': name, 'arguments': arguments})
        body = result.get('structuredContent')
        if body is None:
            body = json.loads(next(item['text'] for item in result['content'] if item['type'] == 'text'))
        if result.get('isError') or not body.get('ok', True):
            raise FlowFailure(str(body.get('code', 'FLOW_ERROR')) + ': ' + str(body.get('message', 'Flow stopped')))
        return body

    def arguments(self, request, **extra):
        return dict(prompt=request.prompt, model='nano-banana-2', ratio='16:9', count=1,
                    reference_images=[str(p) for p in request.references], project_url=request.project_url,
                    output_dir=str(request.output_dir), resume=False, **extra)

    def prepare(self, request: ImageRequest):
        self.connect(request.project_url)
        result = self.call('flow_generate_image', self.arguments(request, auto_confirm=False))
        if result.get('status') != 'ready_for_confirmation' or result.get('references_attached') != len(request.references):
            raise FlowFailure('Flow composer/reference preparation failed; nothing will be submitted.')
        if result.get('model') != 'Nano Banana 2.1' or result.get('ratio') != '16:9':
            raise FlowFailure('Flow returned unexpected model/aspect settings; stopped.')
        return result

    def generate(self, request: ImageRequest):
        self.connect(request.project_url)
        result = self.call('flow_generate_image', self.arguments(request, auto_confirm=True))
        if result.get('references_attached') != len(request.references):
            raise FlowFailure('Generation did not confirm the requested character references.')
        return result

    def recover(self, request: ImageRequest):
        # Job records are created before Enter is pressed. Match exact scene output directory.
        jobs = []
        for file in self.jobs.glob('*.json'):
            job = read(file)
            if job.get('kind') == 'image' and job.get('project_url') == request.project_url and Path(job.get('output_dir', '')).resolve() == request.output_dir.resolve():
                jobs.append(job)
        if len(jobs) != 1:
            raise FlowFailure('Interrupted submission cannot be identified uniquely. Manual review required; no regeneration was attempted.')
        job = jobs[0]
        if job.get('phase') == 'done' and job.get('result'):
            return job['result']
        if not job.get('request_id'):
            raise FlowFailure('This legacy Flow job has no Agent session/request identity. Manual review required; it will not be connected, reset or resubmitted automatically.')
        if job.get('phase') == 'failed':
            raise FlowFailure('The tracked Agent request explicitly failed. Review its saved reply before authorizing a fresh retry.')
        self.connect(request.project_url)
        args = self.arguments(request, auto_confirm=True)
        args.update(resume=True, job_id=job['job_id'])
        return self.call('flow_generate_image', args)

    def close(self):
        if self.process is not None:
            process, self.process = self.process, None
            try:
                process.stdin.close()
                process.wait(timeout=15)
            except (OSError, subprocess.TimeoutExpired):
                process.terminate()
                process.wait(timeout=10)
        if self.guard is not None:
            guard, self.guard = self.guard, None
            guard.__exit__(None, None, None)
