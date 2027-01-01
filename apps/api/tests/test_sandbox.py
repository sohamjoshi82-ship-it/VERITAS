import docker
import pytest
from app.services.sandbox_runner import sandbox


def _docker_available() -> bool:
    try:
        client = docker.from_env()
        client.ping()
        return True
    except Exception:
        return False


DOCKER_OK = _docker_available()


@pytest.mark.asyncio
async def test_sandbox_reports_infrastructure_error_when_docker_unavailable():
    if DOCKER_OK:
        pytest.skip("Docker is available; skipping unavailable-daemon check.")
    res = await sandbox.run("def add(a, b): return a + b", [{"name": "t1", "test_code": "assert add(1, 2) == 3"}])
    assert res.status == "infrastructure_error"
    assert res.passed is False


@pytest.mark.asyncio
@pytest.mark.skipif(not DOCKER_OK, reason="Docker daemon is not running on this machine.")
async def test_sandbox_normal_execution():
    code = "def add(a, b): return a + b"
    tests = [{"name": "t1", "test_code": "assert add(2, 3) == 5"}]
    res = await sandbox.run(code, tests)
    assert res.status == "completed"
    assert res.exit_code == 0
    assert res.passed is True


@pytest.mark.asyncio
@pytest.mark.skipif(not DOCKER_OK, reason="Docker daemon is not running on this machine.")
async def test_sandbox_runtime_error():
    code = "def boom(): return 1 / 0"
    tests = [{"name": "t1", "test_code": "assert boom() == 1"}]
    res = await sandbox.run(code, tests)
    assert res.passed is False
    assert res.exit_code != 0


@pytest.mark.asyncio
@pytest.mark.skipif(not DOCKER_OK, reason="Docker daemon is not running on this machine.")
async def test_sandbox_infinite_loop_timeout():
    code = "while True:\n    pass"
    tests = [{"name": "t1", "test_code": "assert True"}]
    res = await sandbox.run(code, tests)
    assert res.status == "timeout"
    assert res.passed is False


@pytest.mark.asyncio
@pytest.mark.skipif(not DOCKER_OK, reason="Docker daemon is not running on this machine.")
async def test_sandbox_network_disabled():
    code = """
import urllib.request
def fetch():
    urllib.request.urlopen("https://example.com", timeout=2)
"""
    tests = [{"name": "t1", "test_code": "fetch()"}]
    res = await sandbox.run(code, tests)
    assert res.passed is False
    assert res.exit_code != 0


@pytest.mark.asyncio
@pytest.mark.skipif(not DOCKER_OK, reason="Docker daemon is not running on this machine.")
async def test_sandbox_output_limit():
    code = "print('A' * 50000)"
    tests = [{"name": "t1", "test_code": "assert True"}]
    res = await sandbox.run(code, tests)
    assert "truncated" in res.stdout
