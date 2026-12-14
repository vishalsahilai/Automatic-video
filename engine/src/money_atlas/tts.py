from __future__ import annotations

import hashlib
import json
import shutil
import time
import wave
from pathlib import Path
from typing import Callable
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from urllib.request import Request, urlopen

from .errors import PermanentError, RetryableError
from .script_io import TTSChunk


Transport = Callable[
    [str, bytes, dict[str, str], float],
    tuple[int, bytes, str],
]


def _post_audio(
    url: str,
    body: bytes,
    headers: dict[str, str],
    timeout: float,
) -> tuple[int, bytes, str]:
    request = Request(
        url,
        data=body,
        headers=headers,
        method="POST",
    )
    try:
        with urlopen(request, timeout=timeout) as response:
            return (
                response.status,
                response.read(),
                response.headers.get("Content-Type", ""),
            )
    except HTTPError as exc:
        return (
            exc.code,
            exc.read(),
            exc.headers.get("Content-Type", "") if exc.headers else "",
        )


def _response_detail(body: bytes) -> str:
    text = body.decode("utf-8", errors="replace").strip()
    if not text:
        return "empty response"
    try:
        value = json.loads(text)
    except json.JSONDecodeError:
        return text[:500]
    if isinstance(value, dict):
        for key in ("err_msg", "message", "error", "detail"):
            if value.get(key):
                return str(value[key])[:500]
    return text[:500]


