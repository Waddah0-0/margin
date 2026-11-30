"""Interactive Data Chat over a Data Storyteller run's cleaned table.

Every number is computed in an isolated, read-only in-memory DuckDB table loaded from
the run's cleaned CSV (with personal columns stripped). When a model is configured it
translates questions into SQL, runs the query, and explains the verified result; without
a model it falls back to deterministic DuckDB queries and direct SQL execution.
"""

from __future__ import annotations

import asyncio
import json
import re
from pathlib import Path
from typing import Any, Literal

from margin_core.llm import LLMClient, Message
from margin_core.logging import get_logger
from pydantic import BaseModel, ConfigDict, Field

logger = get_logger("api.chat")

MAX_ROWS = 200
MAX_CHART_POINTS = 24

_FORBIDDEN_SQL = re.compile(
    r"\b(insert|update|delete|drop|alter|create|replace|attach|detach|copy|export|import|"
    r"install|load|pragma|call|set|truncate|vacuum|checkpoint|read_csv|read_csv_auto|"
    r"read_parquet|read_json|read_json_auto|read_text|glob|httpfs)\b",
    re.IGNORECASE,
)


class ChatTurn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=4000)


class ChatRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    message: str = Field(min_length=1, max_length=4000)
    history: list[ChatTurn] = Field(default_factory=list, max_length=20)


class ChatChartPoint(BaseModel):
    label: str
    value: float
    before: float | None = None
    highlight: bool = False


class ChatChart(BaseModel):
    kind: Literal["line", "bars"]
    title: str
    fact_id: str = ""
    format: Literal["number", "percent", "change", "count", "ratio"] = "number"
    unit: str | None = None
    points: list[ChatChartPoint]
    note: str | None = None


class ChatResponse(BaseModel):
    reply: str
    sql: str | None = None
    columns: list[str] = Field(default_factory=list)
    rows: list[list[Any]] = Field(default_factory=list)
    row_count: int = 0
    chart: ChatChart | None = None
    model: str | None = None


class _SQLPlan(BaseModel):
    sql: str | None = Field(
        default=None,
        description=(
            "Read-only DuckDB SELECT query against table `data`, or null if no query needed."
        ),
    )
    chart_kind: Literal["none", "bars", "line"] = Field(
        default="none",
        description="bars for category comparisons, line for time trends, none otherwise.",
    )
    chart_title: str | None = Field(default=None, description="Short chart title when plotted.")
    direct_reply: str | None = Field(default=None, description="Short reply only when sql is null.")


