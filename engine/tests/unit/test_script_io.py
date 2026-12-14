import tempfile
import unittest
from pathlib import Path

from money_atlas.errors import PermanentError
from money_atlas.script_io import parse_lines_text, require_images


class ScriptTests(unittest.TestCase):
    def test_formats_curly_quotes_blank_and_apostrophe(self):
        lines = parse_lines_text('LINE 01: "You\'re ready"  \n\nLINE 002: “It’s working”\n')
        self.assertEqual([x.number for x in lines], [1, 2])
        self.assertEqual(lines[1].text, "It’s working")

    def test_reports_duplicate_gap_empty_and_malformed(self):
        cases = [
            ('LINE 01: "a"\nLINE 01: "b"', "duplicate"),
            ('LINE 01: "a"\nLINE 03: "c"', "missing line numbers"),
            ('LINE 01: ""', "empty approved text"),
            ('LINE 01: "unterminated', "unterminated"),
        ]
        for text, expected in cases:
            with self.subTest(text=text), self.assertRaisesRegex(PermanentError, expected): parse_lines_text(text)

    def test_reports_all_missing_images(self):
        lines = parse_lines_text('\n'.join(f'LINE {i:02d}: "x"' for i in range(1, 6)))
        with tempfile.TemporaryDirectory() as temp:
            with self.assertRaises(PermanentError) as caught: require_images(lines, Path(temp), "L{number:03d}")
            for index in range(1, 6): self.assertIn(f"L{index:03d}", str(caught.exception))


if __name__ == "__main__": unittest.main()