class DeepgramTTS:
    def __init__(
        self,
        *,
        endpoint: str,
        api_keys: tuple[str, ...],
        model: str,
        speed: float,
        expressivity: int,
        encoding: str,
        container: str,
        sample_rate: int,
        retries: int = 3,
        timeout_seconds: float = 120.0,
        key_rotation_enabled: bool = True,
        transport: Transport = _post_audio,
        sleeper: Callable[[float], None] = time.sleep,
    ):
        keys = tuple(key.strip() for key in api_keys if key.strip())
        if not keys:
            raise PermanentError(
                "Deepgram TTS is not configured",
                "No Deepgram API key is available.",
                "Set DEEPGRAM_API_KEY_1 in .env and retry.",
            )
        if len(keys) != len(set(keys)):
            raise PermanentError(
                "Deepgram TTS keys are duplicated",
                "The configured API-key list contains duplicate values.",
                "Keep each authorized Deepgram API key only once.",
            )
        if retries < 1:
            raise PermanentError(
                "Deepgram retry configuration is invalid",
                f"TTS_RETRIES={retries}",
                "Set TTS_RETRIES to at least 1.",
            )

        self.endpoint = endpoint
        self.api_keys = keys
        self.model = model
        self.speed = speed
        self.expressivity = expressivity
        self.encoding = encoding
        self.container = container
        self.sample_rate = sample_rate
        self.retries = retries
        self.timeout_seconds = timeout_seconds
        self.key_rotation_enabled = key_rotation_enabled
        self.transport = transport
        self.sleeper = sleeper

    def _request_url(self) -> str:
        parts = urlsplit(self.endpoint)
        query = dict(parse_qsl(parts.query, keep_blank_values=True))
        query.update(
            {
                "model": self.model,
                "speed": str(self.speed),
                "expressivity": str(self.expressivity),
                "encoding": self.encoding,
                "container": self.container,
                "sample_rate": str(self.sample_rate),
            }
        )
        return urlunsplit(
            (parts.scheme, parts.netloc, parts.path, urlencode(query), parts.fragment)
        )

    def _cache_fingerprint(self, chunk: TTSChunk) -> str:
        packed = json.dumps(
            {
                "text_sha256": chunk.source_sha256,
                "endpoint": self.endpoint,
                "model": self.model,
                "speed": self.speed,
                "expressivity": self.expressivity,
                "encoding": self.encoding,
                "container": self.container,
                "sample_rate": self.sample_rate,
            },
            sort_keys=True,
            separators=(",", ":"),
        )
        return hashlib.sha256(packed.encode("utf-8")).hexdigest()

    def _validate_wav(self, path: Path) -> None:
        try:
            with path.open("rb") as handle:
                header = handle.read(12)
            if len(header) != 12 or header[:4] != b"RIFF" or header[8:] != b"WAVE":
                raise ValueError("response is not a RIFF/WAVE file")
            with wave.open(str(path), "rb") as audio:
                frames = audio.getnframes()
                channels = audio.getnchannels()
                rate = audio.getframerate()
                sample_width = audio.getsampwidth()
            if frames <= 0:
                raise ValueError("WAV contains no audio frames")
            if channels <= 0:
                raise ValueError("WAV contains no audio channels")
            if rate != self.sample_rate:
                raise ValueError(
                    f"WAV sample rate is {rate}, expected {self.sample_rate}"
                )
            if sample_width != 2:
                raise ValueError(
                    f"WAV sample width is {sample_width * 8}-bit, expected 16-bit"
                )
        except (OSError, EOFError, wave.Error, ValueError) as exc:
            raise PermanentError(
                "Deepgram returned invalid narration audio",
                f"{path.name}: {exc}",
                "Check the TTS encoding, container, and sample-rate settings, then retry.",
            ) from exc

    def _write_audio(self, destination: Path, content: bytes) -> None:
        destination.parent.mkdir(parents=True, exist_ok=True)
        temporary = destination.with_suffix(destination.suffix + ".part")
        try:
            temporary.write_bytes(content)
            self._validate_wav(temporary)
            temporary.replace(destination)
        except OSError as exc:
            raise RetryableError(
                "Deepgram narration could not be saved",
                f"{destination}: {exc}",
                "Check available disk space and file permissions, then retry.",
            ) from exc
        finally:
            try:
                if temporary.exists():
                    temporary.unlink()
            except OSError:
                pass

    def _copy_atomic(self, source: Path, destination: Path) -> None:
        destination.parent.mkdir(parents=True, exist_ok=True)
        temporary = destination.with_suffix(destination.suffix + ".part")
        try:
            shutil.copyfile(source, temporary)
            self._validate_wav(temporary)
            temporary.replace(destination)
        except OSError as exc:
            raise RetryableError(
                "Cached narration chunk could not be prepared",
                f"{source} -> {destination}: {exc}",
                "Check disk space and file permissions, then retry.",
            ) from exc
        finally:
            try:
                if temporary.exists():
                    temporary.unlink()
            except OSError:
                pass

    def _synthesize(self, chunk: TTSChunk) -> bytes:
        body = json.dumps({"text": chunk.text}, ensure_ascii=False).encode("utf-8")
        keys = self.api_keys if self.key_rotation_enabled else self.api_keys[:1]
        last_problem = "unknown Deepgram error"

        for key_index, key in enumerate(keys):
            headers = {
                "Authorization": f"Token {key}",
                "Content-Type": "application/json; charset=utf-8",
                "Accept": "audio/wav",
            }
            for attempt in range(1, self.retries + 1):
                try:
                    status, response, content_type = self.transport(
                        self._request_url(),
                        body,
                        headers,
                        self.timeout_seconds,
                    )
                except (OSError, TimeoutError, URLError) as exc:
                    last_problem = f"network error: {exc}"
                    if attempt < self.retries:
                        self.sleeper(min(8.0, float(2 ** (attempt - 1))))
                        continue
                    break

                if 200 <= status < 300:
                    if not response:
                        raise RetryableError(
                            "Deepgram returned empty narration audio",
                            f"Chunk {chunk.number} returned an empty response.",
                            "Retry the narration generation.",
                        )
                    if "json" in content_type.lower():
                        raise PermanentError(
                            "Deepgram returned an unexpected response",
                            _response_detail(response),
                            "Check the selected TTS model and output settings.",
                        )
                    return response

                detail = _response_detail(response)
                last_problem = f"HTTP {status}: {detail}"

                if status in {400, 404, 405, 413, 415, 422}:
                    raise PermanentError(
                        "Deepgram rejected the TTS request",
                        last_problem,
                        "Check the script text, Flux model, speed, expressivity, and audio settings.",
                    )

                retryable = status == 429 or status >= 500
                key_specific = status in {401, 402, 403, 429}

                if retryable and attempt < self.retries:
                    self.sleeper(min(8.0, float(2 ** (attempt - 1))))
                    continue
                if key_specific:
                    break
                if status >= 500:
                    break
                raise PermanentError(
                    "Deepgram rejected the TTS request",
                    last_problem,
                    "Check the Deepgram project, API permissions, model, and account status.",
                )

            if key_index + 1 < len(keys):
                continue

        raise RetryableError(
            "Deepgram narration generation failed",
            f"Chunk {chunk.number}: {last_problem}",
            "Check your connection and authorized Deepgram accounts, then retry. Cached chunks will be reused.",
        )

    def synthesize_chunks(
        self,
        chunks: list[TTSChunk],
        *,
        output_dir: Path,
        cache_dir: Path,
        force: bool = False,
    ) -> list[Path]:
        if not chunks:
            raise PermanentError(
                "No narration chunks were provided",
                "The generated TTS chunk list is empty.",
                "Add narration text to the script and retry.",
            )

        output_dir.mkdir(parents=True, exist_ok=True)
        cache_dir.mkdir(parents=True, exist_ok=True)
        outputs: list[Path] = []

        for chunk in chunks:
            fingerprint = self._cache_fingerprint(chunk)
            cache_path = cache_dir / f"{chunk.chunk_id}_{fingerprint[:24]}.wav"
            output_path = output_dir / f"{chunk.chunk_id}.wav"

            if cache_path.is_file() and not force:
                self._validate_wav(cache_path)
            else:
                audio = self._synthesize(chunk)
                self._write_audio(cache_path, audio)

            self._copy_atomic(cache_path, output_path)
            outputs.append(output_path)

        return outputs
