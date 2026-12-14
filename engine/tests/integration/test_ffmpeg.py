import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from money_atlas.media import FFmpeg


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "FFmpeg required")
class FFmpegIntegrationTests(unittest.TestCase):
    def test_probe_and_canonical_audio(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); source = root / "source.wav"; canonical = root / "canonical.wav"
            subprocess.run(["ffmpeg", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=0.5:sample_rate=48000", str(source)], check=True, capture_output=True)
            media = FFmpeg(); media.prepare_canonical_audio(source, canonical)
            info = media.probe(canonical)
            self.assertEqual(len(info.audio), 1); self.assertAlmostEqual(info.duration, .5, places=2)


if __name__ == "__main__": unittest.main()

