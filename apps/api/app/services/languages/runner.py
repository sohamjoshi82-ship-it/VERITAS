"""Execution adapters for the multi-language sandbox.

Two adapters share one hardened Docker baseline (no network, read-only rootfs,
tmpfs scratch space, unprivileged user, CPU/memory/PID caps, hard timeout):

* :func:`run_program` — compiles and runs a single source file for any
  interpreted or compiled :class:`LanguageSpec`, optionally against a set of
  stdin/stdout test cases.
* :func:`run_sql` — runs a read-only SQL query against an isolated, throwaway
  SQLite database built from faculty-provided schema and sample data.

Nothing here ever executes untrusted code on the FastAPI host.
"""

from __future__ import annotations

import asyncio
import base64
import json
import time
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Sequence, Tuple

import docker
from docker.errors import DockerException, ImageNotFound

from app.core.config import get_settings
from app.services.languages.registry import LanguageSpec

_COMPILE_BEGIN = "__VERITAS_COMPILE_BEGIN__"
_TEST_BEGIN = "__VERITAS_TEST_BEGIN__"
_TEST_END = "__VERITAS_TEST_END__"
_SQL_RESULT = "__VERITAS_SQL_RESULT__"
_SQL_ERROR = "__VERITAS_SQL_ERROR__"

_MAX_TOTAL_TIMEOUT_SECONDS = 90


@dataclass
class ProgramTestResult:
    name: str
    passed: bool
    status: str  # "passed" | "failed" | "error" | "skipped"
    exit_code: int = 0
    stdin: str = ""
    expected_stdout: str = ""
    actual_stdout: str = ""
    stderr: str = ""


@dataclass
class ExecutionOutcome:
    status: str  # "completed" | "timeout" | "error" | "infrastructure_error"
    exit_code: int
    stdout: str
    stderr: str
    execution_time: float
    passed: bool = False
    tests_total: int = 0
    tests_passed: int = 0
    compile_output: str = ""
    test_results: List[ProgramTestResult] = field(default_factory=list)
    compile_failed: bool = False


def _b64(text: str) -> str:
    return base64.b64encode(text.encode("utf-8")).decode("ascii")


def _truncate(text: str, max_bytes: int) -> str:
    encoded = text.encode("utf-8", errors="replace")
    if len(encoded) <= max_bytes:
        return text
    return encoded[:max_bytes].decode("utf-8", errors="ignore") + "\n...[output truncated due to size limit]"


def _normalise_output(text: str) -> str:
    """Compare outputs ignoring trailing whitespace on each line and blank tail."""
    lines = [line.rstrip() for line in (text or "").replace("\r\n", "\n").split("\n")]
    while lines and lines[-1] == "":
        lines.pop()
    return "\n".join(lines)


def _substitute(argv: Sequence[str], filename: str) -> List[str]:
    return [token.replace("{file}", filename) for token in argv]


def _docker_client():
    client = docker.from_env()
    client.ping()
    return client


def _infrastructure_error(message: str, tests_total: int) -> ExecutionOutcome:
    return ExecutionOutcome(
        status="infrastructure_error",
        exit_code=-1,
        stdout="",
        stderr=message,
        execution_time=0.0,
        passed=False,
        tests_total=tests_total,
    )


def _ensure_image(client, spec: LanguageSpec) -> None:
    try:
        client.images.get(spec.docker_image)
    except ImageNotFound:
        client.images.pull(spec.docker_image)


def _tmpfs_options(spec: LanguageSpec) -> Dict[str, str]:
    flags = ["rw"]
    if spec.requires_exec_tmpfs:
        flags.append("exec")
    else:
        flags.append("noexec")
    flags.append("nosuid")
    return {"/tmp": ",".join(flags) + f",size={spec.tmpfs_size}"}


def _effective_timeout(spec: LanguageSpec, runs: int) -> int:
    settings = get_settings()
    base = spec.timeout_seconds or settings.SANDBOX_TIMEOUT_SECONDS
    compile_allowance = 8 if spec.requires_compilation else 0
    total = compile_allowance + base * max(1, runs)
    return min(total, _MAX_TOTAL_TIMEOUT_SECONDS)


