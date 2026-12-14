from __future__ import annotations

import time
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Callable


@dataclass(frozen=True)
class RenderProgress:
    project_id: str
    completed_segments: int
    total_segments: int
    completed_frames: int
    total_frames: int
    elapsed_seconds: float
    estimated_remaining_seconds: float | None

    @property
    def percent(self) -> float:
        if self.total_frames <= 0:
            return 100.0
        return min(100.0, self.completed_frames * 100.0 / self.total_frames)

    @property
    def complete(self) -> bool:
        return self.completed_segments >= self.total_segments


class RenderProgressTracker:
    def __init__(
        self,
        project_id: str,
        total_segments: int,
        total_frames: int,
        *,
        warmup_segments: int = 8,
        clock: Callable[[], float] = time.monotonic,
    ):
        if total_segments < 1 or total_frames < 1:
            raise ValueError("Render progress totals must be positive")
        if warmup_segments < 1:
            raise ValueError("ETA warmup segments must be positive")
        self.project_id = project_id
        self.total_segments = total_segments
        self.total_frames = total_frames
        self.warmup_segments = warmup_segments
        self.clock = clock
        self.started_at = clock()
        self.completed_segments = 0
        self.completed_frames = 0
        self.rendered_segments = 0
        self.rendered_frames = 0
        self.render_seconds = 0.0

    def advance(self, frames: int, *, cached: bool, processing_seconds: float) -> RenderProgress:
        if frames < 1:
            raise ValueError("Completed frame count must be positive")
        self.completed_segments = min(self.total_segments, self.completed_segments + 1)
        self.completed_frames = min(self.total_frames, self.completed_frames + frames)
        if not cached:
            self.rendered_segments += 1
            self.rendered_frames += frames
            self.render_seconds += max(0.0, processing_seconds)

        remaining: float | None = None
        frames_left = max(0, self.total_frames - self.completed_frames)
        if frames_left == 0:
            remaining = 0.0
        elif self.rendered_segments >= self.warmup_segments and self.render_seconds > 0:
            frames_per_second = self.rendered_frames / self.render_seconds
            if frames_per_second > 0:
                remaining = frames_left / frames_per_second

        return RenderProgress(
            project_id=self.project_id,
            completed_segments=self.completed_segments,
            total_segments=self.total_segments,
            completed_frames=self.completed_frames,
            total_frames=self.total_frames,
            elapsed_seconds=max(0.0, self.clock() - self.started_at),
            estimated_remaining_seconds=remaining,
        )


def format_clock(seconds: float) -> str:
    total = max(0, round(seconds))
    hours, remainder = divmod(total, 3600)
    minutes, secs = divmod(remainder, 60)
    return f"{hours:02d}:{minutes:02d}:{secs:02d}"


def format_terminal_progress(progress: RenderProgress, *, now: datetime | None = None) -> str:
    if progress.estimated_remaining_seconds is None:
        remaining = "Calculating..."
        finish = "Calculating..."
    else:
        remaining = format_clock(progress.estimated_remaining_seconds)
        finish_time = (now or datetime.now()) + timedelta(seconds=progress.estimated_remaining_seconds)
        finish = finish_time.strftime("%I:%M %p")
    return (
        f"Rendering: {progress.completed_segments}/{progress.total_segments} images\n"
        f"Progress: {progress.percent:.1f}%\n"
        f"Elapsed: {format_clock(progress.elapsed_seconds)}\n"
        f"Estimated remaining: {remaining}\n"
        f"Estimated finish: {finish}"
    )
