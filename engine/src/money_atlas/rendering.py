from __future__ import annotations

import hashlib
import random
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from .captions import create_ass
from .config import Settings
from .errors import PermanentError
from .media import FFmpeg
from .models import ProjectPaths, Timeline, TimelineEntry
from .progress import RenderProgress, RenderProgressTracker
from .util import fingerprint, read_json, run_process, sha256_file, write_json


RENDERER_VERSION = "smooth-perspective-v1"
MOTION_CHANCE = 0.40
CTA_RENDERER_VERSION = "green-screen-cta-v1"


@dataclass(frozen=True)
class Motion:
    name: str
    zoom_start: float
    zoom_end: float
    x_start: float = 0.5
    x_end: float = 0.5
    y_start: float = 0.5
    y_end: float = 0.5


def motion_for(
    project_id: str,
    line_id: str,
    frames: int,
    fps: int,
    intensity: float,
    seed: str,
) -> Motion:
    """Choose a deterministic random centered zoom for some images only."""
    random_data = hashlib.sha256(
        f"{seed}:{project_id}:{line_id}".encode("utf-8")
    ).digest()

    if random_data[0] / 255.0 >= MOTION_CHANCE:
        return Motion("still", 1.0, 1.0)

    duration_factor = min(1.0, frames / max(1, fps * 2))
    duration_factor = max(0.45, duration_factor)
    zoom_amount = 0.06 * max(0.0, min(1.0, intensity)) * duration_factor

    if random_data[1] % 2 == 0:
        return Motion("zoom_in", 1.0, 1.0 + zoom_amount)
    return Motion("zoom_out", 1.0 + zoom_amount, 1.0)


def _base_filter(mode: str, width: int, height: int) -> str:
    """Create an exact-size canvas before applying motion."""
    if mode == "cover":
        return (
            f"scale={width}:{height}:flags=lanczos:"
            f"force_original_aspect_ratio=increase,"
            f"crop={width}:{height}"
        )
    if mode == "contain":
        return (
            f"scale={width}:{height}:flags=lanczos:"
            f"force_original_aspect_ratio=decrease,"
            f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=black"
        )
    if mode == "blur_pad":
        return (
            f"split=2[fg0][bg0];"
            f"[bg0]scale={width}:{height}:flags=lanczos:"
            f"force_original_aspect_ratio=increase,"
            f"crop={width}:{height},gblur=sigma=28[bg];"
            f"[fg0]scale={width}:{height}:flags=lanczos:"
            f"force_original_aspect_ratio=decrease[fg];"
            f"[bg][fg]overlay=(W-w)/2:(H-h)/2"
        )
    raise PermanentError(
        "Unsupported image mode",
        mode,
        "Set IMAGE_MODE to cover, contain, or blur_pad.",
    )


def _motion_filter(
    entry: TimelineEntry,
    settings: Settings,
    project_id: str,
) -> tuple[str, Motion]:
    """Build a fixed-canvas subpixel zoom with cubic interpolation."""
    frames = entry.end_frame - entry.start_frame
    motion = motion_for(
        project_id,
        entry.line_id,
        frames,
        settings.fps,
        settings.motion_intensity,
        settings.motion_seed,
    )

    if not settings.motion_enabled:
        motion = Motion("still", 1.0, 1.0)

    common_tail = (
        f"fps={settings.fps},"
        f"trim=end_frame={frames},"
        f"setpts=N/({settings.fps}*TB),"
        "setsar=1,format=yuv420p"
    )
    if motion.name == "still" or frames <= 1:
        return common_tail, motion

    denominator = max(1, frames - 1)
    progress = f"(0.5-0.5*cos(PI*min(on,{denominator})/{denominator}))"
    zoom = (
        f"({motion.zoom_start:.10f}+"
        f"({motion.zoom_end - motion.zoom_start:.10f})*{progress})"
    )
    margin_x = f"(W*(({zoom})-1)/2)"
    margin_y = f"(H*(({zoom})-1)/2)"
    perspective = (
        f"perspective="
        f"x0='-{margin_x}':y0='-{margin_y}':"
        f"x1='W+{margin_x}':y1='-{margin_y}':"
        f"x2='-{margin_x}':y2='H+{margin_y}':"
        f"x3='W+{margin_x}':y3='H+{margin_y}':"
        f"sense=destination:eval=frame:interpolation=cubic"
    )
    return f"{perspective},{common_tail}", motion


