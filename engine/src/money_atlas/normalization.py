from __future__ import annotations

import re
import unicodedata

_ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"]
_TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]
_ORDINALS = {1: "first", 2: "second", 3: "third", 4: "fourth", 5: "fifth", 6: "sixth", 7: "seventh", 8: "eighth", 9: "ninth", 10: "tenth", 11: "eleventh", 12: "twelfth", 13: "thirteenth", 14: "fourteenth", 15: "fifteenth", 16: "sixteenth", 17: "seventeenth", 18: "eighteenth", 19: "nineteenth", 20: "twentieth", 30: "thirtieth", 40: "fortieth", 50: "fiftieth", 60: "sixtieth", 70: "seventieth", 80: "eightieth", 90: "ninetieth"}
_CONTRACTIONS = {
    "you're": "you are", "youre": "you are", "don't": "do not", "dont": "do not",
    "doesn't": "does not", "didn't": "did not", "can't": "can not", "cant": "can not",
    "cannot": "can not", "won't": "will not", "wont": "will not", "isn't": "is not",
    "isnt": "is not", "aren't": "are not", "arent": "are not", "wasn't": "was not",
    "weren't": "were not", "i'm": "i am", "im": "i am", "it's": "it is", "its": "it is",
    "that's": "that is", "whats": "what is", "what's": "what is", "we're": "we are",
    "they're": "they are", "i've": "i have", "we've": "we have", "they've": "they have",
    "i'll": "i will", "you'll": "you will", "we'll": "we will", "they'll": "they will",
    "i'd": "i would", "you'd": "you would", "he's": "he is", "she's": "she is",
}


def integer_words(number: int) -> str:
    if number < 0: return "minus " + integer_words(-number)
    if number < 20: return _ONES[number]
    if number < 100: return _TENS[number // 10] + ((" " + _ONES[number % 10]) if number % 10 else "")
    if number < 1000: return _ONES[number // 100] + " hundred" + ((" " + integer_words(number % 100)) if number % 100 else "")
    for value, name in ((1_000_000_000, "billion"), (1_000_000, "million"), (1000, "thousand")):
        if number >= value:
            return integer_words(number // value) + " " + name + ((" " + integer_words(number % value)) if number % value else "")
    return " ".join(_ONES[int(ch)] for ch in str(number))


def ordinal_words(number: int) -> str:
    if number in _ORDINALS: return _ORDINALS[number]
    if number < 100:
        return _TENS[number // 10] + " " + _ORDINALS[number % 10]
    cardinal = integer_words(number)
    replacements = {"one": "first", "two": "second", "three": "third", "five": "fifth", "eight": "eighth", "nine": "ninth", "twelve": "twelfth"}
    parts = cardinal.split()
    parts[-1] = replacements.get(parts[-1], parts[-1] + "th")
    return " ".join(parts)


def _expand_number(token: str) -> str:
    percent = token.endswith("%")
    currency = token.startswith("$")
    cleaned = token.strip("$%").replace(",", "")
    ordinal = re.fullmatch(r"(\d+)(st|nd|rd|th)", cleaned, re.I)
    if ordinal:
        return ordinal_words(int(ordinal.group(1)))
    if re.fullmatch(r"\d+\.\d+", cleaned):
        whole, decimal = cleaned.split(".")
        value = integer_words(int(whole)) + " point " + " ".join(_ONES[int(d)] for d in decimal)
    elif cleaned.isdigit():
        value = integer_words(int(cleaned))
    else:
        return token
    if currency:
        value += " dollar" if cleaned in {"1", "1.0", "1.00"} else " dollars"
    if percent: value += " percent"
    return value


def normalize_text(text: str) -> list[str]:
    value = unicodedata.normalize("NFKC", text).lower()
    value = value.replace("’", "'").replace("‘", "'").replace("–", "-").replace("—", "-")
    for contraction in sorted(_CONTRACTIONS, key=len, reverse=True):
        value = re.sub(rf"(?<!\w){re.escape(contraction)}(?!\w)", _CONTRACTIONS[contraction], value)
    value = re.sub(r"(?<=\w)-(?=\w)", " ", value)
    tokens = re.findall(r"\$?\d[\d,]*(?:\.\d+)?(?:%|st|nd|rd|th)?|[a-z]+", value)
    expanded: list[str] = []
    for token in tokens:
        expanded.extend(_expand_number(token).split())
    return expanded

