import unittest

from money_atlas.normalization import integer_words, normalize_text


class NormalizationTests(unittest.TestCase):
    def test_numbers_currency_percent_decimal_ordinal(self):
        self.assertEqual(normalize_text("10%"), ["ten", "percent"])
        self.assertEqual(normalize_text("$50,000"), ["fifty", "thousand", "dollars"])
        self.assertEqual(normalize_text("2026"), ["two", "thousand", "twenty", "six"])
        self.assertEqual(normalize_text("3.5"), ["three", "point", "five"])
        self.assertEqual(normalize_text("1st"), ["first"])

    def test_contractions_hyphens_unicode(self):
        self.assertEqual(normalize_text("You're fast-forward—don't stop."), ["you", "are", "fast", "forward", "do", "not", "stop"])

    def test_large_number(self):
        self.assertEqual(integer_words(1_250_000), "one million two hundred fifty thousand")


if __name__ == "__main__": unittest.main()

