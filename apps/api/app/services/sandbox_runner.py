import asyncio
import base64
import time
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional
import docker
from docker.errors import DockerException, ImageNotFound
from app.core.config import get_settings
from app.services.languages.registry import get_language
from app.services.languages.runner import SqlOutcome, language_runner


@dataclass
class SandboxResult:
    status: str  # "completed" | "timeout" | "error" | "infrastructure_error"
    exit_code: int
    stdout: str
    stderr: str
    execution_time: float
    passed: bool
    tests_total: int = 0
    tests_passed: int = 0
    # Populated by the multi-language adapters; empty for the legacy Python path.
    compile_output: str = ""
    compile_failed: bool = False
    test_results: List[Any] = field(default_factory=list)


def _build_test_harness(student_code: str, test_cases: List[dict]) -> str:
    """
    Build a self-contained Python test runner script that runs the student's code
    and executes each assert-based test case, reporting structured pass counts.
    """
    encoded_student = base64.b64encode(student_code.encode("utf-8")).decode("ascii")
    tests_json_b64 = base64.b64encode(
        (__import__("json").dumps(test_cases)).encode("utf-8")
    ).decode("ascii")

    return f"""
import base64
import json
import sys
import traceback

student_src = base64.b64decode("{encoded_student}").decode("utf-8")
test_cases = json.loads(base64.b64decode("{tests_json_b64}").decode("utf-8"))

namespace = {{"__name__": "__veritas_student__"}}
try:
    exec(compile(student_src, "student_submission.py", "exec"), namespace)
except Exception:
    traceback.print_exc()
    sys.exit(2)

passed = 0
total = len(test_cases)
for tc in test_cases:
    name = tc.get("name", "unnamed")
    code = tc.get("test_code", "")
    try:
        exec(compile(code, f"test_{{name}}.py", "exec"), namespace)
        print(f"[PASS] {{name}}")
        passed += 1
    except AssertionError as e:
        print(f"[FAIL] {{name}}: AssertionError {{e}}", file=sys.stderr)
    except Exception as e:
        print(f"[ERROR] {{name}}: {{type(e).__name__}}: {{e}}", file=sys.stderr)

print(f"__VERITAS_SUMMARY__:{{passed}}/{{total}}")
if passed < total:
    sys.exit(1)
sys.exit(0)
"""


def _truncate_output(text: str, max_bytes: int) -> str:
    encoded = text.encode("utf-8", errors="replace")
    if len(encoded) <= max_bytes:
        return text
    truncated = encoded[:max_bytes].decode("utf-8", errors="ignore")
    return truncated + "\n...[output truncated due to size limit]"


def _run_in_docker_sync(student_code: str, test_cases: List[dict]) -> SandboxResult:
    settings = get_settings()
    start = time.monotonic()

    try:
        client = docker.from_env()
        client.ping()
    except DockerException as exc:
        return SandboxResult(
            status="infrastructure_error",
            exit_code=-1,
            stdout="",
            stderr=(
                "Docker sandbox is unavailable. Ensure Docker Desktop/daemon is running. "
                f"Details: {exc}"
            ),
            execution_time=0.0,
            passed=False,
            tests_total=len(test_cases),
            tests_passed=0,
        )

    harness_code = _build_test_harness(student_code, test_cases)
    encoded_harness = base64.b64encode(harness_code.encode("utf-8")).decode("ascii")
    command = [
        "python",
        "-c",
        f"import base64; exec(base64.b64decode('{encoded_harness}').decode('utf-8'))",
    ]

    container = None
    try:
        try:
            client.images.get(settings.SANDBOX_DOCKER_IMAGE)
        except ImageNotFound:
            client.images.pull(settings.SANDBOX_DOCKER_IMAGE)

        container = client.containers.create(
            image=settings.SANDBOX_DOCKER_IMAGE,
            command=command,
            network_disabled=True,
            mem_limit=settings.SANDBOX_MEMORY_LIMIT,
            cpu_quota=settings.SANDBOX_CPU_QUOTA,
            pids_limit=settings.SANDBOX_PIDS_LIMIT,
            read_only=True,
            tmpfs={"/tmp": "rw,noexec,nosuid,size=16m"},
            user="65534:65534",
            working_dir="/tmp",
            detach=True,
        )
        container.start()

        timed_out = False
        try:
            wait_res = container.wait(timeout=settings.SANDBOX_TIMEOUT_SECONDS)
            exit_code = int(wait_res.get("StatusCode", 1))
        except Exception:
            timed_out = True
            exit_code = 124
            try:
                container.kill()
            except Exception:
                pass

        raw_stdout = container.logs(stdout=True, stderr=False).decode("utf-8", errors="replace")
        raw_stderr = container.logs(stdout=False, stderr=True).decode("utf-8", errors="replace")

        elapsed = round(time.monotonic() - start, 3)
        stdout = _truncate_output(raw_stdout, settings.SANDBOX_MAX_OUTPUT_BYTES)
        stderr = _truncate_output(raw_stderr, settings.SANDBOX_MAX_OUTPUT_BYTES)

        if timed_out:
            return SandboxResult(
                status="timeout",
                exit_code=124,
                stdout=stdout,
                stderr=(
                    f"Execution timed out after {settings.SANDBOX_TIMEOUT_SECONDS}s.\n" + stderr
                ).strip(),
                execution_time=elapsed,
                passed=False,
                tests_total=len(test_cases),
                tests_passed=0,
            )

        tests_passed = 0
        tests_total = len(test_cases)
        for line in stdout.splitlines():
            if line.startswith("__VERITAS_SUMMARY__:"):
                try:
                    p_str, t_str = line.split(":", 1)[1].split("/", 1)
                    tests_passed = int(p_str)
                    tests_total = int(t_str)
                except Exception:
                    pass

        passed = exit_code == 0 and tests_passed == tests_total and tests_total > 0
        exec_status = "completed" if exit_code in (0, 1) else "error"

        return SandboxResult(
            status=exec_status,
            exit_code=exit_code,
            stdout=stdout,
            stderr=stderr,
            execution_time=elapsed,
            passed=passed,
            tests_total=tests_total,
            tests_passed=tests_passed,
        )
    except DockerException as exc:
        elapsed = round(time.monotonic() - start, 3)
        return SandboxResult(
            status="infrastructure_error",
            exit_code=-1,
            stdout="",
            stderr=f"Docker execution failed: {exc}",
            execution_time=elapsed,
            passed=False,
            tests_total=len(test_cases),
            tests_passed=0,
        )
    finally:
        if container is not None:
            try:
                container.remove(force=True)
            except Exception:
                pass


