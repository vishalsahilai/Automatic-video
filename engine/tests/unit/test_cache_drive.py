import tempfile
import unittest
from pathlib import Path

from money_atlas.drive import DriveClient
from money_atlas.transcription import transcription_fingerprint
from money_atlas.util import fingerprint, sha256_file


class CacheDriveTests(unittest.TestCase):
    def test_fingerprints_change_with_content_and_model(self):
        with tempfile.TemporaryDirectory() as temp:
            audio = Path(temp) / "a.wav"; audio.write_bytes(b"one")
            first = transcription_fingerprint(audio, "small.en", "cpu", "int8", True, "en")
            second = transcription_fingerprint(audio, "medium.en", "cpu", "int8", True, "en")
            audio.write_bytes(b"two"); third = transcription_fingerprint(audio, "small.en", "cpu", "int8", True, "en")
            self.assertEqual(len({first, second, third}), 3)

    def test_drive_retry_recovers_from_transient_os_error(self):
        client = DriveClient(Path("credentials.json"), Path("token.json"), "root")
        attempts = {"count": 0}
        def operation():
            attempts["count"] += 1
            if attempts["count"] == 1: raise OSError("temporary")
            return "ok"
        # Avoid importing optional Google packages in this isolated unit test.
        import money_atlas.drive as drive_module
        original = drive_module._imports
        class DummyHttpError(Exception): pass
        drive_module._imports = lambda: (None, None, None, None, None, None, DummyHttpError)
        try: self.assertEqual(client._retry(operation, "test", attempts=2), "ok")
        finally: drive_module._imports = original


if __name__ == "__main__": unittest.main()