def validate_readonly_sql(sql: str) -> str:
    """Ensure SQL is a single read-only SELECT/WITH statement with no file or DDL ops."""
    cleaned = sql.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:sql)?\s*", "", cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r"\s*```$", "", cleaned)
        cleaned = cleaned.strip()
    cleaned = cleaned.rstrip(";").strip()
    if not cleaned:
        raise ValueError("Empty SQL query.")
    if ";" in cleaned:
        raise ValueError("Only a single SELECT statement is allowed.")
    if not re.match(r"^(select|with)\b", cleaned, re.IGNORECASE):
        raise ValueError("Only read-only SELECT queries are allowed.")
    match = _FORBIDDEN_SQL.search(cleaned)
    if match:
        raise ValueError(f"Disallowed SQL keyword: {match.group(1)}")
    return cleaned


def _q(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _json_cell(value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, bool | int | float | str):
        return value
    if hasattr(value, "isoformat"):
        return value.isoformat()
    return str(value)


def _run_duckdb_query(
    csv_path: Path,
    sql: str,
    personal_cols: set[str],
) -> tuple[list[str], list[list[Any]], int]:
    """Load the cleaned CSV into an isolated in-memory DuckDB table and execute read-only SQL."""
    import duckdb

    safe_sql = validate_readonly_sql(sql)
    con = duckdb.connect(":memory:")
    try:
        con.execute(
            "CREATE TABLE raw_data AS SELECT * FROM read_csv_auto(?, header=true)", [str(csv_path)]
        )
        all_cols = [row[0] for row in con.execute("DESCRIBE raw_data").fetchall()]
        allowed_cols = [c for c in all_cols if c not in personal_cols]
        if not allowed_cols:
            raise ValueError("No non-personal columns are available to query.")
        select_list = ", ".join(_q(c) for c in allowed_cols)
        con.execute(f"CREATE TABLE data AS SELECT {select_list} FROM raw_data")
        con.execute("DROP TABLE raw_data")
        # Lock down external filesystem / network access before running any user/model SQL
        con.execute("SET enable_external_access = false")

        try:
            cursor = con.execute(safe_sql)
            desc = cursor.description or []
            columns = [str(d[0]) for d in desc]
            fetched = cursor.fetchmany(MAX_ROWS + 1)
        except duckdb.Error as exc:
            raise ValueError(f"Query error: {exc}") from exc
        truncated = len(fetched) > MAX_ROWS
        rows = [[_json_cell(cell) for cell in row] for row in fetched[:MAX_ROWS]]
        total = len(rows) + (1 if truncated else 0)
        return columns, rows, total
    finally:
        con.close()


def _build_chart(
    columns: list[str],
    rows: list[list[Any]],
    requested_kind: Literal["none", "bars", "line"],
    title: str | None,
    col_meta: dict[str, dict[str, Any]],
) -> ChatChart | None:
    if len(columns) < 2 or len(rows) < 2 or len(rows) > MAX_CHART_POINTS:
        return None
    label_idx = 0
    value_idx: int | None = None
    for idx in range(1, len(columns)):
        nums = [
            r[idx] for r in rows if isinstance(r[idx], int | float) and not isinstance(r[idx], bool)
        ]
        if len(nums) == len(rows):
            value_idx = idx
            break
    if value_idx is None:
        return None

    points: list[ChatChartPoint] = []
    for row in rows:
        lbl = str(row[label_idx]) if row[label_idx] is not None else "Unknown"
        val = float(row[value_idx])
        points.append(ChatChartPoint(label=lbl, value=val))
    if not points:
        return None

    kind: Literal["line", "bars"]
    if requested_kind in ("line", "bars"):
        kind = requested_kind
    else:
        lbl_col = columns[label_idx].lower()
        looks_time = any(
            k in lbl_col for k in ("date", "month", "week", "year", "quarter", "period", "day")
        )
        kind = "line" if looks_time else "bars"

    if kind == "bars":
        max_v = max(p.value for p in points)
        for p in points:
            if p.value == max_v:
                p.highlight = True
                break

    val_col = columns[value_idx]
    unit = col_meta.get(val_col, {}).get("unit")
    return ChatChart(
        kind=kind,
        title=title or f"{val_col} by {columns[label_idx]}",
        format="number",
        unit=unit if isinstance(unit, str) else None,
        points=points,
    )


def _deterministic_plan(
    question: str,
    columns: list[dict[str, Any]],
    setup: dict[str, Any],
) -> tuple[str | None, Literal["none", "bars", "line"], str | None]:
    """Fallback SQL planner when no LLM is configured or reachable."""
    q_low = question.strip().lower()
    usable = [c for c in columns if not c.get("personal")]
    if not usable:
        return None, "none", None

    # Direct SQL passthrough
    if re.match(r"^(select|with)\b", q_low):
        return question.strip(), "bars", "Query result"

    measures = [c for c in usable if c.get("role") == "measure"]
    categories = [c for c in usable if c.get("role") == "category"]
    dates = [c for c in usable if c.get("role") == "time"]
    north = setup.get("north_star")
    main_measure = next(
        (c for c in measures if c["name"] == north), measures[0] if measures else None
    )
    main_date = next(
        (c for c in dates if c["name"] == setup.get("primary_date")), dates[0] if dates else None
    )

    # Match columns mentioned in the prompt
    mentioned_m = next((c for c in measures if c["name"].lower() in q_low), main_measure)
    mentioned_cat = next(
        (c for c in categories if c["name"].lower() in q_low), categories[0] if categories else None
    )

    if any(w in q_low for w in ("missing", "null", "empty", "blank")):
        parts = [
            f"SELECT '{c['name'].replace(chr(39), chr(39) * 2)}' AS column_name, "
            f"SUM(CASE WHEN {_q(c['name'])} IS NULL THEN 1 ELSE 0 END) AS missing_rows FROM data"
            for c in usable[:20]
        ]
        sql = "SELECT * FROM (" + " UNION ALL ".join(parts) + ") t ORDER BY missing_rows DESC"
        return sql, "bars", "Missing values by column"

    if (
        any(w in q_low for w in ("trend", "over time", "monthly", "by month", "timeline"))
        and main_date
    ):
        dc = _q(main_date["name"])
        period_expr = f"strftime(TRY_CAST({dc} AS DATE), '%Y-%m')"
        if mentioned_m:
            agg = "AVG" if mentioned_m.get("aggregation") == "average" else "SUM"
            mc = _q(mentioned_m["name"])
            sql = (
                f"SELECT {period_expr} AS period, {agg}({mc}) AS {_q(mentioned_m['name'])} "
                f"FROM data WHERE TRY_CAST({dc} AS DATE) IS NOT NULL "
                "GROUP BY 1 ORDER BY 1"
            )
            return sql, "line", f"{mentioned_m['name']} over time"
        sql = (
            f"SELECT {period_expr} AS period, COUNT(*) AS rows "
            f"FROM data WHERE TRY_CAST({dc} AS DATE) IS NOT NULL GROUP BY 1 ORDER BY 1"
        )
        return sql, "line", "Rows over time"

    if mentioned_cat and (
        any(
            w in q_low
            for w in (
                "top",
                "by ",
                "compare",
                "breakdown",
                "highest",
                "lowest",
                "group",
                "category",
            )
        )
        or mentioned_m
    ):
        cc = _q(mentioned_cat["name"])
        limit_match = re.search(r"\btop\s+(\d{1,2})\b", q_low)
        limit = int(limit_match.group(1)) if limit_match else 10
        order = (
            "ASC" if any(w in q_low for w in ("lowest", "bottom", "smallest", "worst")) else "DESC"
        )
        if mentioned_m:
            agg = (
                "AVG"
                if (
                    "average" in q_low
                    or "mean" in q_low
                    or mentioned_m.get("aggregation") == "average"
                )
                else "SUM"
            )
            mc = _q(mentioned_m["name"])
            cat_alias = _q(mentioned_cat["name"])
            sql = (
                f"SELECT COALESCE(CAST({cc} AS VARCHAR), 'Unknown') AS {cat_alias}, "
                f"{agg}({mc}) AS {_q(mentioned_m['name'])} "
                f"FROM data GROUP BY 1 ORDER BY 2 {order} LIMIT {limit}"
            )
            return sql, "bars", f"{mentioned_m['name']} by {mentioned_cat['name']}"
        sql = (
            f"SELECT COALESCE(CAST({cc} AS VARCHAR), 'Unknown') AS {_q(mentioned_cat['name'])}, "
            f"COUNT(*) AS rows FROM data GROUP BY 1 ORDER BY 2 {order} LIMIT {limit}"
        )
        return sql, "bars", f"Rows by {mentioned_cat['name']}"

    if mentioned_m:
        mc = _q(mentioned_m["name"])
        sql = (
            f"SELECT COUNT(*) AS rows, SUM({mc}) AS total, AVG({mc}) AS average, "
            f"MIN({mc}) AS minimum, MAX({mc}) AS maximum FROM data"
        )
        return sql, "none", None

    return "SELECT * FROM data LIMIT 15", "none", None


def _format_fallback_reply(columns: list[str], rows: list[list[Any]], total: int) -> str:
    if not rows:
        return "The query returned no matching rows."
    if len(rows) == 1:
        pairs = ", ".join(f"{col}: {val}" for col, val in zip(columns, rows[0], strict=True))
        return f"Computed directly from the cleaned data: {pairs}."
    preview = []
    for row in rows[:5]:
        if len(row) >= 2:
            preview.append(f"{row[0]} ({row[1]})")
        else:
            preview.append(str(row[0]))
    extra = f" Showing {len(rows)} rows." if total > 5 else ""
    return f"Top results from the cleaned data: {', '.join(preview)}.{extra}"


def _schema_summary(columns: list[dict[str, Any]], setup: dict[str, Any], source_file: str) -> str:
    lines = [f"Dataset: {source_file} (DuckDB table name: data)"]
    if setup.get("north_star"):
        lines.append(f"Main metric: {setup['north_star']}")
    if setup.get("primary_date"):
        lines.append(f"Primary date: {setup['primary_date']}")
    lines.append("Columns (non-personal):")
    for c in columns:
        if c.get("personal"):
            continue
        examples = ", ".join(str(x) for x in (c.get("examples") or [])[:4])
        lines.append(
            f"- {c['name']} (type={c.get('type')}, role={c.get('role')}, "
            f"agg={c.get('aggregation')}, missing={c.get('missing', 0)}, "
            f"distinct={c.get('distinct', 0)}"
            + (f", examples=[{examples}]" if examples else "")
            + ")"
        )
    return "\n".join(lines)


async def answer_data_question(
    *,
    csv_path: Path,
    run_data: dict[str, Any],
    request: ChatRequest,
    llm: LLMClient | None,
) -> ChatResponse:
    """Answer a user's follow-up question against a Data Storyteller run's cleaned CSV."""
    raw_cols = run_data.get("columns") or []
    columns_meta = [c for c in raw_cols if isinstance(c, dict)]
    col_by_name = {str(c["name"]): c for c in columns_meta if "name" in c}
    personal_cols = {str(c["name"]) for c in columns_meta if c.get("personal") and "name" in c}
    raw_setup = run_data.get("setup")
    setup: dict[str, Any] = raw_setup if isinstance(raw_setup, dict) else {}
    source_file = str((run_data.get("source") or {}).get("file") or csv_path.name)

    # Direct SQL shortcut (works with or without an LLM)
    if re.match(r"^\s*(select|with)\b", request.message, re.IGNORECASE):
        cols, rows, total = await asyncio.to_thread(
            _run_duckdb_query, csv_path, request.message, personal_cols
        )
        chart = _build_chart(cols, rows, "bars", "Query result", col_by_name)
        return ChatResponse(
            reply=_format_fallback_reply(cols, rows, total),
            sql=validate_readonly_sql(request.message),
            columns=cols,
            rows=rows,
            row_count=total,
            chart=chart,
            model=None,
        )

    # Model-assisted path: plan SQL -> execute in DuckDB -> explain verified rows
    if llm is not None:
        schema_txt = _schema_summary(columns_meta, setup, source_file)
        history_msgs = [Message(role=t.role, content=t.content) for t in request.history[-8:]]
        plan_system = (
            "You translate questions about a dataset into a single read-only DuckDB SELECT query "
            "against table `data`. Quote column names with double quotes when they contain spaces "
            "or special characters. Never invent numbers. Use LIMIT 20 for rankings. Choose "
            "chart_kind='bars' for grouped comparisons, 'line' for time series, or 'none'."
        )
        plan_messages = [
            *history_msgs,
            Message(role="user", content=f"{schema_txt}\n\nQuestion: {request.message}"),
        ]
        try:
            plan = await llm.complete_structured(
                _SQLPlan, plan_messages, system=plan_system, max_tokens=600, temperature=0.1
            )
            if not plan.sql:
                return ChatResponse(
                    reply=plan.direct_reply or "I need a specific metric or column to query.",
                    model=llm.model,
                )
            sql = plan.sql
            try:
                cols, rows, total = await asyncio.to_thread(
                    _run_duckdb_query, csv_path, sql, personal_cols
                )
            except Exception as sql_exc:  # noqa: BLE001 - single repair attempt
                repair_messages = [
                    *plan_messages,
                    Message(role="assistant", content=plan.model_dump_json()),
                    Message(
                        role="user",
                        content=f"DuckDB returned an error for that SQL: {sql_exc}. "
                        "Fix the SQL query against table `data`.",
                    ),
                ]
                plan = await llm.complete_structured(
                    _SQLPlan, repair_messages, system=plan_system, max_tokens=600, temperature=0.0
                )
                if not plan.sql:
                    raise sql_exc
                sql = plan.sql
                cols, rows, total = await asyncio.to_thread(
                    _run_duckdb_query, csv_path, sql, personal_cols
                )

            safe_sql = validate_readonly_sql(sql)
            chart = _build_chart(cols, rows, plan.chart_kind, plan.chart_title, col_by_name)
            preview_payload = json.dumps(
                {"columns": cols, "rows": rows[:30], "total_rows": total}, default=str
            )
            answer_resp = await llm.complete(
                [
                    Message(
                        role="user",
                        content=(
                            f"Question: {request.message}\n"
                            f"Verified DuckDB query: {safe_sql}\n"
                            f"Computed results: {preview_payload}\n\n"
                            "Write a concise, plain-English answer (2–4 sentences) citing ONLY "
                            "numbers present in the computed results above."
                        ),
                    )
                ],
                system=(
                    "You explain verified SQL query results concisely in plain English. "
                    "Never invent numbers."
                ),
                max_tokens=400,
                temperature=0.2,
            )
            return ChatResponse(
                reply=answer_resp.text.strip() or _format_fallback_reply(cols, rows, total),
                sql=safe_sql,
                columns=cols,
                rows=rows,
                row_count=total,
                chart=chart,
                model=llm.model,
            )
        except Exception as exc:  # noqa: BLE001 - fall back cleanly to deterministic DuckDB
            logger.warning("Data chat LLM path failed, using deterministic fallback: %s", exc)

    # Deterministic fallback when no LLM is configured or LLM failed
    fallback_sql, chart_kind, chart_title = _deterministic_plan(
        request.message, columns_meta, setup
    )
    if not fallback_sql:
        return ChatResponse(
            reply="No queryable columns were found in this run's cleaned data.",
            model=None,
        )
    cols, rows, total = await asyncio.to_thread(
        _run_duckdb_query, csv_path, fallback_sql, personal_cols
    )
    chart = _build_chart(cols, rows, chart_kind, chart_title, col_by_name)
    return ChatResponse(
        reply=_format_fallback_reply(cols, rows, total),
        sql=validate_readonly_sql(fallback_sql),
        columns=cols,
        rows=rows,
        row_count=total,
        chart=chart,
        model=None,
    )
