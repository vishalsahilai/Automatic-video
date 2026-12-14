from __future__ import annotations

import json
from pathlib import Path

from .errors import PermanentError
from .models import AlignedLine, Timeline, TimelineEntry


def build_timeline(project_id: str, aligned: list[AlignedLine], images: dict[int, Path], audio_duration: float, fps: int, project_input: Path,
                   lead_in: str = "first", tail: str = "last") -> Timeline:
    if audio_duration <= 0 or fps <= 0 or not aligned:
        raise PermanentError("Cannot create timeline", "Audio duration, FPS, and aligned lines must be positive/non-empty.", "Validate audio and alignment first.")
    total_frames = round(audio_duration * fps)
    has_lead = lead_in == "black" and aligned[0].start > 0
    has_tail = tail == "black" and aligned[-1].end < audio_duration
    boundaries = [0.0, min(audio_duration, aligned[0].start)] if has_lead else [0.0]
    for left, right in zip(aligned, aligned[1:]):
        if right.start < left.start:
            raise PermanentError("Alignment timestamps are not monotonic", f"{right.line.line_id} starts before {left.line.line_id}.", "Use a better transcription model or repair narration/script mismatch.")
        pause_boundary = (left.end + right.start) / 2 if right.start >= left.end else right.start
        boundaries.append(max(boundaries[-1], min(audio_duration, pause_boundary)))
    boundaries.append(max(boundaries[-1], min(audio_duration, aligned[-1].end)) if has_tail else audio_duration)
    if has_tail: boundaries.append(audio_duration)
    frame_boundaries = [0]
    for value in boundaries[1:-1]:
        frame_boundaries.append(max(frame_boundaries[-1] + 1, min(total_frames - 1, round(value * fps))))
    frame_boundaries.append(total_frames)
    if len(aligned) > total_frames:
        raise PermanentError("Too many lines for available video frames", f"{len(aligned)} lines but only {total_frames} frames.", "Increase FPS or correct the audio/script.")
    entries = []
    offset = 0
    if has_lead:
        entries.append(TimelineEntry("__LEAD_IN__", "__black__", "", 0, frame_boundaries[1] / fps, 0, frame_boundaries[1], 1.0)); offset = 1
    for index, item in enumerate(aligned):
        start_frame, end_frame = frame_boundaries[index + offset], frame_boundaries[index + offset + 1]
        image = images[item.line.number]
        try: relative = image.relative_to(project_input).as_posix()
        except ValueError: relative = image.as_posix()
        entries.append(TimelineEntry(item.line.line_id, relative, item.line.text,
                                     start_frame / fps, end_frame / fps, start_frame, end_frame, item.coverage))
    if has_tail:
        start_frame, end_frame = frame_boundaries[-2], frame_boundaries[-1]
        entries.append(TimelineEntry("__TAIL__", "__black__", "", start_frame / fps, end_frame / fps, start_frame, end_frame, 1.0))
    timeline = Timeline(1, project_id, fps, audio_duration, total_frames, entries)
    validate_timeline(timeline)
    return timeline


def validate_timeline(timeline: Timeline) -> None:
    errors = []
    if timeline.entries[0].start_frame != 0: errors.append("timeline does not start at frame 0")
    if timeline.entries[-1].end_frame != timeline.total_frames: errors.append("timeline does not end at total_frames")
    for index, entry in enumerate(timeline.entries):
        if entry.end_frame <= entry.start_frame: errors.append(f"{entry.line_id} has no frames")
        if index and timeline.entries[index - 1].end_frame != entry.start_frame:
            errors.append(f"boundary mismatch before {entry.line_id}")
    if errors:
        raise PermanentError("Timeline validation failed", "\n".join(errors), "Regenerate alignment and timeline.")


def save_timeline(path: Path, timeline: Timeline) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(timeline.to_dict(), indent=2, ensure_ascii=False), encoding="utf-8")


def load_timeline(path: Path) -> Timeline:
    if not path.exists():
        raise PermanentError("timeline.json is missing", str(path), "Run money-atlas timeline PROJECT_ID first.")
    timeline = Timeline.from_dict(json.loads(path.read_text(encoding="utf-8")))
    validate_timeline(timeline)
    return timeline
