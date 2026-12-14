from __future__ import annotations

import re
from pathlib import Path

from .config import Settings
from .errors import PermanentError
from .media import FFmpeg
from .models import ProjectPaths, Timeline
from .timing import validate_timeline
from .util import run_process


def validate_output(path: Path, timeline: Timeline, settings: Settings) -> dict[str, object]:
    media = FFmpeg(settings.ffmpeg, settings.ffprobe)
    info = media.probe(path)
    errors = []
    if len(info.video) != 1: errors.append(f"expected one video stream, found {len(info.video)}")
    if len(info.audio) != 1: errors.append(f"expected one audio stream, found {len(info.audio)}")
    if info.video:
        stream = info.video[0]
        if stream.get("codec_name") != "h264": errors.append(f"video codec is {stream.get('codec_name')}, not H.264")
        if (stream.get("width"), stream.get("height")) != (settings.width, settings.height): errors.append("video dimensions are incorrect")
        if abs(media.fps_value(stream) - settings.fps) > 0.01: errors.append("video FPS is incorrect")
        frames = int(stream.get("nb_frames") or round(info.duration * settings.fps))
        if frames != timeline.total_frames: errors.append(f"frame count {frames} != timeline {timeline.total_frames}")
    if info.audio and info.audio[0].get("codec_name") != "aac": errors.append("audio codec is not AAC")
    if abs(info.duration - timeline.total_frames / timeline.fps) > settings.duration_tolerance_seconds:
        errors.append(f"container duration differs by {abs(info.duration - timeline.total_frames / timeline.fps):.3f}s")
    if errors:
        raise PermanentError("Final MP4 validation failed", "\n".join(errors), "Inspect render logs and rerun render with --force-render.")
    run_process([settings.ffmpeg, "-v", "error", "-i", path, "-f", "null", "-"], what="final MP4 decode smoke test")
    return {"duration": info.duration, "frames": timeline.total_frames, "fps": settings.fps,
            "video_codec": info.video[0].get("codec_name"), "audio_codec": info.audio[0].get("codec_name")}


def _ssim(ffmpeg: str, rendered: Path, source: Path, at: float, width: int, height: int, mode: str) -> float:
    if mode == "cover": source_filter = f"scale={width}:{height}:force_original_aspect_ratio=increase,crop={width}:{height}"
    elif mode == "contain": source_filter = f"scale={width}:{height}:force_original_aspect_ratio=decrease,pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:black"
    else: source_filter = f"scale={width}:{height}:force_original_aspect_ratio=decrease,pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:black"
    graph = f"[0:v]scale=256:144[actual];[1:v]{source_filter},scale=256:144[expected];[actual][expected]ssim"
    result = run_process([ffmpeg, "-ss", f"{at:.6f}", "-i", rendered, "-i", source, "-lavfi", graph, "-frames:v", "1", "-f", "null", "-"], what="representative frame comparison")
    match = re.findall(r"All:([0-9.]+)", result.stderr)
    return float(match[-1]) if match else 0.0


def verify_sync(paths: ProjectPaths, final: Path, timeline: Timeline, settings: Settings) -> dict[str, object]:
    validate_timeline(timeline)
    validate_output(final, timeline, settings)
    comparable = [i for i, entry in enumerate(timeline.entries) if entry.image != "__black__"]
    count = min(len(comparable), settings.verify_sync_samples)
    indices = sorted({comparable[round(i * (len(comparable) - 1) / max(1, count - 1))] for i in range(count)})
    scores = []
    failures = []
    for index in indices:
        entry = timeline.entries[index]
        midpoint = (entry.start_frame + entry.end_frame - 1) / 2 / timeline.fps
        score = _ssim(settings.ffmpeg, final, paths.input / entry.image, midpoint, settings.width, settings.height, settings.image_mode)
        scores.append((entry.line_id, score))
        if score < settings.verify_ssim_threshold: failures.append(f"{entry.line_id} similarity {score:.3f}")
    if failures:
        raise PermanentError("Synchronization frame verification failed", "\n".join(failures),
                             "Check image mapping and render cache; rerun render with --force-render.")
    return {"samples": len(scores), "minimum_similarity": min((v for _, v in scores), default=1.0), "scores": scores}