def _build_program_script(
    spec: LanguageSpec, code: str, tests: List[Dict[str, Any]], stdin: str
) -> str:
    """Build a shell script that materialises source, compiles it and runs tests.

    All payloads are base64-encoded so no quoting/injection is possible through
    student-supplied source code.
    """
    lines: List[str] = ["set +e", "cd /tmp", "mkdir -p /tmp/vt && cd /tmp/vt"]
    lines.append(f"printf '%s' '{_b64(code)}' | base64 -d > {spec.filename}")

    if spec.compile_argv is not None:
        compile_cmd = " ".join(_substitute(spec.compile_argv, spec.filename))
        lines.append(f"echo {_COMPILE_BEGIN}")
        lines.append(f"{compile_cmd} 2>&1")
        lines.append("echo \"__VERITAS_COMPILE_EXIT__:$?\"")

    run_cmd = " ".join(_substitute(spec.run_argv, spec.filename))

    if tests:
        for index, case in enumerate(tests):
            case_stdin = case.get("stdin") or ""
            lines.append(f"echo {_TEST_BEGIN}:{index}")
            lines.append(f"printf '%s' '{_b64(case_stdin)}' | base64 -d > /tmp/vt/in_{index}")
            lines.append(f"{run_cmd} < /tmp/vt/in_{index}")
            lines.append("RC=$?")
            lines.append("echo ''")
            lines.append(f"echo {_TEST_END}:{index}:$RC")
    else:
        lines.append(f"echo {_TEST_BEGIN}:0")
        lines.append(f"printf '%s' '{_b64(stdin)}' | base64 -d > /tmp/vt/in_0")
        lines.append(f"{run_cmd} < /tmp/vt/in_0")
        lines.append("RC=$?")
        lines.append("echo ''")
        lines.append(f"echo {_TEST_END}:0:$RC")

    return "\n".join(lines)


def _run_script_sync(
    spec: LanguageSpec,
    script: str,
    runs: int,
) -> Tuple[str, str, int, bool, float]:
    """Run ``script`` in a hardened container; return (stdout, stderr, code, timed_out, elapsed)."""
    client = _docker_client()
    _ensure_image(client, spec)
    settings = get_settings()

    container = None
    start = time.monotonic()
    try:
        container = client.containers.create(
            image=spec.docker_image,
            command=["/bin/sh", "-c", script],
            network_disabled=True,
            mem_limit=spec.memory_limit,
            cpu_quota=spec.cpu_quota,
            pids_limit=spec.pids_limit,
            read_only=True,
            tmpfs=_tmpfs_options(spec),
            user="65534:65534",
            working_dir="/tmp",
            environment=list(spec.env),
            detach=True,
        )
        container.start()

        timed_out = False
        try:
            wait_res = container.wait(timeout=_effective_timeout(spec, runs))
            exit_code = int(wait_res.get("StatusCode", 1))
        except Exception:
            timed_out = True
            exit_code = 124
            try:
                container.kill()
            except Exception:
                pass

        stdout = container.logs(stdout=True, stderr=False).decode("utf-8", errors="replace")
        stderr = container.logs(stdout=False, stderr=True).decode("utf-8", errors="replace")
        return stdout, stderr, exit_code, timed_out, round(time.monotonic() - start, 3)
    except DockerException as exc:
        raise RuntimeError(str(exc)) from exc
    finally:
        if container is not None:
            try:
                container.remove(force=True)
            except Exception:
                pass


