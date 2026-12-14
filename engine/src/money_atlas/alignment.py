from __future__ import annotations

from dataclasses import dataclass
from difflib import SequenceMatcher
from pathlib import Path

from .errors import PermanentError
from .models import AlignedLine, ScriptLine, WordTiming
from .normalization import normalize_text


@dataclass(frozen=True)
class _Expected:
    word: str
    line_index: int


@dataclass(frozen=True)
class _Observed:
    word: str
    timing: WordTiming


def _similarity(a: str, b: str) -> float:
    return SequenceMatcher(None, a, b).ratio()


def align_sequences(expected: list[str], observed: list[str]) -> list[tuple[int | None, int | None, float]]:
    n, m = len(expected), len(observed)
    gap = -1.0
    # Proportional banding keeps documentary-length alignment memory bounded.
    band = max(120, abs(n - m) + 80, int(max(n, m) * .08))
    width = 2 * band + 1
    trace = bytearray((n + 1) * width)
    centers = [round(i * m / max(1, n)) for i in range(n + 1)]
    def trace_set(i: int, j: int, direction: int) -> None:
        local = j - (centers[i] - band)
        if 0 <= local < width: trace[i * width + local] = direction + 1
    def trace_get(i: int, j: int) -> int:
        local = j - (centers[i] - band)
        return trace[i * width + local] - 1 if 0 <= local < width else -1
    previous = {j: j * gap for j in range(0, min(m, band) + 1)}
    for j in range(1, min(m, band) + 1): trace_set(0, j, 2)
    for i in range(1, n + 1):
        center = centers[i]; start, stop = max(0, center - band), min(m, center + band)
        current: dict[int, float] = {}
        for j in range(start, stop + 1):
            if j == 0:
                current[j] = i * gap; trace_set(i, j, 1); continue
            sim = _similarity(expected[i - 1], observed[j - 1])
            diagonal = previous.get(j - 1, float("-inf")) + (2.0 if sim == 1 else (0.7 if sim >= 0.78 else -1.2))
            choices = (diagonal, previous.get(j, float("-inf")) + gap, current.get(j - 1, float("-inf")) + gap)
            best = max(range(3), key=lambda index: choices[index])
            current[j] = choices[best]; trace_set(i, j, best)
        previous = current
    if m not in previous:
        raise PermanentError("Alignment band was exhausted", f"Script has {n} normalized words and transcript has {m}.",
                             "Check that the narration matches lines.txt or use a more accurate Whisper model.")
    result: list[tuple[int | None, int | None, float]] = []
    i, j = n, m
    while i or j:
        direction = trace_get(i, j)
        if direction < 0:
            raise PermanentError("Alignment traceback left its safety band", f"Near script word {i}, transcript word {j}.",
                                 "Check for a large missing narration section or use a more accurate transcription model.")
        if i and j and direction == 0:
            result.append((i - 1, j - 1, _similarity(expected[i - 1], observed[j - 1]))); i -= 1; j -= 1
        elif i and (not j or direction == 1): result.append((i - 1, None, 0.0)); i -= 1
        else: result.append((None, j - 1, 0.0)); j -= 1
    result.reverse()
    return result


def align_script(lines: list[ScriptLine], words: list[WordTiming]) -> tuple[list[AlignedLine], float, list[str]]:
    expected = [_Expected(word, index) for index, line in enumerate(lines) for word in normalize_text(line.text)]
    observed = [_Observed(norm, timing) for timing in words for norm in normalize_text(timing.word)]
    if not expected or not observed:
        raise PermanentError("Alignment has no words", "The script or transcription normalizes to an empty sequence.", "Check lines.txt and narration audio.")
    pairs = align_sequences([e.word for e in expected], [o.word for o in observed])
    per_line: list[list[tuple[_Expected, _Observed | None, float]]] = [[] for _ in lines]
    extra = []
    last_observed = -1
    for expected_index, observed_index, quality in pairs:
        if observed_index is not None:
            if observed_index < last_observed:
                raise PermanentError("Alignment is not monotonic", "Observed word order moved backwards.", "Report this internal alignment error.")
            last_observed = observed_index
        if expected_index is not None:
            item = expected[expected_index]
            per_line[item.line_index].append((item, observed[observed_index] if observed_index is not None else None, quality))
        elif observed_index is not None:
            extra.append(observed[observed_index].word)
    aligned: list[AlignedLine] = []
    total_matched = 0
    for index, items in enumerate(per_line):
        good = [(item, obs, quality) for item, obs, quality in items if obs is not None and quality >= 0.70]
        timings = [obs.timing for _, obs, _ in good if obs is not None]
        missing = [item.word for item, obs, quality in items if obs is None or quality < 0.70]
        substitutions = [(item.word, obs.word) for item, obs, quality in items if obs is not None and quality < 0.70]
        coverage = len(good) / max(1, len(items)); total_matched += len(good)
        start = min((timing.start for timing in timings), default=-1.0)
        end = max((timing.end for timing in timings), default=-1.0)
        aligned.append(AlignedLine(lines[index], start, end, coverage,
                                   [obs.word for _, obs, _ in good if obs is not None], missing, substitutions))
    # Missing whole lines receive boundaries interpolated only for reporting/timeline safety; coverage remains zero.
    for index, item in enumerate(aligned):
        if item.start >= 0: continue
        previous = next((a for a in reversed(aligned[:index]) if a.end >= 0), None)
        following = next((a for a in aligned[index + 1:] if a.start >= 0), None)
        item.start = previous.end if previous else 0.0
        item.end = following.start if following else item.start
    global_coverage = total_matched / len(expected)
    return aligned, global_coverage, extra


def format_time(seconds: float) -> str:
    seconds = max(0, seconds); minutes, sec = divmod(seconds, 60); hours, minutes = divmod(int(minutes), 60)
    return f"{hours:02d}:{minutes:02d}:{sec:06.3f}"


def write_alignment_report(path: Path, aligned: list[AlignedLine], global_coverage: float, extras: list[str],
                           *, min_line: float, min_seconds: float, max_seconds: float) -> list[str]:
    problems: list[str] = []
    blocks = [f"MONEY ATLAS ALIGNMENT REPORT\nGlobal coverage: {global_coverage:.1%}\nExtra transcript words: {' '.join(extras[:100]) or '(none)'}\n"]
    for item in aligned:
        duration = item.end - item.start
        line_problems = []
        if item.coverage < min_line: line_problems.append(f"coverage below {min_line:.0%}")
        if item.missing_words: line_problems.append("missing: " + ", ".join(item.missing_words))
        if item.substitutions: line_problems.append("substitutions: " + ", ".join(f"{a}->{b}" for a, b in item.substitutions))
        if duration < min_seconds: line_problems.append(f"suspiciously short interval ({duration:.3f}s)")
        if duration > max_seconds: line_problems.append(f"suspiciously long interval ({duration:.3f}s)")
        if line_problems: problems.append(f"{item.line.line_id}: " + "; ".join(line_problems))
        blocks.append(f"{item.line.line_id}\nExpected:\n\"{item.line.text}\"\n\nMatched:\n\"{' '.join(item.matched_words)}\"\n\nCoverage:\n{item.coverage:.1%}\n\nProblem:\n{'; '.join(line_problems) or 'None'}\n\nStart:\n{format_time(item.start)}\n\nEnd:\n{format_time(item.end)}\n")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(blocks), encoding="utf-8")
    return problems
