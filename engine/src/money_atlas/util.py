from __future__ import annotations

import hashlib
import json
import subprocess
from pathlib import Path
from typing import Any, Iterable

from .errors import PermanentError, RetryableError


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def fingerprint(*values: Any) -> str:
    packed = json.dumps(values, sort_keys=True, default=str, separators=(",", ":"))
    return hashlib.sha256(packed.encode()).hexdigest()


def write_json(path: Path, value: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(value, indent=2, ensure_ascii=False), encoding="utf-8")
    temporary.replace(path)


def read_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def run_process(args: Iterable[str], *, what: str, retryable: bool = False, cwd: Path | None = None) -> subprocess.CompletedProcess[str]:
    argv = [str(v) for v in args]
    try:
        result = subprocess.run(argv, cwd=cwd, text=True, capture_output=True, check=False,
                                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except FileNotFoundError as exc:
        raise PermanentError(f"{what} could not start", f"Executable '{argv[0]}' was not found.",
                             "Install it and ensure it is on PATH, or configure its full path.") from exc
    except OSError as exc:
        error = RetryableError if retryable else PermanentError
        raise error(f"{what} could not start", str(exc), "Check file permissions, available disk space, and retry.") from exc
    if result.returncode:
        detail = (result.stderr or result.stdout)[-4000:].strip()
        error = RetryableError if retryable else PermanentError
        raise error(f"{what} failed", detail or f"Process exited with code {result.returncode}.",
                    "Review the command diagnostics, input media, configuration, and available disk space.")
    return result

