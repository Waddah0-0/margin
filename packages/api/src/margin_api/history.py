"""SQLite persistence for finished runs so history survives desktop app restarts."""

from __future__ import annotations

import json
import sqlite3
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Any, cast

from margin_core import AgentResult
from margin_core.logging import get_logger

from margin_api.jobs import Run, RunStatus

logger = get_logger("api.history")

_SCHEMA = """
CREATE TABLE IF NOT EXISTS runs (
    run_id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    pool TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT,
    llm_provider TEXT,
    llm_model TEXT,
    input_json TEXT NOT NULL,
    result_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_runs_created_at ON runs(created_at DESC);
"""


def _iso(dt: datetime | None) -> str | None:
    return dt.isoformat() if dt is not None else None


def _parse_dt(value: str | None) -> datetime | None:
    return datetime.fromisoformat(value) if value else None


class RunStore:
    """Thread-safe SQLite store for finished runs."""

    def __init__(self, path: str | Path) -> None:
        self.path = Path(path).resolve()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._conn = sqlite3.connect(str(self.path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        with self._lock:
            self._conn.executescript(_SCHEMA)
            self._conn.commit()

    def save(self, run: Run) -> None:
        """Persist a finished run (done or cancelled)."""
        result_json = run.result.model_dump_json() if run.result is not None else None
        input_json = json.dumps(run.input, default=str)
        with self._lock:
            self._conn.execute(
                """
                INSERT OR REPLACE INTO runs (
                    run_id, agent_id, pool, status, created_at, started_at, finished_at,
                    llm_provider, llm_model, input_json, result_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    run.id,
                    run.agent_id,
                    run.pool,
                    run.status,
                    run.created_at.isoformat(),
                    _iso(run.started_at),
                    _iso(run.finished_at),
                    run.llm_provider,
                    run.llm_model,
                    input_json,
                    result_json,
                ),
            )
            self._conn.commit()

    def delete(self, run_id: str) -> None:
        with self._lock:
            self._conn.execute("DELETE FROM runs WHERE run_id = ?", (run_id,))
            self._conn.commit()

    def load_all(self, limit: int = 500) -> list[Run]:
        """Load the most recent saved runs, skipping any corrupt row."""
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT run_id, agent_id, pool, status, created_at, started_at, finished_at,
                       llm_provider, llm_model, input_json, result_json
                FROM runs
                ORDER BY created_at DESC
                LIMIT ?
                """,
                (max(1, limit),),
            ).fetchall()

        now_mono = time.monotonic()
        loaded: list[Run] = []
        for idx, row in enumerate(rows):
            try:
                created_at = _parse_dt(row["created_at"])
                if created_at is None:
                    continue
                status = cast(RunStatus, row["status"])
                raw_input: Any = json.loads(row["input_json"]) if row["input_json"] else {}
                parsed_input = raw_input if isinstance(raw_input, dict) else {}
                result = (
                    AgentResult.model_validate_json(row["result_json"])
                    if row["result_json"]
                    else None
                )
                run = Run(
                    id=str(row["run_id"]),
                    agent_id=str(row["agent_id"]),
                    pool=str(row["pool"]),
                    input=parsed_input,
                    status=status,
                    created_at=created_at,
                    started_at=_parse_dt(row["started_at"]),
                    finished_at=_parse_dt(row["finished_at"]),
                    result=result,
                    llm_provider=row["llm_provider"],
                    llm_model=row["llm_model"],
                    # preserve recency order for capacity eviction (older rows have smaller values)
                    finished_monotonic=now_mono - idx,
                )
                loaded.append(run)
            except Exception as exc:  # noqa: BLE001
                logger.warning("Skipping unreadable saved run %r: %s", row["run_id"], exc)
        return loaded

    def close(self) -> None:
        with self._lock:
            self._conn.close()
