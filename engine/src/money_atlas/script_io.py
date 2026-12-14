from __future__ import annotations

import hashlib
import re
import unicodedata
from dataclasses import dataclass
from pathlib import Path

from .errors import PermanentError
from .models import ScriptLine

_LINE = re.compile(r'^\s*LINE\s+(\d+)\s*:\s*(["“])(.*)(["”])\s*$', re.IGNORECASE)
_SENTENCE_BREAK = re.compile(r'(?<=[.!?])\s+(?=[A-Z0-9"“\'(\[])')
_SPACE = re.compile(r"[ \t\f\v]+")


@dataclass(frozen=True)
class TTSChunk:
    number: int
    text: str
    source_sha256: str

    @property
    def chunk_id(self) -> str:
        return f"chunk_{self.number:04d}"

    @property
    def cache_name(self) -> str:
        return f"{self.chunk_id}_{self.source_sha256[:16]}.wav"


def _read_utf8(path: Path, label: str) -> str:
    if not path.is_file():
        raise PermanentError(
            f"{label} is missing",
            str(path),
            f"Place one supported {label.lower()} in the project input folder.",
        )
    try:
        return path.read_text(encoding="utf-8-sig")
    except UnicodeDecodeError as exc:
        raise PermanentError(
            f"{label} is not valid UTF-8 text",
            f"{path}: {exc}",
            "Save the file as UTF-8 text and retry.",
        ) from exc
    except OSError as exc:
        raise PermanentError(
            f"{label} could not be read",
            f"{path}: {exc}",
            "Check that the file is available locally and is not locked.",
        ) from exc


def normalize_narration_text(text: str) -> str:
    value = unicodedata.normalize("NFC", text)
    value = value.replace("\x00", "")
    value = value.replace("\r\n", "\n").replace("\r", "\n")

    paragraphs: list[str] = []
    current: list[str] = []
    for raw_line in value.split("\n"):
        line = _SPACE.sub(" ", raw_line).strip()
        if line:
            current.append(line)
        elif current:
            paragraphs.append(" ".join(current))
            current = []
    if current:
        paragraphs.append(" ".join(current))

    return "\n\n".join(paragraphs).strip()


def narration_sha256(text: str) -> str:
    normalized = normalize_narration_text(text)
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def read_narration_script(path: Path) -> str:
    text = normalize_narration_text(
        _read_utf8(path, "Narration script")
    )
    if not text:
        raise PermanentError(
            "Narration script is empty",
            str(path),
            "Add the complete narration text to the script file.",
        )
    return text


