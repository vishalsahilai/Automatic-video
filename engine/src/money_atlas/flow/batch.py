"""Durable sequential batches. Unknown submissions are recovered, never repeated."""
from __future__ import annotations

import contextlib
import hashlib
import json
import os
import re
import shutil
import subprocess
import time
import uuid
from pathlib import Path

from .provider import FlowFailure, ImageProvider, ImageRequest


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


# Re-export the shared checkpoint helpers for existing callers.
from ..checkpoints import atomic, read


@contextlib.contextmanager
def exclusive(path: Path):
    """OS-owned lock: releases on worker crash, without stale lock-file deletion."""
    path.parent.mkdir(parents=True, exist_ok=True)
    handle = path.open("a+b")
    handle.seek(0, 2)
    if handle.tell() == 0:
        handle.write(b"0")
        handle.flush()
    handle.seek(0)
    try:
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError as exc:
        handle.close()
        raise FlowFailure("A Flow worker is already running for this project.") from exc
    try:
        yield
    finally:
        if os.name == "nt":
            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            fcntl.flock(handle, fcntl.LOCK_UN)
        handle.close()


def parse_prompts(value) -> list[dict]:
    if isinstance(value, str):
        text = value.strip()
        if text.startswith(("[", "{")):
            value = json.loads(text)
        else:
            value = []
            for raw in text.splitlines():
                if not raw.strip():
                    continue
                match = re.match(r"^\s*(?:[Ll])?(\d{1,6})\s*[:.)-]\s*(.+)$", raw)
                if not match:
                    raise ValueError("Use one numbered prompt per line: 001: scene description")
                value.append({"scene_id": match[1], "prompt": match[2]})
    if isinstance(value, dict):
        value = value.get("scenes")
    if not isinstance(value, list) or not value or len(value) > 5000:
        raise ValueError("Supply 1–5000 numbered prompts as text or a JSON scenes array.")
    rows = []
    for item in value:
        number = str(item.get("scene_id", item.get("number", "")))
        if not re.fullmatch(r"[Ll]?\d{1,6}", number):
            raise ValueError("Every prompt needs a positive numeric scene_id.")
        number = int(number.lstrip("Ll"))
        prompt = str(item.get("prompt", "")).strip()
        if number < 1 or not prompt or len(prompt) > 30000:
            raise ValueError("Prompt IDs must be positive; descriptions must be nonempty and at most 30000 characters.")
        rows.append({"scene_id": f"{number:03d}", "prompt": prompt})
    if len({r['scene_id'] for r in rows}) != len(rows):
        raise ValueError("Duplicate prompt numbers are not allowed.")
    return sorted(rows, key=lambda row: int(row['scene_id']))


