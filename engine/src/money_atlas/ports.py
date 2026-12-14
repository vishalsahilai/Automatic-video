from __future__ import annotations

from pathlib import Path
from typing import Callable, Protocol

from .models import Timeline, WordTiming


class Transcriber(Protocol):
    transcribe: Callable[[Path], list[WordTiming]]


class RemoteStorage(Protocol):
    download_project: Callable[[str, Path], list[Path]]
    upload_outputs: Callable[[str, list[Path]], list[str]]


class VideoRenderer(Protocol):
    render: Callable[[Timeline, Path], Path]
