from __future__ import annotations

import argparse
import zipfile
from pathlib import Path

EXCLUDED_NAMES = {".env", "credentials.json", "token.json"}
EXCLUDED_PARTS = {"__pycache__", ".pytest_cache", ".venv", "venv", "dist", "build", ".git"}
EXCLUDED_SUFFIXES = {".pyc", ".pyo", ".log", ".mp4", ".part", ".zip"}


def safe_files(root: Path):
    for path in sorted(root.rglob("*")):
        relative = path.relative_to(root)
        if not path.is_file() or path.name in EXCLUDED_NAMES or any(part in EXCLUDED_PARTS for part in relative.parts): continue
        if path.suffix.lower() in EXCLUDED_SUFFIXES: continue
        if relative.parts and relative.parts[0] == "workspace" and relative.as_posix() != "workspace/.gitkeep": continue
        yield path, relative


def package(root: Path, output: Path) -> Path:
    output.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for path, relative in safe_files(root): archive.write(path, Path(root.name) / relative)
    return output


if __name__ == "__main__":
    parser = argparse.ArgumentParser(); parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1]); parser.add_argument("--output", type=Path, default=Path("money-atlas.zip"))
    args = parser.parse_args(); print(package(args.root.resolve(), args.output.resolve()))

