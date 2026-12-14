from __future__ import annotations

import re
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

from .errors import PermanentError


@dataclass(frozen=True)
class ScriptLine:
    number: int
    text: str
    source_line: int

    @property
    def line_id(self) -> str:
        return f"L{self.number:03d}"


@dataclass(frozen=True)
class WordTiming:
    word: str
    start: float
    end: float
    probability: float = 1.0


@dataclass
class AlignedLine:
    line: ScriptLine
    start: float
    end: float
    coverage: float
    matched_words: list[str]
    missing_words: list[str]
    substitutions: list[tuple[str, str]]


@dataclass
class TimelineEntry:
    line_id: str
    image: str
    text: str
    start: float
    end: float
    start_frame: int
    end_frame: int
    coverage: float

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class Timeline:
    schema_version: int
    project_id: str
    fps: int
    audio_duration: float
    total_frames: int
    entries: list[TimelineEntry]

    def to_dict(self) -> dict[str, Any]:
        return {
            "schema_version": self.schema_version,
            "project_id": self.project_id,
            "fps": self.fps,
            "audio_duration": self.audio_duration,
            "total_frames": self.total_frames,
            "entries": [e.to_dict() for e in self.entries],
        }

    @classmethod
    def from_dict(cls, value: dict[str, Any]) -> "Timeline":
        return cls(
            schema_version=value["schema_version"], project_id=value["project_id"],
            fps=value["fps"], audio_duration=value["audio_duration"],
            total_frames=value["total_frames"],
            entries=[TimelineEntry(**entry) for entry in value["entries"]],
        )


@dataclass(frozen=True)
class ProjectPaths:
    project_id: str
    root: Path

    @property
    def input(self) -> Path:
        return self.root / "input"

    @property
    def project_number(self) -> str | None:
        match = re.search(r"(\d+)$", self.project_id.strip())
        if match is None:
            return None
        return str(int(match.group(1)))

    def _numbered_names(
        self,
        stem: str,
        suffix: str = "",
    ) -> tuple[str, ...]:
        match = re.search(r"(\d+)$", self.project_id.strip())
        if match is None:
            return ()

        raw_number = match.group(1)
        normalized_number = str(int(raw_number))
        numbers = tuple(
            dict.fromkeys(
                (raw_number, normalized_number)
            )
        )
        uses_underscore = self.project_id[:match.start()].endswith("_")

        names: list[str] = []
        for number in numbers:
            variants = (
                f"{stem}_{number}{suffix}",
                f"{stem}{number}{suffix}",
            )
            if not uses_underscore:
                variants = variants[::-1]
            names.extend(variants)

        return tuple(dict.fromkeys(names))

    def _input_candidates(
        self,
        stem: str,
        suffix: str = "",
    ) -> tuple[Path, ...]:
        names = (
            *self._numbered_names(stem, suffix),
            f"{stem}{suffix}",
        )
        return tuple(
            self.input / name
            for name in dict.fromkeys(names)
        )

    def _resolve_input(
        self,
        *,
        label: str,
        candidates: tuple[Path, ...],
        directory: bool,
    ) -> Path:
        existing = [path for path in candidates if path.exists()]

        if len(existing) > 1:
            names = ", ".join(path.name for path in existing)
            raise PermanentError(
                f"Multiple {label} inputs were found",
                names,
                (
                    f"Keep exactly one supported {label} "
                    "inside the project input folder."
                ),
            )

        if existing:
            selected = existing[0]
            correct_type = (
                selected.is_dir()
                if directory
                else selected.is_file()
            )
            if not correct_type:
                expected = "folder" if directory else "file"
                raise PermanentError(
                    f"The selected {label} is not a {expected}",
                    str(selected),
                    f"Replace it with a valid {expected}.",
                )
            return selected

        # Return the legacy path for a useful validation error without
        # creating it. Downloaded numbered inputs are resolved on the next
        # property access.
        return candidates[-1]

    @property
    def image_candidates(self) -> tuple[Path, ...]:
        return self._input_candidates("images")

    @property
    def images(self) -> Path:
        return self._resolve_input(
            label="images folder",
            candidates=self.image_candidates,
            directory=True,
        )

    @property
    def lines_candidates(self) -> tuple[Path, ...]:
        return self._input_candidates("lines", ".txt")

    @property
    def lines_file(self) -> Path:
        return self._resolve_input(
            label="lines file",
            candidates=self.lines_candidates,
            directory=False,
        )

    @property
    def script_candidates(self) -> tuple[Path, ...]:
        return self._input_candidates("script", ".txt")

    @property
    def script_file(self) -> Path:
        return self._resolve_input(
            label="script file",
            candidates=self.script_candidates,
            directory=False,
        )

    @property
    def tts(self) -> Path:
        return self.root / "tts"

    @property
    def tts_cache(self) -> Path:
        return self.tts / "cache"

    @property
    def tts_chunks(self) -> Path:
        return self.tts / "chunks"

    @property
    def tts_audio(self) -> Path:
        return self.tts / "narration.wav"

    @property
    def tts_manifest(self) -> Path:
        return self.tts / "manifest.json"

    @property
    def transcription(self) -> Path:
        return self.root / "transcription"

    @property
    def alignment(self) -> Path:
        return self.root / "alignment"

    @property
    def timing(self) -> Path:
        return self.root / "timing"

    @property
    def render(self) -> Path:
        return self.root / "render"

    @property
    def chunks(self) -> Path:
        return self.render / "chunks"

    @property
    def logs(self) -> Path:
        return self.root / "logs"

    @property
    def state_file(self) -> Path:
        return self.root / "state.json"

    def ensure(self) -> None:
        for path in (
            self.input,
            self.tts,
            self.tts_cache,
            self.tts_chunks,
            self.transcription,
            self.alignment,
            self.timing,
            self.render,
            self.chunks,
            self.logs,
        ):
            path.mkdir(parents=True, exist_ok=True)
