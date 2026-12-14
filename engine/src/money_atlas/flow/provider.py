from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Protocol


class FlowFailure(RuntimeError):
    """A stopped request; never triggers an automatic fresh submission."""


@dataclass(frozen=True)
class ImageRequest:
    scene_id: str
    prompt: str
    references: tuple[Path, ...]
    project_url: str
    output_dir: Path


class ImageProvider(Protocol):
    def prepare(self, request: ImageRequest) -> dict: ...
    def generate(self, request: ImageRequest) -> dict: ...
    def recover(self, request: ImageRequest) -> dict: ...
    def close(self) -> None: ...
