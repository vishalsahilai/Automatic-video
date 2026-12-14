import tempfile
import unittest
from pathlib import Path

from money_atlas.alignment import align_script, write_alignment_report
from money_atlas.models import ScriptLine, WordTiming


class AlignmentTests(unittest.TestCase):
    def test_expansion_insertions_and_deletion(self):
        lines = [ScriptLine(1, "You’re getting a 10% raise", 1), ScriptLine(2, "the cost of housing", 2)]
        observed = "you are getting a ten percent raise extra the cost housing".split()
        words = [WordTiming(word, i * .2, (i + 1) * .2) for i, word in enumerate(observed)]
        aligned, coverage, extras = align_script(lines, words)
        self.assertGreater(coverage, .85)
        self.assertGreaterEqual(aligned[0].coverage, .99)
        self.assertIn("of", aligned[1].missing_words)
        self.assertIn("extra", extras)

    def test_failure_report_is_actionable(self):
        lines = [ScriptLine(1, "the cost of housing", 27)]
        words = [WordTiming("the", 42.18, 42.4), WordTiming("cost", 42.5, 42.8), WordTiming("housing", 43.7, 44.01)]
        aligned, coverage, extras = align_script(lines, words)
        with tempfile.TemporaryDirectory() as temp:
            report = Path(temp) / "alignment_report.txt"
            problems = write_alignment_report(report, aligned, coverage, extras, min_line=.8, min_seconds=.2, max_seconds=30)
            text = report.read_text()
            self.assertTrue(problems); self.assertIn("L001", text); self.assertIn("missing: of", text); self.assertIn("00:00:42", text)


if __name__ == "__main__": unittest.main()

