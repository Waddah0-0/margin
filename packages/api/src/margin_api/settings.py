"""API server settings, from ``MARGIN_API_*`` environment variables (and ``MARGIN_ENV_FILE``)."""

from __future__ import annotations

import os

from pydantic_settings import BaseSettings, SettingsConfigDict


class ApiSettings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="MARGIN_API_", extra="ignore")

    host: str = "127.0.0.1"  # not exposed on the network unless you choose to
    port: int = 8000
    # Other web pages allowed to call the API. The UI it serves itself needs none; the UI's dev
    # server does (see ui/README.md).
    cors_origins: list[str] = []
    # Host names the API answers to (protects against DNS rebinding). Add yours if you
    # change ``host`` to expose the API on a network.
    allowed_hosts: list[str] = ["127.0.0.1", "localhost"]
    # A built web UI (ui/dist) to serve from the same address, so one server is the whole app.
    ui_dir: str | None = None
    max_body_bytes: int = 1_000_000
    # uploads from the web UI and the files runs write; a temporary folder when not set
    files_dir: str | None = None
    # optional SQLite file to keep finished runs across restarts (in-memory only when unset)
    history_path: str | None = None
    max_upload_bytes: int = 200_000_000
    llm_concurrency: int = 1  # runs of agents that use a model (a local model has one GPU)
    other_concurrency: int = 4  # runs of agents that do not
    # finished runs expire after this; None keeps them until max_runs
    result_ttl_s: float | None = 3600.0
    max_runs: int = 1000  # stored runs, finished ones are dropped oldest first
    event_buffer: int = 200  # progress events kept per run for late subscribers
    cancel_grace_s: float = 30.0  # time a cancelled run gets to stop on its own
    answer_timeout_s: float = 3600.0  # a run waiting for answers stops after this


def load_settings() -> ApiSettings:
    # never a .env in the current folder: it could open the server to the network
    return ApiSettings(_env_file=os.environ.get("MARGIN_ENV_FILE") or None)  # type: ignore[call-arg]