def _split_oversized_unit(text: str, max_chars: int) -> list[str]:
    remaining = text.strip()
    pieces: list[str] = []

    while len(remaining) > max_chars:
        minimum = max(1, max_chars // 2)
        window = remaining[: max_chars + 1]
        cut = -1

        for separator in ("; ", ": ", ", ", " "):
            candidate = window.rfind(separator)
            if candidate >= minimum:
                cut = candidate + (1 if separator != " " else 0)
                break

        if cut <= 0:
            raise PermanentError(
                "Narration script contains an oversized word",
                (
                    f"A word exceeds the configured {max_chars}-character "
                    "TTS chunk limit."
                ),
                "Correct the unbroken text or increase TTS_CHUNK_MAX_CHARS.",
            )

        piece = remaining[:cut].strip()
        if not piece:
            raise PermanentError(
                "Narration script could not be chunked safely",
                f"No usable split was found within {max_chars} characters.",
                "Add spaces or punctuation to the affected script text.",
            )
        pieces.append(piece)
        remaining = remaining[cut:].strip()

    if remaining:
        pieces.append(remaining)
    return pieces


def _script_units(text: str, max_chars: int) -> list[str]:
    units: list[str] = []
    for paragraph in text.split("\n\n"):
        paragraph = paragraph.strip()
        if not paragraph:
            continue
        if len(paragraph) <= max_chars:
            units.append(paragraph)
            continue

        sentences = [
            sentence.strip()
            for sentence in _SENTENCE_BREAK.split(paragraph)
            if sentence.strip()
        ]
        for sentence in sentences:
            if len(sentence) <= max_chars:
                units.append(sentence)
            else:
                units.extend(
                    _split_oversized_unit(sentence, max_chars)
                )
    return units


def split_narration_script(
    text: str,
    max_chars: int,
) -> list[TTSChunk]:
    if max_chars < 100:
        raise PermanentError(
            "TTS chunk size is too small",
            f"TTS_CHUNK_MAX_CHARS={max_chars}",
            "Use a value of at least 100 characters.",
        )

    normalized = normalize_narration_text(text)
    if not normalized:
        raise PermanentError(
            "Narration script is empty",
            "No speakable text remained after normalization.",
            "Add the complete narration text to the script file.",
        )

    packed: list[str] = []
    current = ""
    for unit in _script_units(normalized, max_chars):
        candidate = unit if not current else f"{current} {unit}"
        if len(candidate) <= max_chars:
            current = candidate
            continue
        if current:
            packed.append(current)
        current = unit
    if current:
        packed.append(current)

    chunks = [
        TTSChunk(
            number=index,
            text=chunk,
            source_sha256=hashlib.sha256(
                chunk.encode("utf-8")
            ).hexdigest(),
        )
        for index, chunk in enumerate(packed, 1)
    ]

    if not chunks or any(len(chunk.text) > max_chars for chunk in chunks):
        raise PermanentError(
            "Narration script chunk validation failed",
            "One or more generated chunks exceed the configured limit.",
            "Reduce TTS_CHUNK_MAX_CHARS and retry.",
        )
    return chunks


def load_narration_chunks(
    path: Path,
    max_chars: int,
) -> tuple[str, list[TTSChunk]]:
    text = read_narration_script(path)
    return text, split_narration_script(text, max_chars)


def parse_lines_text(
    text: str,
    source_name: str = "lines.txt",
) -> list[ScriptLine]:
    parsed: list[ScriptLine] = []
    seen: dict[int, int] = {}
    errors: list[str] = []
    for source_number, raw in enumerate(text.splitlines(), 1):
        if not raw.strip():
            continue
        match = _LINE.match(raw)
        if not match:
            errors.append(f"physical line {source_number}: malformed syntax or unterminated quote: {raw!r}")
            continue
        number, opener, content, closer = int(match.group(1)), match.group(2), match.group(3), match.group(4)
        if (opener == '"' and closer != '"') or (opener == '“' and closer != '”'):
            errors.append(f"physical line {source_number}: quote styles do not match")
            continue
        if not content.strip():
            errors.append(f"physical line {source_number}: LINE {number:03d} has empty approved text")
            continue
        if number in seen:
            errors.append(f"physical line {source_number}: duplicate LINE {number:03d}; first declared on physical line {seen[number]}")
            continue
        seen[number] = source_number
        parsed.append(ScriptLine(number, content.strip(), source_number))
    if not parsed and not errors:
        errors.append(f"{source_name} contains no LINE entries")
    if parsed:
        numbers = sorted(line.number for line in parsed)
        expected = list(range(1, max(numbers) + 1))
        missing = sorted(set(expected) - set(numbers))
        if numbers[0] != 1:
            missing = sorted(set(range(1, numbers[0])) | set(missing))
        if missing:
            errors.append("missing line numbers: " + ", ".join(f"LINE {n:03d}" for n in missing))
    if errors:
        raise PermanentError(
            f"{source_name} validation failed",
            "\n".join(errors),
            (
                "Use one sequential entry per line, such as "
                "LINE 01: \"Approved narration\"."
            ),
        )
    return sorted(parsed, key=lambda item: item.number)


def parse_lines_file(path: Path) -> list[ScriptLine]:
    return parse_lines_text(
        _read_utf8(path, "Lines file"),
        path.name,
    )


def map_images(lines: list[ScriptLine], image_dir: Path, pattern: str) -> tuple[dict[int, Path], list[str]]:
    extensions = (".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tif", ".tiff")
    mapping: dict[int, Path] = {}
    missing: list[str] = []
    for line in lines:
        try:
            stem = pattern.format(number=line.number, line_id=line.line_id)
        except (KeyError, ValueError) as exc:
            raise PermanentError("Invalid IMAGE_PATTERN", str(exc), "Use a Python format such as L{number:03d}.") from exc
        matches = [image_dir / f"{stem}{suffix}" for suffix in extensions if (image_dir / f"{stem}{suffix}").is_file()]
        if len(matches) == 1:
            mapping[line.number] = matches[0]
        elif not matches:
            missing.append(stem + ".{png|jpg|jpeg|webp|bmp|tif|tiff}")
        else:
            raise PermanentError(f"Multiple images map to {line.line_id}", ", ".join(str(p) for p in matches),
                                 "Keep exactly one supported image for each line stem.")
    return mapping, missing


def require_images(lines: list[ScriptLine], image_dir: Path, pattern: str) -> dict[int, Path]:
    mapping, missing = map_images(lines, image_dir, pattern)
    if missing:
        raise PermanentError(
            f"{len(missing)} required image(s) are missing",
            "\n".join(missing),
            (
                f"Add every listed image to {image_dir}; "
                "files are never silently substituted."
            ),
        )
    return mapping
