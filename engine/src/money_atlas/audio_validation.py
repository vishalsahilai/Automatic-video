"""Compare decoded narration with the final mux, beyond stream-presence checks."""
from array import array
from pathlib import Path
import math
import subprocess


def compare_narration(source: Path, final: Path, duration: float, ffmpeg: str = "ffmpeg") -> dict:
    def decode(file, start):
        result = subprocess.run([ffmpeg, "-v", "error", "-ss", str(start), "-i", str(file),
                                 "-t", str(min(1.5, duration - start)), "-vn", "-ac", "1", "-ar", "8000", "-f", "s16le", "pipe:1"],
                                capture_output=True, check=True, timeout=60,
                                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        values = array("h"); values.frombytes(result.stdout)
        if not values:
            raise ValueError(f"Audio decoded to no samples: {file}")
        return values
    samples = []
    for fraction in (.1, .5, .9):
        start = max(0, (duration - min(1.5, duration)) * fraction)
        a, b = decode(source, start), decode(final, start)
        count = min(len(a), len(b))
        best = {"correlation": -1}
        for lag in range(-8, 9):
            first, last = max(0,-lag), min(count,count-lag)
            x, y = a[first:last], b[first+lag:last+lag]
            aa, bb = sum(v*v for v in x), sum(v*v for v in y)
            correlation = sum(v*w for v,w in zip(x,y)) / math.sqrt(aa*bb) if aa and bb else 0
            if correlation > best["correlation"]:
                best = {"correlation": correlation, "source_rms": math.sqrt(aa / max(1,len(x))), "output_rms": math.sqrt(bb / max(1,len(y))), "lag_ms": lag / 8}
        samples.append({"start": start, **best})
    audible = [sample for sample in samples if sample["source_rms"] > 2]
    if not audible or sum(sample["correlation"] >= .85 for sample in audible) < min(2, len(audible)):
        raise ValueError(f"Final audio does not match the intended narration: {samples}")
    return {"source": str(source), "output": str(final), "samples": samples, "passed": True}
