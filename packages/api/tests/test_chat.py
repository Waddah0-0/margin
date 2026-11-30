"""Tests for Data Chat (POST /runs/{run_id}/chat): DuckDB queries, charts, and SQL safety."""

from __future__ import annotations

import time
from pathlib import Path

import pytest
from data_storyteller import DataStorytellerAgent
from fastapi.testclient import TestClient
from margin_api.app import create_app
from margin_api.chat import validate_readonly_sql
from margin_api.settings import ApiSettings
from margin_core import AgentRegistry


def _registry() -> AgentRegistry:
    registry = AgentRegistry([])
    registry.register(DataStorytellerAgent)
    return registry


def _wait_done(client: TestClient, run_id: str, timeout: float = 15.0) -> dict[str, object]:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        body: dict[str, object] = client.get(f"/runs/{run_id}").json()
        if body["status"] in {"done", "cancelled"}:
            return body
        time.sleep(0.05)
    raise AssertionError(f"Run {run_id} did not finish within {timeout}s")


@pytest.mark.parametrize(
    "bad_sql",
    [
        "DROP TABLE data",
        "DELETE FROM data",
        "SELECT * FROM data; DROP TABLE data",
        "COPY data TO '/tmp/out.csv'",
        "SELECT * FROM read_csv_auto('/etc/passwd')",
        "ATTACH '/tmp/x.db' AS x",
        "PRAGMA show_tables",
    ],
)
def test_validate_readonly_sql_blocks_unsafe_queries(bad_sql: str) -> None:
    with pytest.raises(ValueError):
        validate_readonly_sql(bad_sql)


def test_validate_readonly_sql_accepts_select_and_with() -> None:
    assert validate_readonly_sql("SELECT COUNT(*) FROM data;") == "SELECT COUNT(*) FROM data"
    assert (
        validate_readonly_sql("```sql\nWITH t AS (SELECT 1 AS a) SELECT * FROM t;\n```")
        == "WITH t AS (SELECT 1 AS a) SELECT * FROM t"
    )


def test_chat_endpoint_queries_cleaned_data_and_hides_personal_columns(tmp_path: Path) -> None:
    csv_file = tmp_path / "orders.csv"
    csv_file.write_text(
        "order_id,customer_name,region,revenue\n"
        "1,Alice Smith,North,100\n"
        "2,Bob Jones,North,250\n"
        "3,Cara Lee,South,150\n"
        "4,Dan Park,West,400\n",
        encoding="utf-8",
    )
    settings = ApiSettings(files_dir=str(tmp_path / "files"))
    app = create_app(registry=_registry(), settings=settings, llm_factory=None)

    with TestClient(app, base_url="http://127.0.0.1") as client:
        created = client.post(
            "/agents/data-storyteller/runs",
            json={"dataset": str(csv_file), "assume_defaults": True},
        )
        assert created.status_code == 202
        run_id = created.json()["run_id"]
        done = _wait_done(client, run_id)
        assert done["status"] == "done"

        # Natural-language question (deterministic fallback without LLM)
        resp = client.post(
            f"/runs/{run_id}/chat",
            json={"message": "Top regions by revenue"},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["sql"] and "GROUP BY" in body["sql"]
        assert body["columns"] == ["region", "revenue"]
        assert body["rows"][0] == ["West", 400]
        assert body["chart"] is not None
        assert body["chart"]["kind"] == "bars"

        # Direct SQL query works and personal columns are excluded from the table
        direct = client.post(
            f"/runs/{run_id}/chat",
            json={"message": "SELECT SUM(revenue) AS total_rev FROM data"},
        )
        assert direct.status_code == 200
        assert direct.json()["rows"] == [[900]]

        # Trying to query a personal column fails cleanly with 422 instead of leaking PII
        pii = client.post(
            f"/runs/{run_id}/chat",
            json={"message": "SELECT customer_name FROM data"},
        )
        assert pii.status_code == 422
