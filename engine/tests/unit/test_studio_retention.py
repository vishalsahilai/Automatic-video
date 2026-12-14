import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock
from money_atlas.config import Settings
from money_atlas.pipeline import Pipeline


class RetentionTests(unittest.TestCase):
    def test_upload_keeps_originals_even_with_legacy_delete_flag(self):
        with tempfile.TemporaryDirectory() as directory:
            pipeline = Pipeline(Settings(workspace=Path(directory), delete_local_after_upload=True), "Video_001")
            script = pipeline.paths.input / "script.txt"; script.write_text("Approved script")
            image = pipeline.paths.input / "original.png"; image.write_bytes(b"original-image")
            final = pipeline.paths.render / "Video_001_final.mp4"; final.write_bytes(b"output")
            drive = Mock(); drive.upload_completed_project.return_value = {"video": "v", "script": "s"}
            pipeline.drive = Mock(return_value=drive)
            pipeline.delete_local_project = Mock()
            self.assertEqual(pipeline.upload(), ["v", "s"])
            pipeline.delete_local_project.assert_not_called()
            self.assertEqual(image.read_bytes(), b"original-image")
            self.assertTrue(final.exists())

    def test_run_retains_project_after_upload(self):
        with tempfile.TemporaryDirectory() as directory:
            pipeline = Pipeline(Settings(workspace=Path(directory), delete_local_after_upload=True), "Video_001")
            final = pipeline.paths.render / "Video_001_final.mp4"; final.write_bytes(b"output")
            pipeline._input_assets_available = Mock(return_value=True)
            for method in ("validate", "transcribe", "align", "timeline", "verify", "notify_success", "upload"):
                setattr(pipeline, method, Mock())
            pipeline.render = Mock(return_value=final)
            pipeline.media.probe = Mock(return_value=Mock(duration=1))
            pipeline.delete_local_project = Mock()
            self.assertEqual(pipeline.run(), final)
            pipeline.delete_local_project.assert_not_called()
            self.assertTrue(final.exists())
