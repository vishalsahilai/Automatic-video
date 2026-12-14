from __future__ import annotations

import io
import tempfile
import unittest
import wave
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from money_atlas.errors import PermanentError
from money_atlas.script_io import TTSChunk
from money_atlas.tts import DeepgramTTS


def wav_bytes(rate: int = 24000) -> bytes:
    target = io.BytesIO()
    with wave.open(target, "wb") as audio:
        audio.setnchannels(1)
        audio.setsampwidth(2)
        audio.setframerate(rate)
        audio.writeframes(b"\x00\x00" * 100)
    return target.getvalue()


class DeepgramTTSTests(unittest.TestCase):
    def client(self, transport, keys=("key-one", "key-two")) -> DeepgramTTS:
        return DeepgramTTS(
            endpoint="https://api.deepgram.com/v2/speak",
            api_keys=keys,
            model="flux-jack-en",
            speed=1.1,
            expressivity=0,
            encoding="linear16",
            container="wav",
            sample_rate=24000,
            retries=1,
            timeout_seconds=10,
            key_rotation_enabled=True,
            transport=transport,
            sleeper=lambda _: None,
        )

    def test_synthesizes_and_reuses_cache(self):
        calls = []

        def transport(url, body, headers, timeout):
            calls.append((url, body, headers, timeout))
            return 200, wav_bytes(), "audio/wav"

        chunk = TTSChunk(1, "Hello world.", "a" * 64)
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            client = self.client(transport)
            first = client.synthesize_chunks(
                [chunk], output_dir=root / "chunks", cache_dir=root / "cache"
            )
            second = client.synthesize_chunks(
                [chunk], output_dir=root / "chunks", cache_dir=root / "cache"
            )

            self.assertEqual(first, second)
            self.assertEqual(len(calls), 1)
            self.assertTrue(first[0].is_file())
            query = parse_qs(urlsplit(calls[0][0]).query)
            self.assertEqual(query["model"], ["flux-jack-en"])
            self.assertEqual(query["container"], ["wav"])
            self.assertNotIn("key-one", calls[0][1].decode("utf-8"))

    def test_rotates_after_unauthorized_key(self):
        used = []

        def transport(url, body, headers, timeout):
            used.append(headers["Authorization"])
            if len(used) == 1:
                return 401, b'{"message":"unauthorized"}', "application/json"
            return 200, wav_bytes(), "audio/wav"

        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            result = self.client(transport).synthesize_chunks(
                [TTSChunk(1, "Hello.", "b" * 64)],
                output_dir=root / "chunks",
                cache_dir=root / "cache",
            )
            self.assertTrue(result[0].is_file())
            self.assertEqual(used, ["Token key-one", "Token key-two"])

    def test_rejects_non_wav_success_response(self):
        def transport(url, body, headers, timeout):
            return 200, b"not audio", "application/octet-stream"

        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            with self.assertRaises(PermanentError):
                self.client(transport).synthesize_chunks(
                    [TTSChunk(1, "Hello.", "c" * 64)],
                    output_dir=root / "chunks",
                    cache_dir=root / "cache",
                )


if __name__ == "__main__":
    unittest.main()
