"""Convert the shared frame timeline to the custom CapRocket native schema.

The primary Editable project uses original images, manifest-derived native
cosine zoom, editable ASS-derived caption styling, and separate narration.
WithZoom remains a legacy baked-motion alternative. Run this module with a
project ID to convert cached results without rendering or external API calls.
The optional install-hook command supports older local pipeline copies.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import struct
import sys
import wave
from pathlib import Path
from typing import Any


HOOK_MARKER = "# MONEY_ATLAS_CAPROCKET_AUTO_EXPORT"

def export_caprocket_modern(project_root, project_id=None, *, settings=None):
    """Create the modern CapRocket native Effects-track project; keep legacy files."""
    from .modern_caprocket import export_modern
    return export_modern(project_root, project_id, settings=settings)
HOOK_ANCHOR = '        self._say(f"✓ Video rendered and validated: {final.name}"); return final'
HOOK_CODE = '''        # MONEY_ATLAS_CAPROCKET_AUTO_EXPORT
        try:
            from .caprocket_export import export_caprocket
            caprocket_files = export_caprocket(
                self.paths.root,
                self.project_id,
                width=self.settings.width,
                height=self.settings.height,
            )
            for caprocket_file in caprocket_files:
                self._say(f"✓ CapRocket project created: {caprocket_file}")
        except Exception as caprocket_exc:
            self._say(f"WARN CapRocket export skipped: {caprocket_exc}")
'''


def _id(project_id: str, kind: str, index: int) -> str:
    return hashlib.sha1(f"{project_id}:{kind}:{index}".encode("utf-8")).hexdigest()[:12]


def _caption(text: str, limit: int = 48) -> str:
    """Wrap long captions for CapRocket's simple editable text clips."""
    words = text.split()
    lines: list[str] = []
    current = ""
    for word in words:
        if current and len(current) + 1 + len(word) > limit:
            lines.append(current)
            current = word
        else:
            current = f"{current} {word}".strip()
    if current:
        lines.append(current)
    return "\n".join(lines)


def _png_dimensions(path: Path) -> tuple[int, int] | None:
    try:
        with path.open("rb") as handle:
            header = handle.read(24)
        if header[:8] == b"\x89PNG\r\n\x1a\n" and header[12:16] == b"IHDR":
            return struct.unpack(">II", header[16:24])
    except OSError:
        pass
    return None


def _jpeg_dimensions(path: Path) -> tuple[int, int] | None:
    """Read JPEG size without Pillow; fallback to project resolution if unknown."""
    try:
        with path.open("rb") as handle:
            if handle.read(2) != b"\xff\xd8":
                return None
            while True:
                byte = handle.read(1)
                if not byte:
                    return None
                if byte != b"\xff":
                    continue
                marker = handle.read(1)
                while marker == b"\xff":
                    marker = handle.read(1)
                if not marker:
                    return None
                code = marker[0]
                if code in (0xD8, 0xD9) or 0xD0 <= code <= 0xD7 or code == 0x01:
                    continue
                raw = handle.read(2)
                if len(raw) != 2:
                    return None
                size = int.from_bytes(raw, "big")
                if size < 2:
                    return None
                if code in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                    dims = handle.read(5)
                    if len(dims) == 5:
                        return int.from_bytes(dims[3:5], "big"), int.from_bytes(dims[1:3], "big")
                    return None
                handle.seek(size - 2, 1)
    except OSError:
        return None


def _image_dimensions(path: Path, width: int, height: int) -> tuple[int, int]:
    dims = _png_dimensions(path) if path.suffix.lower() == ".png" else None
    if dims is None and path.suffix.lower() in (".jpg", ".jpeg"):
        dims = _jpeg_dimensions(path)
    return dims or (width, height)


def _media_image(path: Path, mid: str, width: int, height: int) -> dict[str, Any]:
    w, h = _image_dimensions(path, width, height)
    png = path.suffix.lower() == ".png"
    return {
        "path": str(path.resolve()), "name": path.name, "type": "image", "duration": 0,
        "hasVideo": True, "hasAudio": False, "width": w, "height": h,
        "rotation": 0, "hdr": False, "vcodec": "png" if png else "mjpeg",
        "pixFmt": "rgba" if png else "yuvj420p", "profile": "", "id": mid,
    }


