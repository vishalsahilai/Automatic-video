from __future__ import annotations

import argparse
import json
import math
import struct
import subprocess
import sys
import wave
from pathlib import Path


LINES = [
    "Imagine your income growing", "while your expenses stay controlled", "That gap becomes savings",
    "Savings become investments", "Investments compound over time", "Small choices build freedom",
    "And your money gains direction",
]
COLORS = ["#173F5F", "#20639B", "#3CAEA3", "#F6D55C", "#ED553B", "#7B2CBF", "#1B4332"]


def make(root: Path, ffmpeg: str = "ffmpeg") -> Path:
    project = root / "MA_FIXTURE_001"; input_dir = project / "input"; images = input_dir / "images"
    images.mkdir(parents=True, exist_ok=True)
    (input_dir / "lines.txt").write_text("\n".join(f'LINE {i:02d}: "{line}"' for i, line in enumerate(LINES, 1)) + "\n", encoding="utf-8")
    for index, color in enumerate(COLORS, 1):
        subprocess.run([ffmpeg, "-y", "-f", "lavfi", "-i", f"color=c={color}:s=640x360:d=0.04", "-frames:v", "1", str(images / f"L{index:03d}.png")], check=True, capture_output=True)
    sample_rate, duration = 48000, 7.0
    with wave.open(str(input_dir / "audio.wav"), "wb") as wav:
        wav.setnchannels(1); wav.setsampwidth(2); wav.setframerate(sample_rate)
        for i in range(round(sample_rate * duration)):
            amplitude = int(1800 * math.sin(2 * math.pi * 220 * i / sample_rate))
            wav.writeframesraw(struct.pack("<h", amplitude))
    timeline = {"schema_version": 1, "project_id": "MA_FIXTURE_001", "fps": 30, "audio_duration": 7.0,
                "total_frames": 210, "entries": [{"line_id": f"L{i:03d}", "image": f"images/L{i:03d}.png", "text": line,
                "start": i - 1.0, "end": float(i), "start_frame": (i - 1) * 30, "end_frame": i * 30, "coverage": 1.0}
                for i, line in enumerate(LINES, 1)]}
    timing = project / "timing"; timing.mkdir(exist_ok=True); (timing / "timeline.json").write_text(json.dumps(timeline, indent=2), encoding="utf-8")
    return project


if __name__ == "__main__":
    parser = argparse.ArgumentParser(); parser.add_argument("destination", type=Path); parser.add_argument("--ffmpeg", default="ffmpeg")
    arguments = parser.parse_args(); print(make(arguments.destination, arguments.ffmpeg))