def _parse_program_output(
    spec: LanguageSpec, stdout: str, tests: List[Dict[str, Any]]
) -> Tuple[str, Dict[int, Tuple[str, int, str]]]:
    """Split combined stdout into (compile_output, {index: (stdout, exit_code, stderr)})."""
    compile_lines: List[str] = []
    outputs: Dict[int, Tuple[str, int, str]] = {}
    mode = "pre"
    compile_exit_seen = False
    current_index: Optional[int] = None
    buffer: List[str] = []

    for line in stdout.split("\n"):
        if line == _COMPILE_BEGIN and mode == "pre":
            mode = "compile"
            continue
        if line.startswith("__VERITAS_COMPILE_EXIT__:") and mode == "compile":
            compile_exit_seen = True
            mode = "post"
            continue
        if line.startswith(f"{_TEST_BEGIN}:"):
            current_index = int(line.split(":")[1])
            buffer = []
            mode = "test"
            continue
        if line.startswith(f"{_TEST_END}:") and current_index is not None:
            parts = line.split(":")
            exit_code = int(parts[2]) if len(parts) > 2 else 1
            outputs[current_index] = ("\n".join(buffer), exit_code, "")
            current_index = None
            mode = "post"
            continue
        if mode == "compile":
            compile_lines.append(line)
        elif mode == "test":
            buffer.append(line)
        elif mode == "pre":
            compile_lines.append(line)

    if not compile_exit_seen and not tests and not outputs:
        # No structured markers at all — treat everything as raw output.
        return "", outputs
    return "\n".join(compile_lines), outputs


def run_program(
    spec: LanguageSpec,
    code: str,
    tests: Optional[List[Dict[str, Any]]] = None,
    stdin: str = "",
) -> ExecutionOutcome:
    """Compile (if required) and run ``code``, comparing against IO test cases.

    Each test case is ``{"name", "stdin", "expected_stdout"}``. When ``tests`` is
    empty the program is run once with ``stdin`` and only raw output is returned.
    """
    settings = get_settings()
    tests = tests or []
    script = _build_program_script(spec, code, tests, stdin)

    try:
        stdout, stderr, exit_code, timed_out, elapsed = _run_script_sync(
            spec, script, runs=max(1, len(tests))
        )
    except Exception as exc:
        return _infrastructure_error(
            "Docker sandbox is unavailable. Ensure Docker Desktop/daemon is running. "
            f"Details: {exc}",
            len(tests),
        )

    stdout = _truncate(stdout, settings.SANDBOX_MAX_OUTPUT_BYTES)
    stderr = _truncate(stderr, settings.SANDBOX_MAX_OUTPUT_BYTES)
    compile_output, outputs = _parse_program_output(spec, stdout, tests)

    if timed_out:
        return ExecutionOutcome(
            status="timeout",
            exit_code=124,
            stdout="",
            stderr=f"Execution timed out after {_effective_timeout(spec, max(1, len(tests)))}s.",
            execution_time=elapsed,
            passed=False,
            tests_total=len(tests),
            compile_output=compile_output,
        )

    compile_failed = spec.requires_compilation and "__VERITAS_COMPILE_EXIT__:0" not in stdout
    if compile_failed:
        message = compile_output.strip() or stderr.strip() or "Compilation failed."
        return ExecutionOutcome(
            status="error",
            exit_code=exit_code,
            stdout="",
            stderr=message,
            execution_time=elapsed,
            passed=False,
            tests_total=len(tests),
            compile_output=compile_output,
            compile_failed=True,
        )

    results: List[ProgramTestResult] = []
    passed_count = 0
    for index, case in enumerate(tests):
        actual, rc, _ = outputs.get(index, ("", 1, ""))
        expected = case.get("expected_stdout") or ""
        ok = rc == 0 and _normalise_output(actual) == _normalise_output(expected)
        if ok:
            passed_count += 1
        results.append(
            ProgramTestResult(
                name=case.get("name") or f"test {index + 1}",
                passed=ok,
                status="passed" if ok else ("error" if rc != 0 else "failed"),
                exit_code=rc,
                stdin=case.get("stdin") or "",
                expected_stdout=expected,
                actual_stdout=actual,
                stderr="" if ok else (actual if rc != 0 else ""),
            )
        )

    if not tests:
        raw_stdout = outputs.get(0, ("", exit_code, ""))[0]
        raw_rc = outputs.get(0, ("", exit_code, ""))[1]
        return ExecutionOutcome(
            status="completed" if raw_rc == 0 else "error",
            exit_code=raw_rc,
            stdout=raw_stdout,
            stderr=stderr,
            execution_time=elapsed,
            passed=False,
            tests_total=0,
            tests_passed=0,
            compile_output=compile_output,
        )

    all_passed = passed_count == len(tests) and len(tests) > 0
    return ExecutionOutcome(
        status="completed",
        exit_code=0 if all_passed else 1,
        stdout=outputs.get(0, ("", 0, ""))[0] if tests else "",
        stderr=stderr,
        execution_time=elapsed,
        passed=all_passed,
        tests_total=len(tests),
        tests_passed=passed_count,
        compile_output=compile_output,
        test_results=results,
    )