def _concat_file(path: Path, files: list[Path]) -> None:
    lines = []
    for file in files:
        escaped = file.resolve().as_posix().replace("'", "'\\''")
        lines.append(f"file '{escaped}'")
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def cta_overlay_times(
    project_id: str,
    total_duration: float,
    overlay_duration: float,
    count: int,
    safe_start: float,
    safe_end: float,
    min_gap: float,
    seed: str,
    fps: int,
) -> tuple[float, ...]:
    """Choose repeatable, well-spaced CTA start times for one project."""
    earliest = max(0.0, safe_start)
    latest = total_duration - max(0.0, safe_end) - overlay_duration
    gap = max(min_gap, overlay_duration)
    required_span = gap * max(0, count - 1)

    if latest < earliest or latest - earliest + 1e-9 < required_span:
        required = safe_start + safe_end + overlay_duration + required_span
        raise PermanentError(
            "Video is too short for the configured CTA overlays",
            (
                f"Duration {total_duration:.2f}s; approximately "
                f"{required:.2f}s is required for {count} appearance(s)."
            ),
            (
                "Reduce CTA_OVERLAY_COUNT, CTA_OVERLAY_MIN_GAP_SECONDS, "
                "CTA_OVERLAY_SAFE_START_SECONDS, or CTA_OVERLAY_SAFE_END_SECONDS."
            ),
        )

    digest = hashlib.sha256(
        f"{seed}:{project_id}".encode("utf-8")
    ).digest()
    rng = random.Random(int.from_bytes(digest, "big"))

    if count == 1:
        starts = [rng.uniform(earliest, latest)]
    else:
        slack = max(0.0, latest - earliest - required_span)
        offsets = sorted(rng.uniform(0.0, slack) for _ in range(count))
        starts = [
            earliest + index * gap + offsets[index]
            for index in range(count)
        ]

    frame_duration = 1.0 / max(1, fps)
    return tuple(
        min(latest, max(earliest, round(value / frame_duration) * frame_duration))
        for value in starts
    )


def _cta_overlay_coordinates(
    position: str,
    margin_x: int,
    margin_y: int,
) -> tuple[str, str]:
    horizontal, vertical = (
        ("center", "center")
        if position == "center"
        else tuple(position.split("-", 1))
    )

    x_values = {
        "left": str(margin_x),
        "center": "(W-w)/2",
        "right": f"W-w-{margin_x}",
    }
    y_values = {
        "top": str(margin_y),
        "center": f"(H-h)/2+{margin_y}",
        "bottom": f"H-h-{margin_y}",
    }
    return x_values[vertical], y_values[horizontal]


def _clock_time(seconds: float) -> str:
    whole = max(0, round(seconds))
    minutes, secs = divmod(whole, 60)
    hours, minutes = divmod(minutes, 60)
    return f"{hours:02d}:{minutes:02d}:{secs:02d}"


