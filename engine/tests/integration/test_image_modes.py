import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from money_atlas.config import Settings
from money_atlas.media import FFmpeg
from money_atlas.models import ProjectPaths, Timeline, TimelineEntry
from money_atlas.rendering import Renderer
from money_atlas.validation import validate_output


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "FFmpeg required")
class ImageModeTests(unittest.TestCase):
    def test_portrait_image_renders_in_all_fit_modes(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); paths = ProjectPaths("MODES", root / "MODES"); paths.ensure()
            image = paths.images / "L001.png"; audio = paths.input / "audio.wav"
            image.parent.mkdir(
            parents=True,
            exist_ok=True,
)
            subprocess.run(["ffmpeg", "-y", "-f", "lavfi", "-i", "color=red:s=180x320:d=0.04", "-frames:v", "1","-threads","1","-update","1", str(image)], check=True, capture_output=True)
            subprocess.run(["ffmpeg", "-y", "-f", "lavfi", "-i", "sine=frequency=300:duration=1:sample_rate=48000", str(audio)], check=True, capture_output=True)
            canonical = FFmpeg().prepare_canonical_audio(audio, paths.transcription / "canonical.wav")
            timeline = Timeline(1, "MODES", 30, 1.0, 30, [TimelineEntry("L001", "images/L001.png", "caption", 0, 1, 0, 30, 1)])
            for mode in ("cover", "contain", "blur_pad"):
                settings = Settings(workspace=root, width=320, height=180, fps=30, crf=30, preset="ultrafast", image_mode=mode,
                                    motion_enabled=False, verify_sync_samples=1)
                final = Renderer(settings).render(paths, timeline, canonical, force=True)
                self.assertEqual(validate_output(final, timeline, settings)["frames"], 30)


if __name__ == "__main__": unittest.main()
