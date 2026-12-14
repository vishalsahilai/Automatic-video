import tempfile
import unittest
from pathlib import Path

from money_atlas.captions import create_ass, wrap_caption
from money_atlas.models import Timeline, TimelineEntry
from money_atlas.rendering import motion_for


class RenderHelperTests(unittest.TestCase):
    def test_motion_is_deterministic_and_short_is_subtle(self):
        first = motion_for("P", "L001", 9, 30, .35, "seed")
        second = motion_for("P", "L001", 9, 30, .35, "seed")
        long = motion_for("P", "L001", 300, 30, .35, "seed")
        self.assertEqual(first, second)
        self.assertLessEqual(abs(first.zoom_end - first.zoom_start), abs(long.zoom_end - long.zoom_start))

    def test_ass_uses_approved_text_and_timing(self):
        timeline = Timeline(1, "P", 30, 1.0, 30, [TimelineEntry("L001", "images/L001.png", "Exact approved caption text", 0, 1, 0, 30, 1)])
        with tempfile.TemporaryDirectory() as temp:
            path = create_ass(Path(temp) / "captions.ass", timeline, width=1920, height=1080, font="Arial", font_size=54,
                              color="&H00FFFFFF", outline_color="&H00000000", outline=3, shadow=1, position="bottom",
                              margin_v=70, max_chars=12, max_rows=2)
            text = path.read_text(encoding="utf-8-sig")
            self.assertIn("Exact approved", text); self.assertIn("0:00:00.00,0:00:01.00", text)


if __name__ == "__main__": unittest.main()