# ---------------------------------------------------------------------------
# SQL adapter
# ---------------------------------------------------------------------------

_FORBIDDEN_SQL_KEYWORDS = (
    "attach",
    "detach",
    "pragma",
    "vacuum",
    "reindex",
    "insert",
    "update",
    "delete",
    "drop",
    "alter",
    "create",
    "replace",
    "truncate",
    "grant",
    "revoke",
)


def validate_read_only_query(query: str) -> Optional[str]:
    """Return an error message when ``query`` is not a single read-only statement."""
    stripped = (query or "").strip()
    if not stripped:
        return "Query is empty."
    body = stripped.rstrip(";").strip()
    if ";" in body:
        return "Only a single SQL statement is allowed."
    first = body.split(None, 1)[0].lower() if body else ""
    if first not in {"select", "with", "explain"}:
        return "Only read-only SELECT / WITH queries are permitted."
    lowered = body.lower()
    for keyword in _FORBIDDEN_SQL_KEYWORDS:
        if keyword in lowered:
            return f"The keyword '{keyword.upper()}' is not permitted in read-only queries."
    return None


_SQL_HARNESS = r'''
import base64, json, sqlite3, sys, time

payload = json.loads(base64.b64decode("__PAYLOAD__").decode("utf-8"))
schema_sql = payload.get("schema_sql") or ""
query = payload.get("query") or ""
soft_timeout = float(payload.get("soft_timeout") or 4.0)
max_rows = int(payload.get("max_rows") or 500)

conn = sqlite3.connect(":memory:")
conn.isolation_level = None
try:
    if schema_sql.strip():
        conn.executescript(schema_sql)
except Exception as exc:
    print("__VERITAS_SQL_ERROR__:" + str(exc))
    sys.exit(1)

allowed = {
    sqlite3.SQLITE_SELECT,
    sqlite3.SQLITE_READ,
    sqlite3.SQLITE_FUNCTION,
    sqlite3.SQLITE_TRANSACTION,
}

def _authorizer(action, arg1, arg2, dbname, source):
    if action in allowed:
        return sqlite3.SQLITE_OK
    return sqlite3.SQLITE_DENY

conn.set_authorizer(_authorizer)
deadline = time.monotonic() + soft_timeout
conn.set_progress_handler(lambda: 1 if time.monotonic() > deadline else 0, 5000)

try:
    cursor = conn.execute(query)
    columns = [d[0] for d in cursor.description] if cursor.description else []
    fetched = cursor.fetchmany(max_rows + 1) if cursor.description else []
    truncated = len(fetched) > max_rows
    rows = fetched[:max_rows]
    payload_out = {
        "columns": columns,
        "rows": [[("" if v is None else str(v)) for v in row] for row in rows],
        "row_count": len(rows),
        "truncated": truncated,
    }
    print("__VERITAS_SQL_RESULT__:" + base64.b64encode(
        json.dumps(payload_out).encode("utf-8")).decode("ascii"))
except Exception as exc:
    print("__VERITAS_SQL_ERROR__:" + str(exc))
    sys.exit(1)
'''

_SQL_RUNNER = '''import base64
exec(base64.b64decode("{script}").decode("utf-8"))
'''