def _media_video(path: Path, mid: str, width: int, height: int, duration: float) -> dict[str, Any]:
    return {
        "path": str(path.resolve()), "name": path.name, "type": "video",
        "duration": duration, "hasVideo": True, "hasAudio": False,
        "width": width, "height": height, "rotation": 0, "hdr": False,
        "vcodec": "h264", "pixFmt": "yuv420p", "profile": "High", "id": mid,
    }


def _audio_duration(path: Path, fallback: float) -> float:
    try:
        with wave.open(str(path), "rb") as wav:
            return wav.getnframes() / wav.getframerate()
    except (wave.Error, OSError, ZeroDivisionError):
        raise ValueError(f"Narration WAV is unreadable: {path}")


def _find_audio(project_root: Path) -> Path:
    for path in (
        project_root / "transcription" / "canonical.wav",
        project_root / "tts" / "narration.wav",
    ):
        if path.is_file():
            return path
    raise FileNotFoundError(
        "Narration missing: expected transcription/canonical.wav or tts/narration.wav"
    )


def _project_payload(
    project_root: Path,
    project_id: str,
    timeline: dict[str, Any],
    audio_path: Path,
    width: int,
    height: int,
    mode: str,
    settings=None,
) -> dict[str, Any]:
    fps = int(timeline["fps"])
    if fps <= 0:
        raise ValueError("Timeline FPS must be positive")
    entries = timeline["entries"]
    if not entries:
        raise ValueError("Timeline contains no entries")
    media: list[dict[str, Any]] = []
    video_clips: list[dict[str, Any]] = []
    text_clips: list[dict[str, Any]] = []
    last_end = 0
    for i, entry in enumerate(entries, 1):
        start_frame, end_frame = int(entry["start_frame"]), int(entry["end_frame"])
        if start_frame != last_end:
            raise ValueError(f"Non-contiguous timeline at entry {i}: expected {last_end}, got {start_frame}")
        if end_frame <= start_frame:
            raise ValueError(f"Invalid frame duration at entry {i}")
        last_end = end_frame
        duration = (end_frame - start_frame) / fps
        is_black = entry["image"] == "__black__"
        if mode == "images":
            if is_black:
                raise ValueError("Black filler entries need --mode zoom to use rendered video segments")
            image_rel = Path(str(entry["image"]).replace("\\", "/"))
            if image_rel.is_absolute() or ".." in image_rel.parts:
                raise ValueError(f"Unsafe image path in timeline: {image_rel}")
            source = project_root / "input" / image_rel
            if not source.is_file():
                raise FileNotFoundError(f"Original image missing: {source}")
            mid = _id(project_id, "image", i)
            media.append(_media_image(source, mid, width, height))
        else:
            source = project_root / "render" / "segments" / f"{i:06d}.mp4"
            if not source.is_file():
                raise FileNotFoundError(f"Rendered zoom segment missing: {source}")
            mid = _id(project_id, "segment", i)
            media.append(_media_video(source, mid, width, height, duration))
        video_clips.append({
            "id": _id(project_id, "clip", i), "mediaId": mid, "in": 0,
            "out": duration, "speed": 1, "volume": 1, "muted": False,
            "filter": "none", "adjust": {}, "effects": [], "transition": None,
        })
        if mode == "images":
            manifest = project_root / "render" / "segments" / f"{i:06d}.json"
            if manifest.exists():
                motion = json.loads(manifest.read_text(encoding="utf-8-sig"))
                if motion.get("frames") != end_frame - start_frame:
                    raise ValueError(f"Stale motion manifest: {manifest}")
                start_zoom, end_zoom = float(motion["zoom_start"]), float(motion["zoom_end"])
                source_motion = str(manifest)
            elif settings is not None:
                from .rendering import motion_for
                motion = motion_for(project_id, entry["line_id"], end_frame - start_frame,
                                    fps, settings.motion_intensity, settings.motion_seed)
                start_zoom, end_zoom = (motion.zoom_start, motion.zoom_end) if settings.motion_enabled else (1., 1.)
                source_motion = "current-settings"
            else:
                raise ValueError(f"Motion metadata missing: {manifest}; provide current settings explicitly")
            video_clips[-1]["zoom"] = {"start": start_zoom, "end": end_zoom, "easing": "cosine",
                                       "enabled": True, "centerX": .5, "centerY": .5, "duration": duration}
            video_clips[-1]["motionSource"] = source_motion
        text_clips.append({
            "id": _id(project_id, "caption", i), "text": _caption(str(entry.get("text", ""))),
            "start": start_frame / fps, "duration": duration,
            "x": 0.5, "y": 0.86, "size": 56, "color": "#ffffff",
        })

    aid = _id(project_id, "audio", 0)
    audio_duration = _audio_duration(audio_path, float(timeline.get("audio_duration", last_end / fps)))
    if abs(audio_duration - float(timeline.get("audio_duration", last_end / fps))) > max(.12, 2 / fps):
        raise ValueError("Narration duration differs from the aligned timeline; realign before exporting")
    # Import our own renderer's ASS appearance without flattening the captions.
    ass_path = project_root / "render" / "captions.ass"
    if ass_path.exists():
        ass = ass_path.read_text(encoding="utf-8-sig")
        style_line = next((s for s in ass.splitlines() if s.startswith("Style: Default,")), None)
        if style_line:
            style = style_line.split(",")
            design_height = re.search(r"^PlayResY:\s*(\d+)", ass, re.MULTILINE)
            design_height = float(design_height[1]) if design_height else float(height)
            text_scale = height / design_height
            bgr = style[3].removeprefix("&H")[-6:]
            color = "#" + bgr[4:6] + bgr[2:4] + bgr[0:2]
            for caption in text_clips:
                caption.update(fontFamily=style[1], size=float(style[2]) * text_scale, color=color,
                               bold=style[7] == "-1", italic=style[8] == "-1", outline=float(style[16]) * text_scale)
                # ASS bottom alignment anchors the bottom of the text block.
                caption["y"] = 1 - (float(style[21]) + float(style[2]) * .6) / design_height
                if style[18] == "5":
                    caption["y"] = .5
                elif style[18] == "8":
                    caption["y"] = 1 - caption["y"]
        dialogues = [s.split(",", 9) for s in ass.splitlines() if s.startswith("Dialogue:")]
        if len(dialogues) == len(text_clips):
            for caption, event in zip(text_clips, dialogues):
                caption["text"] = re.sub(r"\{[^}]*\}", "", event[9]).replace(r"\N", "\n")
                fade = re.search(r"\\fad\((\d+),(\d+)\)", event[9])
                if fade:
                    caption.update(fadeIn=int(fade[1]) / 1000, fadeOut=int(fade[2]) / 1000)
    media.append({
        "path": str(audio_path.resolve()), "name": audio_path.name, "type": "audio",
        "duration": audio_duration, "hasVideo": False, "hasAudio": True,
        "width": 0, "height": 0, "rotation": 0, "hdr": False,
        "vcodec": "", "pixFmt": "", "profile": "", "id": aid,
    })
    return {
        "atlasSchemaVersion": 2,
        "name": f"Money Atlas - {project_id} ({'Editable Images' if mode == 'images' else 'Zoom Preserved'})",
        "ratio": "16:9" if width * 9 == height * 16 else "custom",
        "resolution": height, "width": width, "height": height, "fps": fps,
        "background": "#000000", "media": media,
        "videoClips": video_clips, "overlayClips": [], "textClips": text_clips,
        "audioClips": [{
            "id": _id(project_id, "audio-clip", 0), "mediaId": aid,
            "start": 0, "in": 0, "out": audio_duration, "volume": 1,
            "fadeIn": 0, "fadeOut": 0, "layer": 0,
        }],
        "stickerClips": [], "effectClips": [],
        "magnet": {"video": True, "overlay": False, "audio": True, "text": False, "sticker": False},
        "markers": [], "snapping": True,
    }


