from __future__ import annotations

import json
from dataclasses import dataclass
from fractions import Fraction
from pathlib import Path
from typing import Any

from .errors import PermanentError
from .util import fingerprint, read_json, run_process, sha256_file, write_json


@dataclass(frozen=True)
class MediaInfo:
    duration: float
    streams: list[dict[str, Any]]
    format: dict[str, Any]

    @property
    def video(self) -> list[dict[str, Any]]: return [s for s in self.streams if s.get("codec_type") == "video"]
    @property
    def audio(self) -> list[dict[str, Any]]: return [s for s in self.streams if s.get("codec_type") == "audio"]


class FFmpeg:
    def __init__(self, ffmpeg: str = "ffmpeg", ffprobe: str = "ffprobe"):
        self.ffmpeg, self.ffprobe = ffmpeg, ffprobe

    def probe(self, path: Path) -> MediaInfo:
        result = run_process([self.ffprobe, "-v", "error", "-show_streams", "-show_format", "-of", "json", path], what=f"ffprobe inspection of {path.name}")
        data = json.loads(result.stdout)
        duration = float(data.get("format", {}).get("duration") or max(
            (float(s.get("duration") or 0) for s in data.get("streams", [])), default=0))
        return MediaInfo(duration, data.get("streams", []), data.get("format", {}))

    def prepare_canonical_audio(self, source: Path, output: Path, *, force: bool = False) -> Path:
        if not source.exists():
            raise PermanentError("Narration audio is missing", str(source), "Place one audio file in the project input folder.")
        source_info = self.probe(source)
        if len(source_info.audio) != 1:
            raise PermanentError("Narration must have exactly one audio stream", f"Found {len(source_info.audio)}.", "Provide a normal narration audio file.")
        manifest = output.with_suffix(".manifest.json")
        key = fingerprint(sha256_file(source), "pcm_s24le", source_info.audio[0].get("sample_rate"), source_info.audio[0].get("channels"))
        if output.exists() and manifest.exists() and not force and read_json(manifest).get("fingerprint") == key:
            return output
        output.parent.mkdir(parents=True, exist_ok=True)
        args = [self.ffmpeg, "-y", "-i", source, "-map", "0:a:0", "-vn", "-c:a", "pcm_s24le"]
        sample_rate = source_info.audio[0].get("sample_rate")
        if sample_rate: args += ["-ar", str(sample_rate)]
        args.append(output)
        run_process(args, what="canonical audio preparation")
        canonical = self.probe(output)
        if canonical.duration <= 0:
            raise PermanentError("Canonical audio is empty", str(output), "Check the source audio and FFmpeg diagnostics.")
        write_json(manifest, {"fingerprint": key, "source": str(source), "duration": canonical.duration})
        return output

    @staticmethod
    def _write_concat_file(path: Path, files: list[Path]) -> None:
        lines: list[str] = []
        for file in files:
            escaped = (
                file.resolve()
                .as_posix()
                .replace("'", "'\\''")
            )
            lines.append(f"file '{escaped}'")
        path.write_text(
            "\n".join(lines) + "\n",
            encoding="utf-8",
        )

    def join_tts_chunks(
        self,
        chunks: list[Path],
        output: Path,
        *,
        force: bool = False,
    ) -> Path:
        if not chunks:
            raise PermanentError(
                "No generated TTS chunks were provided",
                "The TTS chunk list is empty.",
                "Generate at least one Deepgram TTS chunk before joining audio.",
            )

        resolved_output = output.resolve()
        missing = [str(path) for path in chunks if not path.is_file()]
        if missing:
            raise PermanentError(
                "Generated TTS chunks are missing",
                "\n".join(missing),
                "Regenerate the missing TTS chunks and retry.",
            )
        if any(path.resolve() == resolved_output for path in chunks):
            raise PermanentError(
                "TTS output cannot also be an input chunk",
                str(output),
                "Use a separate narration output path.",
            )

        chunk_details: list[dict[str, Any]] = []
        expected_duration = 0.0
        sample_rate: int | None = None
        channels: int | None = None

        for index, chunk in enumerate(chunks, 1):
            info = self.probe(chunk)
            if len(info.audio) != 1 or info.video:
                raise PermanentError(
                    f"TTS chunk {index} is not audio-only",
                    (
                        f"{chunk}: {len(info.audio)} audio stream(s), "
                        f"{len(info.video)} video stream(s)"
                    ),
                    "Regenerate the chunk as one linear16 WAV audio stream.",
                )
            if info.duration <= 0:
                raise PermanentError(
                    f"TTS chunk {index} is empty",
                    str(chunk),
                    "Regenerate the affected Deepgram TTS chunk.",
                )

            stream = info.audio[0]
            current_rate = int(stream.get("sample_rate") or 0)
            current_channels = int(stream.get("channels") or 0)
            if current_rate <= 0 or current_channels <= 0:
                raise PermanentError(
                    f"TTS chunk {index} has invalid audio metadata",
                    str(chunk),
                    "Regenerate the chunk as a normal WAV audio file.",
                )

            if sample_rate is None:
                sample_rate = current_rate
                channels = current_channels
            elif (
                current_rate != sample_rate
                or current_channels != channels
            ):
                raise PermanentError(
                    "TTS chunks use different audio formats",
                    (
                        f"{chunk.name}: {current_rate} Hz, "
                        f"{current_channels} channel(s); expected "
                        f"{sample_rate} Hz, {channels} channel(s)."
                    ),
                    "Generate every TTS chunk with the same output settings.",
                )

            digest = sha256_file(chunk)
            expected_duration += info.duration
            chunk_details.append(
                {
                    "number": index,
                    "file": str(chunk),
                    "sha256": digest,
                    "duration": info.duration,
                }
            )

        assert sample_rate is not None
        assert channels is not None

        manifest = output.with_suffix(".manifest.json")
        key = fingerprint(
            "tts-concat-pcm-s16le-v1",
            [item["sha256"] for item in chunk_details],
            sample_rate,
            channels,
        )
        if (
            output.is_file()
            and manifest.is_file()
            and not force
            and read_json(manifest).get("fingerprint") == key
        ):
            return output

        output.parent.mkdir(parents=True, exist_ok=True)
        listing = output.with_suffix(".concat.txt")
        self._write_concat_file(listing, chunks)
        run_process(
            [
                self.ffmpeg,
                "-y",
                "-f",
                "concat",
                "-safe",
                "0",
                "-i",
                listing,
                "-map",
                "0:a:0",
                "-vn",
                "-c:a",
                "pcm_s16le",
                "-ar",
                str(sample_rate),
                "-ac",
                str(channels),
                output,
            ],
            what="joining generated TTS chunks",
        )

        joined = self.probe(output)
        if len(joined.audio) != 1 or joined.video or joined.duration <= 0:
            raise PermanentError(
                "Joined TTS narration is invalid",
                str(output),
                "Review the TTS chunks and FFmpeg diagnostics, then retry.",
            )

        duration_tolerance = max(0.10, len(chunks) * 0.02)
        if abs(joined.duration - expected_duration) > duration_tolerance:
            raise PermanentError(
                "Joined TTS narration duration is incorrect",
                (
                    f"Expected approximately {expected_duration:.3f}s, "
                    f"received {joined.duration:.3f}s."
                ),
                "Regenerate the TTS chunks and retry the audio join.",
            )

        write_json(
            manifest,
            {
                "fingerprint": key,
                "codec": "pcm_s16le",
                "sample_rate": sample_rate,
                "channels": channels,
                "duration": joined.duration,
                "chunks": chunk_details,
            },
        )
        return output

    @staticmethod
    def fps_value(stream: dict[str, Any]) -> float:
        raw = stream.get("avg_frame_rate") or stream.get("r_frame_rate") or "0/1"
        return float(Fraction(raw)) if raw != "0/0" else 0.0