@dataclass
class SqlOutcome:
    status: str
    columns: List[str] = field(default_factory=list)
    rows: List[List[str]] = field(default_factory=list)
    row_count: int = 0
    error: str = ""
    execution_time: float = 0.0
    passed: Optional[bool] = None
    tests_total: int = 0
    tests_passed: int = 0
    truncated: bool = False


# Upper bound on rows returned from a SQL query; keeps result transfer bounded
# regardless of how large the faculty-provided sample data is.
SQL_MAX_ROWS = 500


def _build_sql_script(spec: LanguageSpec, schema_sql: str, query: str) -> str:
    payload = {
        "schema_sql": schema_sql,
        "query": query,
        "soft_timeout": max(1.0, float(spec.timeout_seconds or get_settings().SANDBOX_TIMEOUT_SECONDS)),
        "max_rows": SQL_MAX_ROWS,
    }
    harness = _SQL_HARNESS.replace("__PAYLOAD__", _b64(json.dumps(payload)))
    runner = _SQL_RUNNER.replace("{script}", _b64(harness))
    return "\n".join(
        [
            "set +e",
            "cd /tmp",
            f"printf '%s' '{_b64(runner)}' | base64 -d > /tmp/vt_sql_runner.py",
            "python /tmp/vt_sql_runner.py",
        ]
    )


def run_sql(
    spec: LanguageSpec,
    schema_sql: str,
    query: str,
    expected_rows: Optional[List[List[str]]] = None,
) -> SqlOutcome:
    """Execute a read-only query against a throwaway SQLite database."""
    script = _build_sql_script(spec, schema_sql, query)
    try:
        stdout, stderr, _exit_code, timed_out, elapsed = _run_script_sync(spec, script, runs=1)
    except Exception as exc:
        return SqlOutcome(
            status="infrastructure_error",
            error=(
                "Docker sandbox is unavailable. Ensure Docker Desktop/daemon is running. "
                f"Details: {exc}"
            ),
        )

    if timed_out:
        return SqlOutcome(status="timeout", error="Query timed out.", execution_time=elapsed)

    for line in stdout.split("\n"):
        if line.startswith(_SQL_ERROR):
            return SqlOutcome(status="error", error=line[len(_SQL_ERROR):].strip(), execution_time=elapsed)
        if line.startswith(_SQL_RESULT):
            try:
                decoded = json.loads(base64.b64decode(line[len(_SQL_RESULT):].strip()).decode("utf-8"))
            except Exception as exc:  # pragma: no cover - defensive
                return SqlOutcome(status="error", error=f"Could not read result: {exc}", execution_time=elapsed)
            rows = decoded.get("rows") or []
            passed: Optional[bool] = None
            tests_total = 0
            tests_passed = 0
            if expected_rows is not None:
                tests_total = 1
                normalised_expected = [[str(c) for c in row] for row in expected_rows]
                normalised_actual = [[str(c) for c in row] for row in rows]
                passed = normalised_expected == normalised_actual
                tests_passed = 1 if passed else 0
            return SqlOutcome(
                status="completed",
                columns=decoded.get("columns") or [],
                rows=rows,
                row_count=decoded.get("row_count") or len(rows),
                execution_time=elapsed,
                passed=passed,
                tests_total=tests_total,
                tests_passed=tests_passed,
                truncated=bool(decoded.get("truncated")),
            )

    return SqlOutcome(
        status="error",
        error=(stderr.strip() or "Query execution failed."),
        execution_time=elapsed,
    )


class LanguageRunner:
    """Async facade over the synchronous Docker adapters."""

    async def run_program(
        self,
        spec: LanguageSpec,
        code: str,
        tests: Optional[List[Dict[str, Any]]] = None,
        stdin: str = "",
    ) -> ExecutionOutcome:
        return await asyncio.to_thread(run_program, spec, code, tests, stdin)

    async def run_sql(
        self,
        spec: LanguageSpec,
        schema_sql: str,
        query: str,
        expected_rows: Optional[List[List[str]]] = None,
    ) -> SqlOutcome:
        return await asyncio.to_thread(run_sql, spec, schema_sql, query, expected_rows)


language_runner = LanguageRunner()