def export_caprocket(
    project_root: str | Path,
    project_id: str | None = None,
    *,
    width: int = 1920,
    height: int = 1080,
    modes: tuple[str, ...] = ("images", "zoom"),
    settings=None,
) -> list[Path]:
    """Export editable CapRocket project(s) from a completed Money Atlas timeline.

    `project_root` must be workspace/Video_XXX, not the repository root.
    Returns output file paths. Does not re-render or modify the source media.
    """
    root = Path(project_root).expanduser().resolve()
    project_id = project_id or root.name
    timeline_path = root / "timing" / "timeline.json"
    if not timeline_path.is_file():
        raise FileNotFoundError(f"Timeline missing: {timeline_path}")
    timeline = json.loads(timeline_path.read_text(encoding="utf-8-sig"))
    if timeline.get("project_id") != project_id:
        raise ValueError(f"Timeline belongs to {timeline.get('project_id')!r}, not {project_id!r}")
    audio = _find_audio(root)
    render_dir = root / "render"
    render_dir.mkdir(parents=True, exist_ok=True)
    outputs: list[Path] = []
    for mode in modes:
        if mode not in ("images", "zoom"):
            raise ValueError("Mode must be images or zoom")
        payload = _project_payload(root, project_id, timeline, audio, width, height, mode, settings)
        suffix = "Editable" if mode == "images" else "WithZoom"
        output = render_dir / f"{project_id}_CapRocket_{suffix}.fve.json"
        if output.exists():
            # Regeneration must preserve a user's previous editable project.
            import time
            backup = render_dir / "project-backups" / f"{output.stem}-{time.time_ns()}.json"
            backup.parent.mkdir(exist_ok=True)
            shutil.copy2(output, backup)
        tmp = output.with_suffix(output.suffix + ".tmp")
        tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(output)
        outputs.append(output)
    if 'images' in modes:
        modern,_=export_caprocket_modern(root,project_id,settings=settings)
        outputs.append(modern)
    return outputs


