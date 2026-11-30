"""Tests for persistent run history (SQLite) across API restarts."""

from __future__ import annotations

import time
from pathlib import Path

from echo_agent import EchoAgent
from fastapi.testclient import TestClient
from margin_api.app import create_app
from margin_api.settings import ApiSettings
from margin_core import AgentRegistry


def _registry() -> AgentRegistry:
    registry = AgentRegistry([])
    registry.register(EchoAgent)
    return registry


def _wait_done(client: TestClient, run_id: str, timeout: float = 5.0) -> dict[str, object]:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        body: dict[str, object] = client.get(f"/runs/{run_id}").json()
        if body["status"] in {"done", "cancelled"}:
            return body
        time.sleep(0.02)
    raise AssertionError(f"Run {run_id} did not finish within {timeout}s")


def test_finished_runs_survive_restart(tmp_path: Path) -> None:
    db = tmp_path / "runs.db"
    files = tmp_path / "files"
    settings = ApiSettings(
        files_dir=str(files),
        history_path=str(db),
        result_ttl_s=None,
    )

    with TestClient(
        create_app(registry=_registry(), settings=settings, desktop=True),
        base_url="http://127.0.0.1",
    ) as client:
        health = client.get("/health").json()
        assert health["desktop"] is True
        res = client.post("/agents/echo/runs", json={"message": "remember me"})
        assert res.status_code == 202
        run_id = res.json()["run_id"]
        done = _wait_done(client, run_id)
        assert done["status"] == "done"

    # Restart with a fresh app pointing at the same SQLite DB
    with TestClient(
        create_app(registry=_registry(), settings=settings, desktop=True),
        base_url="http://127.0.0.1",
    ) as client2:
        listed = client2.get("/runs").json()
        assert len(listed) == 1
        assert listed[0]["run_id"] == run_id
        assert listed[0]["agent_id"] == "echo"
        assert listed[0]["input"] == {"message": "remember me"}
        assert listed[0]["result"]["data"] == {
            "echoed": "remember me",
            "length": 11,
            "llm_reply": None,
        }

        fetched = client2.get(f"/runs/{run_id}").json()
        assert fetched["status"] == "done"


def test_ttl_none_keeps_runs_on_sweep_and_max_runs_evicts(tmp_path: Path) -> None:
    db = tmp_path / "runs.db"
    settings = ApiSettings(
        files_dir=str(tmp_path / "files"),
        history_path=str(db),
        result_ttl_s=None,
        max_runs=2,
    )

    with TestClient(
        create_app(registry=_registry(), settings=settings),
        base_url="http://127.0.0.1",
    ) as client:
        ids = []
        for idx in range(3):
            rid = client.post("/agents/echo/runs", json={"message": f"run-{idx}"}).json()["run_id"]
            _wait_done(client, rid)
            ids.append(rid)

        assert client.app.state.manager.sweep() == 0  # type: ignore[attr-defined]
        listed = client.get("/runs").json()
        assert len(listed) == 2
        assert ids[0] not in [r["run_id"] for r in listed]

    # Evicted run stays gone after restart
    with TestClient(
        create_app(registry=_registry(), settings=settings),
        base_url="http://127.0.0.1",
    ) as client2:
        listed2 = client2.get("/runs").json()
        assert len(listed2) == 2
        assert client2.get(f"/runs/{ids[0]}").status_code == 404