class FlowBatch:
    def __init__(self, project: Path, *, ffmpeg="ffmpeg", ffprobe="ffprobe", event=None):
        self.project = project.resolve()
        self.folder = self.project / "flow"
        self.manifest = self.folder / "batch.json"
        self.lock = self.folder / "worker.lock"
        self.control_file = self.folder / "control.json"
        self.ffmpeg, self.ffprobe = ffmpeg, ffprobe
        self.event = event or (lambda state: None)

    def status(self) -> dict:
        state = read(self.manifest, {"status": "not_configured", "items": []})
        state["total"] = len(state["items"])
        state["completed"] = sum(row["status"] == "completed" for row in state["items"])
        state["active"] = False
        if self.lock.exists():
            try:
                with exclusive(self.lock):
                    if state["status"] in {"running", "preparing"}:
                        state["status"] = "interrupted"
            except FlowFailure:
                state["active"] = True
        return state

    def save(self, state):
        state["updated"] = time.time()
        atomic(self.manifest, state)
        view = {key: state.get(key) for key in ('status', 'error', 'updated', 'prepared_scene')}
        view.update(total=len(state["items"]), completed=sum(r["status"] == "completed" for r in state["items"]),
                    items=[{key: row.get(key) for key in ('scene_id', 'status', 'error')} for row in state['items']])
        self.event(view)

    def configure(self, prompts, references, project_url, images: Path, pattern="L{number:03d}"):
        rows = parse_prompts(prompts)
        if not re.fullmatch(r"https://flow\.google\.com/project/[A-Za-z0-9-]+", project_url):
            raise ValueError("Use a Google Flow project URL: https://flow.google.com/project/…")
        images = images.resolve()
        if not images.is_relative_to(self.project):
            raise ValueError("Image output must remain inside the selected video project.")
        refs = [Path(p).resolve(strict=True) for p in references]
        if any(not p.is_file() or p.suffix.lower() not in {".png", ".jpg", ".jpeg", ".webp"} for p in refs):
            raise ValueError("Character references must be PNG, JPEG or WebP files.")
        ref_data = [{"sha256": digest(p), "name": p.name} for p in refs]
        identity = {"prompts": rows, "references": [r['sha256'] for r in ref_data], "project_url": project_url,
                    "images": str(images), "pattern": pattern, "model": "nano-banana-2", "ratio": "16:9"}
        fingerprint = hashlib.sha256(json.dumps(identity, sort_keys=True).encode()).hexdigest()
        with exclusive(self.lock):
            existing = read(self.manifest)
            if existing:
                if existing["fingerprint"] != fingerprint:
                    raise FlowFailure("This project already has a different Flow batch. Existing prompts, references and images were preserved; use a new project for a different batch.")
                return self.status()
            targets = set()
            for row in rows:
                stem = pattern.format(number=int(row['scene_id']), line_id="L"+row['scene_id'])
                if not re.fullmatch(r"[A-Za-z0-9_-]+", stem):
                    raise ValueError("IMAGE_PATTERN must produce a plain numbered filename.")
                target = images / (stem + ".png")
                if str(target).lower() in targets:
                    raise ValueError("IMAGE_PATTERN maps multiple prompts to the same filename.")
                targets.add(str(target).lower())
                if any(images.glob(stem + ".*")):
                    raise FlowFailure(f"Existing image for {stem}; refusing to replace or regenerate it.")
                row.update(status="pending", target=str(target), error=None)
            staged = []
            for src, meta in zip(refs, ref_data):
                dest = self.folder / "references" / (meta['sha256'] + src.suffix.lower())
                dest.parent.mkdir(parents=True, exist_ok=True)
                if not dest.exists():
                    shutil.copy2(src, dest)
                if digest(dest) != meta['sha256']:
                    raise FlowFailure("Character reference integrity mismatch.")
                staged.append(dict(meta, path=str(dest)))
            state = dict(schema_version=1, fingerprint=fingerprint, project_url=project_url, references=staged,
                         items=rows, status="ready", error=None, created=time.time())
            self.save(state)
            return self.status()

    def rebind_unsubmitted(self, project_url, pattern="L{number:03d}"):
        """Explicit destination repair only before any image intent/job/output exists."""
        if not re.fullmatch(r"https://flow\.google\.com/project/[A-Za-z0-9-]+",project_url):raise ValueError('Choose a valid Flow project URL.')
        with exclusive(self.lock):
            state=read(self.manifest)
            if not state:raise FlowFailure('Configure the batch first.')
            if any(row['status'] not in {'pending','preparing'} for row in state['items']):raise FlowFailure('A submitted/completed scene exists; its project destination cannot be rebound.')
            if list((self.folder/'mcp-state/jobs').glob('*.json')) or list((self.folder/'receipts').glob('*.json')):
                raise FlowFailure('Provider job/receipt evidence exists; review it before changing project destination.')
            if any(p.is_file() for p in (self.folder/'downloads').rglob('*')) or any(Path(row['target']).exists() for row in state['items']):
                raise FlowFailure('Downloaded/published images exist; destination repair was refused.')
            self.check_references(state)
            images=Path(state['items'][0]['target']).parent.resolve()
            for row in state['items']:
                if Path(row['target']).resolve()!=images/(pattern.format(number=int(row['scene_id']),line_id='L'+row['scene_id'])+'.png'):
                    raise FlowFailure('Existing output pattern differs; no checkpoint changed.')
            identity={'prompts':[{key:row[key] for key in ('scene_id','prompt')} for row in state['items']],
                'references':[ref['sha256'] for ref in state['references']],'project_url':project_url,'images':str(images),
                'pattern':pattern,'model':'nano-banana-2','ratio':'16:9'}
            fingerprint=hashlib.sha256(json.dumps(identity,sort_keys=True).encode()).hexdigest()
            state.setdefault('project_rebindings',[]).append({'old_project_url':state['project_url'],'old_fingerprint':state['fingerprint'],'new_project_url':project_url,'at':time.time()})
            state.update(project_url=project_url,fingerprint=fingerprint,status='ready',error=None)
            for row in state['items']:row.update(status='pending',error=None)
            self.save(state)
        return self.status()

    def control(self, action):
        if action not in {"pause", "cancel"}:
            raise ValueError("Flow control must be pause or cancel.")
        atomic(self.control_file, {"action": action, "requested": time.time()})
        return {"requested": action, "message": "Current request will finish safely; no further image will be submitted."}

    def request(self, state, row):
        folder = self.folder / "downloads" / row['scene_id'] / state['fingerprint'][:16]
        return ImageRequest(row['scene_id'], row['prompt'], tuple(Path(r['path']) for r in state['references']), state['project_url'], folder)

    def check_references(self, state):
        for ref in state['references']:
            if not Path(ref['path']).is_file() or digest(Path(ref['path'])) != ref['sha256']:
                raise FlowFailure("Saved character reference changed or is missing. Restore it before resuming.")

    def accept(self, state, row, result):
        files = result.get("files", [])
        if result.get("status") != "completed" or len(files) != 1:
            raise FlowFailure("Provider did not return exactly one completed image; batch stopped.")
        source = Path(files[0]).resolve(strict=True)
        if not source.is_relative_to(self.request(state, row).output_dir.resolve()):
            raise FlowFailure("Provider returned a file outside this scene's download folder.")
        info = subprocess.run([self.ffprobe, "-v", "error", "-show_streams", "-of", "json", str(source)], capture_output=True, text=True, check=True, timeout=60)
        streams = json.loads(info.stdout)['streams']
        if len(streams) != 1 or streams[0].get('codec_name') not in {'png', 'mjpeg', 'webp'}:
            raise FlowFailure("Downloaded output is not a supported still image.")
        width, height = streams[0]['width'], streams[0]['height']
        if min(width, height) < 64:
            raise FlowFailure("Downloaded output is implausibly small.")
        source_hash = digest(source)
        if any(other.get('source_sha256') == source_hash and other is not row for other in state['items']):
            raise FlowFailure("Duplicate image bytes returned for different prompts; batch stopped.")
        target = Path(row['target'])
        target.parent.mkdir(parents=True, exist_ok=True)
        temp = target.with_name(target.stem + '.flow-' + uuid.uuid4().hex + '.png')
        try:
            subprocess.run([self.ffmpeg, "-nostdin", "-v", "error", "-xerror", "-n", "-i", str(source), "-frames:v", "1", "-c:v", "png", str(temp)], capture_output=True, check=True, timeout=120)
            output_hash = digest(temp)
            # Write provenance before publication: a crash after link is locally recoverable.
            row.update(status="publishing", source=str(source), source_sha256=source_hash, sha256=output_hash,
                       width=width, height=height, job_id=result.get('job_id'), media_ids=result.get('media_ids', []))
            self.save(state)
            if target.exists():
                if digest(target) != output_hash:
                    raise FlowFailure("An existing output differs; refusing to overwrite it.")
            else:
                os.link(temp, target)  # exclusive atomic publish on the same filesystem
            row.update(status="completed", error=None, completed_at=time.time())
            self.save(state)
        finally:
            temp.unlink(missing_ok=True)

    def run(self, provider: ImageProvider, *, prepare_only=False):
        with exclusive(self.lock):
            state = read(self.manifest)
            if not state:
                raise FlowFailure("Configure numbered prompts and references first.")
            try:
                self.check_references(state)
                atomic(self.control_file, {"action": "run"})
                state.update(status="preparing" if prepare_only else "running", error=None)
                self.save(state)
                for row in state['items']:
                    target = Path(row['target'])
                    if row['status'] in {'completed', 'publishing'} and target.exists():
                        if digest(target) != row.get('sha256'):
                            raise FlowFailure("A completed image changed; refusing automatic regeneration: " + row['scene_id'])
                        row['status'] = 'completed'
                        continue
                    if row['status'] == 'completed':
                        raise FlowFailure("A completed image is missing. Restore it; it will not be regenerated automatically.")
                    command = read(self.control_file, {}).get('action')
                    if command in {'pause', 'cancel'}:
                        state['status'] = 'paused' if command == 'pause' else 'canceled'
                        self.save(state)
                        return self.status()
                    request = self.request(state, row)
                    receipt = self.folder / 'receipts' / (row['scene_id'] + '.json')
                    if prepare_only:
                        if row['status'] in {'in_flight', 'downloaded', 'publishing', 'needs_review'}:
                            raise FlowFailure("An interrupted request must be recovered with Resume; prepare-only will not clear it.")
                        result = provider.prepare(request)
                        state.update(status='prepared', prepared_scene=row['scene_id'], preparation=result)
                        self.save(state)
                        return self.status()
                    if target.exists() and row['status'] not in {'publishing', 'downloaded', 'in_flight', 'needs_review'}:
                        raise FlowFailure("Untracked output exists; no request submitted for " + row['scene_id'])
                    if row['status'] in {'in_flight', 'downloaded', 'publishing', 'needs_review'}:
                        result = read(receipt) or provider.recover(request)
                    else:
                        row['status'] = 'preparing'
                        self.save(state)
                        provider.prepare(request)
                        command = read(self.control_file, {}).get('action')
                        if command in {'pause', 'cancel'}:
                            row['status'] = 'pending'
                            state['status'] = 'paused' if command == 'pause' else 'canceled'
                            self.save(state)
                            return self.status()
                        row['status'] = 'in_flight'
                        self.save(state)  # intent persisted before submitting
                        result = provider.generate(request)
                    atomic(receipt, result)
                    row['status'] = 'downloaded'
                    self.save(state)
                    self.accept(state, row, result)
                state['status'] = 'completed'
                self.save(state)
                return self.status()
            except Exception as exc:
                message = str(exc)
                # Do not log signed URLs, cookies, or provider headers.
                message = re.sub(r'https?://\S+', '[URL omitted]', message)
                state.update(status='blocked', error=message[:2000])
                for row in state['items']:
                    if row['status'] == 'in_flight':
                        row['status'] = 'needs_review'
                        row['error'] = 'Recover existing provider job; never submit this scene again automatically.'
                self.save(state)
                raise FlowFailure(state['error']) from exc
            finally:
                provider.close()