class Renderer:
    def __init__(self, settings: Settings):
        self.settings = settings
        self.media = FFmpeg(settings.ffmpeg, settings.ffprobe)

    def _mux_with_cta(
        self,
        paths: ProjectPaths,
        timeline: Timeline,
        visual: Path,
        canonical_audio: Path,
        final: Path,
        target_duration: float,
        caption_filter: str | None,
    ) -> None:
        overlay_file = self.settings.cta_overlay_file.resolve()
        overlay_info = self.media.probe(overlay_file)
        if len(overlay_info.video) != 1:
            raise PermanentError(
                "CTA overlay must contain exactly one video stream",
                f"Found {len(overlay_info.video)} in {overlay_file}.",
                "Use the tested subscribe.mp4 file.",
            )
        if len(overlay_info.audio) != 1:
            raise PermanentError(
                "CTA overlay must contain exactly one audio stream",
                f"Found {len(overlay_info.audio)} in {overlay_file}.",
                "Use a subscribe video that includes its click and bell sound.",
            )
        if overlay_info.duration <= 0:
            raise PermanentError(
                "CTA overlay is empty",
                str(overlay_file),
                "Replace it with a valid subscribe video.",
            )
        if self.settings.cta_overlay_width > self.settings.width:
            raise PermanentError(
                "CTA overlay is wider than the output video",
                (
                    f"CTA width {self.settings.cta_overlay_width}; "
                    f"video width {self.settings.width}."
                ),
                "Reduce CTA_OVERLAY_WIDTH.",
            )

        starts = cta_overlay_times(
            timeline.project_id,
            target_duration,
            overlay_info.duration,
            self.settings.cta_overlay_count,
            self.settings.cta_overlay_safe_start_seconds,
            self.settings.cta_overlay_safe_end_seconds,
            self.settings.cta_overlay_min_gap_seconds,
            self.settings.cta_overlay_seed,
            self.settings.fps,
        )
        x, y = _cta_overlay_coordinates(
            self.settings.cta_overlay_position,
            self.settings.cta_overlay_margin_x,
            self.settings.cta_overlay_margin_y,
        )

        count = len(starts)
        video_sources = [f"cta_v{index}" for index in range(count)]
        audio_sources = [f"cta_a{index}" for index in range(count)]
        filters = ["[0:v]setpts=PTS-STARTPTS[base0]"]

        cta_video = (
            "[2:v]setpts=PTS-STARTPTS,"
            f"chromakey={self.settings.cta_overlay_chroma_color}:"
            f"{self.settings.cta_overlay_chroma_similarity:g}:"
            f"{self.settings.cta_overlay_chroma_blend:g},"
            f"scale={self.settings.cta_overlay_width}:-2:flags=lanczos,"
            "format=yuva420p"
        )
        if count == 1:
            filters.append(f"{cta_video}[{video_sources[0]}]")
        else:
            labels = "".join(f"[{label}]" for label in video_sources)
            filters.append(f"{cta_video},split={count}{labels}")

        for index, start in enumerate(starts):
            timed = f"cta_t{index}"
            next_base = f"base{index + 1}"
            filters.append(
                f"[{video_sources[index]}]"
                f"setpts=PTS+{start:.9f}/TB[{timed}]"
            )
            filters.append(
                f"[base{index}][{timed}]"
                f"overlay={x}:{y}:eof_action=pass:repeatlast=0:shortest=0"
                f"[{next_base}]"
            )

        last_base = f"base{count}"
        video_tail = (
            f"fps={self.settings.fps},"
            f"tpad=stop_mode=clone:stop_duration={2 / self.settings.fps:.9f},"
            f"trim=end_frame={timeline.total_frames},"
            f"setpts=N/({self.settings.fps}*TB),"
            "setsar=1,format=yuv420p"
        )
        if caption_filter:
            filters.append(
                f"[{last_base}]{caption_filter},{video_tail}[vout]"
            )
        else:
            filters.append(f"[{last_base}]{video_tail}[vout]")

        cta_audio = (
            "[2:a]asetpts=PTS-STARTPTS,"
            f"volume={self.settings.cta_overlay_audio_volume:g}"
        )
        if count == 1:
            filters.append(f"{cta_audio}[{audio_sources[0]}]")
        else:
            labels = "".join(f"[{label}]" for label in audio_sources)
            filters.append(f"{cta_audio},asplit={count}{labels}")

        filters.append(
            f"[1:a]apad,atrim=duration={target_duration:.9f},"
            "asetpts=PTS-STARTPTS[narration]"
        )
        mixed_inputs = ["[narration]"]
        for index, start in enumerate(starts):
            delayed = f"cta_at{index}"
            delay_ms = max(0, round(start * 1000))
            filters.append(
                f"[{audio_sources[index]}]"
                f"adelay={delay_ms}:all=1,apad,"
                f"atrim=duration={target_duration:.9f}[{delayed}]"
            )
            mixed_inputs.append(f"[{delayed}]")

        filters.append(
            "".join(mixed_inputs)
            + f"amix=inputs={len(mixed_inputs)}:duration=longest:"
            "dropout_transition=0:normalize=0,"
            "alimiter=limit=0.95:level=0:latency=1,"
            f"atrim=duration={target_duration:.9f}[aout]"
        )

        run_process(
            [
                self.settings.ffmpeg,
                "-y",
                "-i", visual,
                "-i", canonical_audio,
                "-i", overlay_file,
                "-filter_complex", ";".join(filters),
                "-map", "[vout]",
                "-map", "[aout]",
                "-frames:v", str(timeline.total_frames),
                "-fps_mode", "cfr",
                "-c:v", "libx264",
                "-preset", self.settings.preset,
                "-crf", str(self.settings.crf),
                "-pix_fmt", "yuv420p",
                "-video_track_timescale", str(self.settings.fps * 1000),
                "-c:a", "aac",
                "-b:a", "192k",
                "-movflags", "+faststart",
                final,
            ],
            what="mixing subscribe overlay, narration, and captions",
        )

        write_json(
            paths.render / "cta_overlay.json",
            {
                "renderer_version": CTA_RENDERER_VERSION,
                "source": str(overlay_file),
                "source_sha256": sha256_file(overlay_file),
                "source_duration": overlay_info.duration,
                "starts": list(starts),
                "position": self.settings.cta_overlay_position,
                "width": self.settings.cta_overlay_width,
                "audio_volume": self.settings.cta_overlay_audio_volume,
                "chroma_color": self.settings.cta_overlay_chroma_color,
            },
        )
        print(
            "✓ Subscribe animation added at: "
            + ", ".join(_clock_time(value) for value in starts),
            flush=True,
        )

    def _render_segment(
        self,
        paths: ProjectPaths,
        timeline: Timeline,
        entry: TimelineEntry,
        output: Path,
        force: bool,
    ) -> tuple[Path, bool]:
        image = paths.input / Path(entry.image)
        is_black = entry.image == "__black__"
        if not is_black and not image.exists():
            raise PermanentError(
                "Timeline image is missing",
                str(image),
                "Restore the image and rerun validation.",
            )

        frames = entry.end_frame - entry.start_frame
        image_key = "generated-black" if is_black else sha256_file(image)
        key = fingerprint(
            RENDERER_VERSION,
            image_key,
            entry.to_dict(),
            self.settings.width,
            self.settings.height,
            self.settings.fps,
            self.settings.crf,
            self.settings.preset,
            self.settings.image_mode,
            self.settings.motion_enabled,
            self.settings.motion_intensity,
            self.settings.motion_seed,
            MOTION_CHANCE,
        )
        manifest = output.with_suffix(".json")
        if (
            output.exists()
            and manifest.exists()
            and not force
            and read_json(manifest).get("fingerprint") == key
        ):
            return output, True

        output.parent.mkdir(parents=True, exist_ok=True)
        encoding = [
            "-an",
            "-frames:v", str(frames),
            "-fps_mode", "cfr",
            "-c:v", "libx264",
            "-preset", self.settings.preset,
            "-crf", str(self.settings.crf),
            "-pix_fmt", "yuv420p",
            "-video_track_timescale", str(self.settings.fps * 1000),
            output,
        ]

        if is_black:
            motion = Motion("still", 1.0, 1.0)
            args = [
                self.settings.ffmpeg,
                "-y",
                "-f", "lavfi",
                "-i", (
                    f"color=black:s={self.settings.width}x"
                    f"{self.settings.height}:r={self.settings.fps}"
                ),
                "-vf", (
                    f"trim=end_frame={frames},"
                    f"setpts=N/({self.settings.fps}*TB),format=yuv420p"
                ),
                *encoding,
            ]
        else:
            motion_filters, motion = _motion_filter(
                entry, self.settings, timeline.project_id
            )
            filters = (
                _base_filter(
                    self.settings.image_mode,
                    self.settings.width,
                    self.settings.height,
                )
                + ","
                + motion_filters
            )
            args = [
                self.settings.ffmpeg,
                "-y",
                "-loop", "1",
                "-framerate", str(self.settings.fps),
                "-i", image,
                "-vf", filters,
                *encoding,
            ]

        run_process(args, what=f"rendering {entry.line_id}")
        info = self.media.probe(output)
        actual_frames = int(
            info.video[0].get("nb_frames")
            or round(info.duration * self.settings.fps)
        )
        if actual_frames != frames:
            raise PermanentError(
                f"Frame count mismatch for {entry.line_id}",
                f"Expected {frames}, rendered {actual_frames}.",
                "Keep the diagnostics and report this renderer error.",
            )

        write_json(
            manifest,
            {
                "fingerprint": key,
                "renderer_version": RENDERER_VERSION,
                "frames": frames,
                "motion": motion.name,
                "zoom_start": motion.zoom_start,
                "zoom_end": motion.zoom_end,
            },
        )
        return output, False

    def render(
        self,
        paths: ProjectPaths,
        timeline: Timeline,
        canonical_audio: Path,
        *,
        force: bool = False,
        captions: bool | None = None,
        progress_callback: Callable[[RenderProgress], None] | None = None,
    ) -> Path:
        captions_enabled = (
            self.settings.captions_enabled if captions is None else captions
        )
        final = paths.render / f"{timeline.project_id}_final.mp4"
        final_cache = paths.render / "final.cache.json"
        render_settings = {name: value for name, value in vars(self.settings).items()
                           if name.startswith(("caption_", "motion_", "cta_"))
                           or name in {"width", "height", "fps", "crf", "preset", "image_mode", "ffmpeg"}}
        image_hashes = {entry.image: sha256_file(paths.input / entry.image)
                        for entry in timeline.entries if entry.image != "__black__"}
        overlay = self.settings.cta_overlay_file
        overlay_hash = sha256_file(overlay) if self.settings.cta_overlay_enabled and overlay.is_file() else None
        final_key = fingerprint("final-cache-v1", RENDERER_VERSION, CTA_RENDERER_VERSION,
                                sha256_file(Path(__file__)), sha256_file(Path(__file__).with_name("captions.py")),
                                timeline.to_dict(), render_settings, captions_enabled,
                                image_hashes, sha256_file(canonical_audio), overlay_hash)
        if not force and final.exists() and final_cache.exists():
            cached = read_json(final_cache)
            if cached.get("fingerprint") == final_key and cached.get("sha256") == sha256_file(final):
                print(f"✓ Reusing cached final render: {final.name}", flush=True)
                return final
        def remember_final():
            write_json(final_cache, {"fingerprint": final_key, "sha256": sha256_file(final)})
        segment_dir = paths.render / "segments"
        segment_dir.mkdir(parents=True, exist_ok=True)
        tracker = RenderProgressTracker(
            timeline.project_id,
            len(timeline.entries),
            timeline.total_frames,
            warmup_segments=self.settings.eta_warmup_segments,
        )
        segments: list[Path] = []
        for index, entry in enumerate(timeline.entries, 1):
            started = time.monotonic()
            segment, cached = self._render_segment(
                paths,
                timeline,
                entry,
                segment_dir / f"{index:06d}.mp4",
                force,
            )
            processing_seconds = time.monotonic() - started
            segments.append(segment)
            if progress_callback is not None:
                progress_callback(
                    tracker.advance(
                        entry.end_frame - entry.start_frame,
                        cached=cached,
                        processing_seconds=processing_seconds,
                    )
                )

        chunks: list[Path] = []
        for chunk_number, offset in enumerate(
            range(0, len(segments), self.settings.chunk_size), 1
        ):
            members = segments[offset:offset + self.settings.chunk_size]
            output = paths.chunks / f"chunk_{chunk_number:04d}.mp4"
            manifest = output.with_suffix(".json")
            key = fingerprint(RENDERER_VERSION, [sha256_file(p) for p in members])
            if (
                force
                or not output.exists()
                or not manifest.exists()
                or read_json(manifest).get("fingerprint") != key
            ):
                listing = paths.chunks / f"chunk_{chunk_number:04d}.txt"
                _concat_file(listing, members)
                run_process(
                    [
                        self.settings.ffmpeg,
                        "-y",
                        "-f", "concat",
                        "-safe", "0",
                        "-i", listing,
                        "-c", "copy",
                        output,
                    ],
                    what=f"concatenating chunk {chunk_number}",
                )
                write_json(
                    manifest,
                    {"fingerprint": key, "members": len(members)},
                )
            chunks.append(output)

        visual = paths.render / "visual.mp4"
        listing = paths.render / "chunks.txt"
        _concat_file(listing, chunks)
        run_process(
            [
                self.settings.ffmpeg,
                "-y",
                "-f", "concat",
                "-safe", "0",
                "-i", listing,
                "-c", "copy",
                visual,
            ],
            what="concatenating visual chunks",
        )

        caption_filter: str | None = None
        if captions_enabled:
            ass = create_ass(
                paths.render / "captions.ass",
                timeline,
                width=self.settings.width,
                height=self.settings.height,
                font=self.settings.caption_font,
                font_size=self.settings.caption_font_size,
                color=self.settings.caption_color,
                outline_color=self.settings.caption_outline_color,
                outline=self.settings.caption_outline,
                shadow=self.settings.caption_shadow,
                position=self.settings.caption_position,
                margin_v=self.settings.caption_margin_v,
                max_chars=self.settings.caption_max_chars,
                max_rows=self.settings.caption_max_rows,
                bold=self.settings.caption_bold,
                italic=self.settings.caption_italic,
                animation_enabled=self.settings.caption_animation_enabled,
                blur=self.settings.caption_blur,
                fade_in_ms=self.settings.caption_fade_in_ms,
                fade_out_ms=self.settings.caption_fade_out_ms,
                scale_start=self.settings.caption_scale_start,
            )
            escaped = (
                ass.resolve().as_posix()
                .replace("\\", "/")
                .replace(":", r"\:")
                .replace("'", r"\'")
            )
            caption_filter = f"ass='{escaped}'"

        final = paths.render / f"{timeline.project_id}_final.mp4"
        target_duration = timeline.total_frames / timeline.fps
        if self.settings.cta_overlay_enabled:
            self._mux_with_cta(
                paths,
                timeline,
                visual,
                canonical_audio,
                final,
                target_duration,
                caption_filter,
            )
            remember_final()
            return final

        args = [
            self.settings.ffmpeg,
            "-y",
            "-i", visual,
            "-i", canonical_audio,
            "-map", "0:v:0",
            "-map", "1:a:0",
        ]
        if caption_filter:
            args += [
                "-vf", caption_filter,
                "-c:v", "libx264",
                "-preset", self.settings.preset,
                "-crf", str(self.settings.crf),
            ]
        else:
            args += ["-c:v", "copy"]
        args += [
            "-c:a", "aac",
            "-b:a", "192k",
            "-af", "apad",
            "-t", f"{target_duration:.9f}",
            "-movflags", "+faststart",
            final,
        ]
        run_process(args, what="muxing canonical narration")
        remember_final()
        return final
