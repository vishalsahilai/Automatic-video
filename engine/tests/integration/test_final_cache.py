import importlib.util
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from money_atlas.config import Settings
from money_atlas.media import FFmpeg
from money_atlas.models import ProjectPaths
from money_atlas.rendering import Renderer
from money_atlas.timing import load_timeline


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "FFmpeg required")
class FinalCacheTests(unittest.TestCase):
    def test_reuses_final_and_invalidates_changed_image(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            script=Path(__file__).resolve().parents[2]/"scripts/make_fixture_project.py"
            spec=importlib.util.spec_from_file_location("fixture",script)
            fixture=importlib.util.module_from_spec(spec);spec.loader.exec_module(fixture)
            project=fixture.make(root)
            paths=ProjectPaths("MA_FIXTURE_001",project);paths.ensure()
            settings=Settings(workspace=root,width=640,height=360,preset="ultrafast",crf=28,motion_enabled=False)
            audio=FFmpeg().prepare_canonical_audio(paths.input/"audio.wav",paths.transcription/"canonical.wav")
            timeline=load_timeline(paths.timing/"timeline.json")
            renderer=Renderer(settings)
            final=renderer.render(paths,timeline,audio)
            previous=final.stat().st_mtime_ns
            renderer.render(paths,timeline,audio)
            self.assertEqual(final.stat().st_mtime_ns,previous)
            subprocess.run(["ffmpeg","-y","-v","error","-f","lavfi","-i","color=c=purple:s=640x360:d=0.04","-frames:v","1",str(paths.input/"images/L001.png")],check=True)
            renderer.render(paths,timeline,audio)
            self.assertNotEqual(final.stat().st_mtime_ns,previous)