def _uses_legacy_python_harness(language: str, test_cases: List[dict]) -> bool:
    """The original assert-based Python harness is used only for Python tasks
    whose test cases are expressed as ``test_code`` snippets."""
    if (language or "python").strip().lower() != "python":
        return False
    if not test_cases:
        return False
    return all(isinstance(tc, dict) and "test_code" in tc for tc in test_cases)


class SandboxRunner:
    async def run(
        self,
        student_code: str,
        test_cases: List[dict],
        language: str = "python",
    ) -> SandboxResult:
        """Execute student code + verification tests inside an isolated Docker container.

        Python tasks authored with ``test_code`` assertions keep the original
        harness. Every other language (and Python tasks using IO test cases) is
        dispatched to the modular multi-language adapter. Never executes
        untrusted code on the FastAPI host.
        """
        if _uses_legacy_python_harness(language, test_cases):
            return await asyncio.to_thread(_run_in_docker_sync, student_code, test_cases)

        spec = get_language(language)
        if spec.is_sql:
            raise ValueError("SQL statements must be executed via sandbox.run_sql().")

        outcome = await language_runner.run_program(spec, student_code, tests=list(test_cases or []))
        return SandboxResult(
            status=outcome.status,
            exit_code=outcome.exit_code,
            stdout=outcome.stdout,
            stderr=outcome.stderr,
            execution_time=outcome.execution_time,
            passed=outcome.passed,
            tests_total=outcome.tests_total,
            tests_passed=outcome.tests_passed,
            compile_output=outcome.compile_output,
            compile_failed=outcome.compile_failed,
            test_results=outcome.test_results,
        )

    async def run_input(
        self,
        language: str,
        code: str,
        stdin: str = "",
    ) -> SandboxResult:
        """Run a program once with the supplied stdin (no test assertions)."""
        spec = get_language(language)
        if spec.is_sql:
            raise ValueError("SQL statements must be executed via sandbox.run_sql().")
        outcome = await language_runner.run_program(spec, code, tests=[], stdin=stdin)
        return SandboxResult(
            status=outcome.status,
            exit_code=outcome.exit_code,
            stdout=outcome.stdout,
            stderr=outcome.stderr,
            execution_time=outcome.execution_time,
            passed=outcome.passed,
            tests_total=outcome.tests_total,
            tests_passed=outcome.tests_passed,
            compile_output=outcome.compile_output,
            compile_failed=outcome.compile_failed,
            test_results=outcome.test_results,
        )

    async def run_sql(
        self,
        schema_sql: str,
        query: str,
        expected_rows: Optional[List[List[str]]] = None,
    ) -> SqlOutcome:
        """Execute a read-only query against an isolated, throwaway SQLite database."""
        spec = get_language("sql")
        return await language_runner.run_sql(spec, schema_sql=schema_sql, query=query, expected_rows=expected_rows)


sandbox = SandboxRunner()
