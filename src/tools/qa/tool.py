# Agentic TI OS – QA tool
# Test runner + reporting (Phase 2)

import re
import subprocess
import os
from pathlib import Path
from typing import Any

_ANSI_RE = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]")

# Final pytest summary line, e.g. "1 failed, 3 passed, 1 warning in 0.12s",
# optionally wrapped in "=" marks and optionally followed by a parenthesized
# duration, e.g. "(0:01:15)". Each concept is one word, except "subtests <word>"
# (e.g. "3 subtests passed"). Nothing else may follow.
_SUMMARY_RE = re.compile(
    r"(\d+ (?:subtests [a-z]+|[a-z]+)(?:, \d+ (?:subtests [a-z]+|[a-z]+))*) in \d+(?:\.\d+)?s(?: \([^)]*\))?"
)


def _parse_summary(out: str) -> tuple[int, int]:
    """Return (passed, failed) from the last pytest summary line in out."""
    for line in reversed(out.splitlines()):
        clean = _ANSI_RE.sub("", line)
        m = _SUMMARY_RE.fullmatch(clean.strip().strip("=").strip())
        if not m:
            continue
        passed = failed = 0
        for item in m.group(1).split(", "):
            count, word = item.split(" ", 1)
            if word == "passed":
                passed = int(count)
            elif word == "failed":
                failed = int(count)
        return passed, failed
    return 0, 0


def qa_tool(action: str, **kwargs: Any) -> dict[str, Any]:
    """
    Execute QA operation.
    action: "run_tests" – run pytest, return structured result.
    kwargs: path (optional) – project root for tests; default cwd.
    """
    if action == "run_tests":
        return _run_tests(**kwargs)
    return {"ok": False, "error": f"Unknown action: {action}"}


def _run_tests(path: str | Path | None = None, **kwargs: Any) -> dict[str, Any]:
    """Run pytest; return { ok, passed, failed, output }."""
    cwd = Path(path) if path else Path.cwd()
    if not cwd.is_dir():
        return {"ok": False, "passed": 0, "failed": 0, "output": f"Path not found: {cwd}"}
    cmd = [
        os.environ.get("QA_TEST_CMD", "python"),
        "-m",
        "pytest",
        "tests/",
        "-v",
        "--tb=short",
        "-q",
    ]
    try:
        result = subprocess.run(
            cmd,
            cwd=cwd,
            capture_output=True,
            text=True,
            timeout=int(os.environ.get("QA_TEST_TIMEOUT", "120")),
        )
        out = (result.stdout or "") + (result.stderr or "")
        passed, failed = _parse_summary(out)
        ok = result.returncode == 0 and failed == 0
        return {
            "ok": ok,
            "passed": passed,
            "failed": failed,
            "output": out.strip() or f"Exit code {result.returncode}",
        }
    except subprocess.TimeoutExpired:
        return {"ok": False, "passed": 0, "failed": 0, "output": "pytest timeout"}
    except FileNotFoundError:
        return {"ok": False, "passed": 0, "failed": 0, "output": "pytest not found"}
    except Exception as e:
        return {"ok": False, "passed": 0, "failed": 0, "output": str(e)}
