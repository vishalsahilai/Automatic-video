from __future__ import annotations

import textwrap
from pathlib import Path

from .errors import PermanentError
from .models import Timeline


CAPTION_DESIGN_WIDTH = 1920
CAPTION_DESIGN_HEIGHT = 1080


def ass_time(seconds: float) -> str:
    centiseconds = round(max(0, seconds) * 100)
    hours, remainder = divmod(centiseconds, 360000)
    minutes, remainder = divmod(remainder, 6000)
    secs, cs = divmod(remainder, 100)
    return f"{hours}:{minutes:02d}:{secs:02d}.{cs:02d}"


def wrap_caption(text: str, max_chars: int, max_rows: int) -> str:
    rows = textwrap.wrap(text, width=max_chars, break_long_words=False, break_on_hyphens=False)
    if len(rows) > max_rows:
        # Preserve all approved text: rebalance instead of truncating.
        words = text.split()
        target = max(max_chars, (len(text) + max_rows - 1) // max_rows)
        rows = textwrap.wrap(" ".join(words), width=target, break_long_words=False, break_on_hyphens=False)
    return r"\N".join(rows)


def create_ass(path: Path, timeline: Timeline, *, width: int, height: int, font: str, font_size: int,
               color: str, outline_color: str, outline: int, shadow: int, position: str,
               margin_v: int, max_chars: int, max_rows: int, bold: bool = True,
               italic: bool = True, animation_enabled: bool = True, blur: float = 7.0,
               fade_in_ms: int = 180, fade_out_ms: int = 100,
               scale_start: int = 96) -> Path:
    alignment = {"bottom": 2, "middle": 5, "top": 8}.get(position)
    if alignment is None:
        raise PermanentError("Invalid caption position", position, "Use bottom, middle, or top.")
    header = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {CAPTION_DESIGN_WIDTH}
PlayResY: {CAPTION_DESIGN_HEIGHT}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,{font},{font_size},{color},&H000000FF,{outline_color},&H64000000,{-1 if bold else 0},{-1 if italic else 0},0,0,100,100,0,0,1,{outline},{shadow},{alignment},70,70,{margin_v},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    events = []
    for entry in timeline.entries:
        if not entry.text:
            continue
        text = wrap_caption(entry.text, max_chars, max_rows).replace("{", r"\{").replace("}", r"\}")
        override = ""
        if animation_enabled:
            duration_ms = max(1, round((entry.end - entry.start) * 1000))
            entrance_ms = min(fade_in_ms, max(1, duration_ms // 3))
            exit_ms = min(fade_out_ms, max(0, duration_ms // 4))
            override = (
                r"{\fad(" + f"{entrance_ms},{exit_ms}" + r")"
                + f"\\blur{blur:g}\\fscx{scale_start}\\fscy{scale_start}"
                + r"\t(0," + str(entrance_ms)
                + r",\blur0\fscx100\fscy100)}"
            )
        events.append(f"Dialogue: 0,{ass_time(entry.start)},{ass_time(entry.end)},Default,,0,0,0,,{override}{text}")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(header + "\n".join(events) + "\n", encoding="utf-8-sig")
    return path
