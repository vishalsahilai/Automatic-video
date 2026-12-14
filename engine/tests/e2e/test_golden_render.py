import importlib.util
import shutil
import tempfile
import unittest
from pathlib import Path

from money_atlas.config import Settings
from money_atlas.media import FFmpeg
from money_atlas.models import ProjectPaths
from money_atlas.rendering import Renderer
from money_atlas.timing import load_timeline
from money_atlas.validation import validate_output, verify_sync


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "FFmpeg required")
class GoldenRenderTests(unittest.TestCase):
    def test_real_seven_image_render_mux_validate_and_sync(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            script = Path(__file__).resolve().parents[2] / "scripts" / "make_fixture_project.py"
            spec = importlib.util.spec_from_file_location("fixture", script); module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
            project = module.make(root)
            paths = ProjectPaths("MA_FIXTURE_001", project); paths.ensure()
            settings = Settings(workspace=root, width=640, height=360, fps=30, crf=28, preset="ultrafast",
                                chunk_size=3, motion_enabled=True, motion_intensity=.08, verify_sync_samples=7,
                                verify_ssim_threshold=.20, duration_tolerance_seconds=.15)
            canonical = FFmpeg().prepare_canonical_audio(paths.input / "audio.wav", paths.transcription / "canonical.wav")
            timeline = load_timeline(paths.timing / "timeline.json")
            final = Renderer(settings).render(paths, timeline, canonical)
            result = validate_output(final, timeline, settings); sync = verify_sync(paths, final, timeline, settings)
            self.assertEqual(result["frames"], 210); self.assertEqual(sync["samples"], 7); self.assertTrue(final.exists())


if __name__ == "__main__": unittest.main()

