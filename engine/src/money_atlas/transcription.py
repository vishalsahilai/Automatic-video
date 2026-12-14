from __future__ import annotations

from pathlib import Path

from .errors import PermanentError
from .models import WordTiming
from .util import fingerprint, read_json, sha256_file, write_json


def transcription_fingerprint(audio: Path, model: str, device: str, compute_type: str, vad: bool, language: str) -> str:
    return fingerprint(sha256_file(audio), model, device, compute_type, vad, language, "word_timestamps-v1")


def transcribe_local(audio: Path, cache: Path, *, model: str = "small.en", device: str = "cpu",
                     compute_type: str = "int8", vad: bool = True, language: str = "en", force: bool = False) -> list[WordTiming]:
    key = transcription_fingerprint(audio, model, device, compute_type, vad, language)
    if cache.exists() and not force:
        data = read_json(cache)
        if data.get("fingerprint") == key:
            return [WordTiming(**word) for word in data["words"]]
    try:
        from faster_whisper import WhisperModel
    except ImportError as exc:
        raise PermanentError("faster-whisper is not installed", str(exc),
                             "Activate the Money Atlas virtual environment and run: pip install -e .") from exc
    try:
        whisper = WhisperModel(model, device=device, compute_type=compute_type)
        segments, info = whisper.transcribe(str(audio), language=language or None, beam_size=5,
                                            vad_filter=vad, word_timestamps=True, condition_on_previous_text=True)
        words: list[WordTiming] = []
        segment_dump = []
        for segment in segments:
            current = []
            for word in segment.words or []:
                if word.start is None or word.end is None:
                    continue
                timing = WordTiming(word.word.strip(), float(word.start), float(word.end), float(word.probability or 0))
                words.append(timing)
                current.append(timing.__dict__)
            segment_dump.append({"start": segment.start, "end": segment.end, "text": segment.text, "words": current})
    except Exception as exc:
        raise PermanentError("Local transcription failed", str(exc),
                             "Check the model name, free disk/RAM, canonical audio, and CTranslate2 CPU compatibility.") from exc
    if not words:
        raise PermanentError("Transcription produced no timed words", "Whisper did not detect intelligible speech.",
                             "Check that the narration is audible and try a larger model or disable VAD.")
    write_json(cache, {"schema_version": 1, "fingerprint": key, "model": model,
                       "language": getattr(info, "language", language), "words": [w.__dict__ for w in words],
                       "segments": segment_dump})
    return words


def load_words(cache: Path) -> list[WordTiming]:
    if not cache.exists():
        raise PermanentError("Whisper cache is missing", str(cache), "Run money-atlas transcribe PROJECT_ID first.")
    return [WordTiming(**word) for word in read_json(cache)["words"]]

