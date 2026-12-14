from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .util import read_json, write_json


class StateStore:
    def __init__(self, path: Path): self.path = path

    def load(self) -> dict[str, Any]:
        return read_json(self.path) if self.path.exists() else {"schema_version": 1, "stages": {}}

    def update(self, stage: str, **values: Any) -> None:
        state = self.load(); state["stages"][stage] = {"completed_at": datetime.now(timezone.utc).isoformat(), **values}; write_json(self.path, state)

    def clear(self) -> None:
        if self.path.exists(): self.path.unlink()

