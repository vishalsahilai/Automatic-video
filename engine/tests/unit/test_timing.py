import tempfile
import unittest
from pathlib import Path

from money_atlas.models import AlignedLine, ScriptLine
from money_atlas.timing import build_timeline, validate_timeline


class TimelineTests(unittest.TestCase):
    def test_frame_quantization_is_gap_free(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); images = {}
            aligned = []
            boundaries = [(0.02, .43), (.51, 1.19), (1.22, 2.01)]
            for index, (start, end) in enumerate(boundaries, 1):
                image = root / f"L{index:03d}.png"; image.touch(); images[index] = image
                aligned.append(AlignedLine(ScriptLine(index, f"line {index}", index), start, end, 1, ["line"], [], []))
            timeline = build_timeline("P", aligned, images, 2.37, 30, root)
            validate_timeline(timeline)
            self.assertEqual(timeline.total_frames, 71)
            for left, right in zip(timeline.entries, timeline.entries[1:]): self.assertEqual(left.end_frame, right.start_frame)

    def test_black_lead_and_tail_are_explicit_and_gap_free(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); image = root / "L001.png"; image.touch()
            aligned = [AlignedLine(ScriptLine(1, "hello", 1), .5, 1.0, 1, ["hello"], [], [])]
            timeline = build_timeline("P", aligned, {1: image}, 1.5, 30, root, "black", "black")
            self.assertEqual([e.line_id for e in timeline.entries], ["__LEAD_IN__", "L001", "__TAIL__"])
            validate_timeline(timeline)


if __name__ == "__main__": unittest.main()
