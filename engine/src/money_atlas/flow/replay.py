"""Explicit offline provider for integration checks. Never launches Chrome or Node."""
import shutil
from pathlib import Path
from .provider import FlowFailure


class ReplayImageProvider:
    def __init__(self, folder):
        self.folder = Path(folder)

    def prepare(self, request):
        if not (self.folder / (request.scene_id + '.png')).is_file():
            raise FlowFailure('Offline fixture missing: ' + request.scene_id)
        return dict(status='ready_for_confirmation', references_attached=len(request.references), offline=True)

    def generate(self, request):
        self.prepare(request)
        request.output_dir.mkdir(parents=True, exist_ok=True)
        file = request.output_dir / (request.scene_id + '.png')
        if file.exists():
            raise FlowFailure('Offline fixture was already submitted; use recovery.')
        shutil.copy2(self.folder / file.name, file)
        return dict(status='completed', files=[str(file)], job_id='offline-' + request.scene_id,
                    media_ids=[], references_attached=len(request.references), offline=True)

    def recover(self, request):
        file = request.output_dir / (request.scene_id + '.png')
        if not file.is_file():
            raise FlowFailure('Offline submission needs manual recovery; nothing was regenerated.')
        return dict(status='completed', files=[str(file)], job_id='offline-' + request.scene_id, offline=True)

    def close(self):
        pass
