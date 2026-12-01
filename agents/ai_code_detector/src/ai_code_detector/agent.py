"""The AI Code Detector agent."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from margin_core import AgentResult, BaseAgent, RunContext
from margin_core.llm import LLMClient

from ai_code_detector.markers import DEFAULT_MARKERS, load_markers
from ai_code_detector.methodology import DEFAULT_METHODOLOGY, load_methodology
from ai_code_detector.models import DetectorInput, DetectorOutput
from ai_code_detector.pipeline import detect


class AICodeDetector(BaseAgent):
    id = "ai-code-detector"
    name = "AI Code Detector"
    description = (
        "Estimates how likely a repository was written with AI assistance, as a range with a "
        "confidence level and the evidence for and against."
    )
    version = "0.2.3"
    InputModel = DetectorInput
    OutputModel = DetectorOutput
    primary_input = "target"
    uses_llm = True  # the LLM judge runs by default when a model is configured
    requires_git = True

    def __init__(self, llm: LLMClient | None = None, config: Mapping[str, Any] | None = None):
        super().__init__(llm=llm, config=config)
        self.methodology = load_methodology(self.config.get("methodology", DEFAULT_METHODOLOGY))
        self.markers = load_markers(self.config.get("markers", DEFAULT_MARKERS))

    @property
    def methodology_version(self) -> str:
        return (
            f"detector-{self.version}+methodology-{self.methodology.version}"
            f"+markers-{self.markers.version}"
        )

    async def run(self, input: DetectorInput, ctx: RunContext) -> AgentResult:
        import asyncio

        from margin_core.loaders.git import GitCommandError, run_git

        from ai_code_detector.exports import write_html_report

        extra_warnings: list[str] = []
        async with await ctx.load_workspace(
            input.target, paths=input.paths, branch=input.branch
        ) as ws:
            if input.since_ref:
                if ws.git is None:
                    extra_warnings.append(
                        f"since_ref={input.since_ref!r} was ignored because target has no git repo."
                    )
                else:
                    changed: set[str] | None = None
                    for diff_spec in (f"{input.since_ref}...HEAD", input.since_ref):
                        try:
                            out = await asyncio.to_thread(
                                run_git, ["diff", "--name-only", diff_spec], ws.root
                            )
                            changed = {
                                line.strip().replace("\\", "/")
                                for line in out.splitlines()
                                if line.strip()
                            }
                            break
                        except GitCommandError:
                            continue
                    if changed is None:
                        extra_warnings.append(
                            f"Could not resolve git ref {input.since_ref!r}; scored all files."
                        )
                    else:
                        ws.files = [f for f in ws.files if f.path in changed]
                        if not ws.files:
                            extra_warnings.append(
                                f"No supported files changed since {input.since_ref!r}."
                            )
            detection = await detect(
                ws, input, ctx, self.methodology, self.markers, self.methodology_version
            )
            if input.output_dir:
                ctx.report_progress("write", f"Writing HTML report to {input.output_dir}", 0.96)
                report_path = await asyncio.to_thread(
                    write_html_report, input.output_dir, ws.source, detection.output
                )
                detection.output.files_written = [str(report_path)]
        ctx.report_progress("done", "Finished", 1.0)
        return self.make_result(
            summary=detection.summary,
            output=detection.output,
            findings=detection.findings,
            warnings=[*extra_warnings, *detection.warnings],
            status="partial" if detection.partial else "ok",
        )