def install_hook() -> Path:
    """Idempotently add auto-export after the existing validated render."""
    source = Path(__file__).resolve()
    pipeline_path = source.parent / "pipeline.py"
    if not pipeline_path.is_file():
        raise FileNotFoundError(
            f"Cannot find {pipeline_path}. Put caprocket_export.py in src/money_atlas first."
        )
    content = pipeline_path.read_text(encoding="utf-8")
    if HOOK_MARKER in content:
        print(f"Already installed: {pipeline_path}")
        return pipeline_path
    if content.count(HOOK_ANCHOR) != 1:
        raise RuntimeError(
            "The current pipeline.py differs from the checked GitHub version; "
            "no changes were made. Install the hook manually instead."
        )
    backup = pipeline_path.with_name("pipeline.py.before_caprocket.bak")
    if not backup.exists():
        shutil.copy2(pipeline_path, backup)
    modified = content.replace(HOOK_ANCHOR, HOOK_CODE + HOOK_ANCHOR, 1)
    pipeline_path.write_text(modified, encoding="utf-8")
    print(f"Automatic CapRocket export enabled: {pipeline_path}")
    print(f"Original pipeline backup: {backup}")
    return pipeline_path


def _repository_root() -> Path:
    # Works when executed with python -m money_atlas.caprocket_export from the repo.
    # Also works when executed directly from src/money_atlas.
    source = Path(__file__).resolve()
    for candidate in (Path.cwd(), *source.parents):
        if (candidate / "workspace").is_dir() or (candidate / "pyproject.toml").is_file():
            return candidate
    return Path.cwd()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Export Money Atlas timeline to CapRocket editable project(s)")
    parser.add_argument("project_id", nargs="?", help="Example: Video_027")
    parser.add_argument("--root", type=Path, help="Repository root (folder containing workspace)")
    parser.add_argument("--mode", choices=("images", "zoom", "both"), default="both",
                        help="images=fully editable originals, zoom=baked segment motion, both=two projects")
    parser.add_argument("--width", type=int, default=1920)
    parser.add_argument("--height", type=int, default=1080)
    parser.add_argument("--install-hook", action="store_true", help="Enable automatic export after future renders")
    args = parser.parse_args(argv)
    try:
        if args.install_hook:
            install_hook()
            return 0
        if not args.project_id:
            parser.error("provide Video_XXX or use --install-hook")
        if not re.fullmatch(r"[A-Za-z0-9_-]+", args.project_id):
            parser.error("invalid project ID")
        repo_root = (args.root or _repository_root()).resolve()
        modes = ("images", "zoom") if args.mode == "both" else (args.mode,)
        outputs = export_caprocket(
            repo_root / "workspace" / args.project_id,
            args.project_id, width=args.width, height=args.height, modes=modes,
        )
        for output in outputs:
            print(f"OK  CapRocket editable project: {output}")
        return 0
    except (OSError, ValueError, RuntimeError, KeyError, TypeError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
