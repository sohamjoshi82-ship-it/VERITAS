"""Phase 4/12 — modular LLM provider system tests (offline, no real network)."""

import httpx
import pytest

from app.core.config import get_settings
from app.services.llm_service import LLMService, LLMServiceError
from app.services.providers.base import ProviderError
from app.services.providers.openai_compatible import OpenAICompatibleProvider
from app.services.providers.ollama import OllamaProvider
from app.services.providers.registry import registry


@pytest.fixture(autouse=True)
def _clean_state():
    """Reset the registry singleton and settings cache between tests."""
    registry._failure_until.clear()
    registry._last_error.clear()
    registry._rate_limited.clear()
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()
    registry._failure_until.clear()
    registry._last_error.clear()
    registry._rate_limited.clear()


def _set_env(monkeypatch, **env):
    for key, value in env.items():
        monkeypatch.setenv(key, value)
    get_settings.cache_clear()


# --- registry construction ------------------------------------------------------

def test_registry_builds_ollama_without_api_key(monkeypatch):
    _set_env(
        monkeypatch,
        LLM_PROVIDER="ollama",
        LLM_API_KEY="",
        LLM_MODEL="",
        LLM_BASE_URL="http://host.docker.internal:11434/v1",
    )
    provider = registry.build()
    assert provider is not None
    assert provider.name == "ollama"
    assert provider.model == "qwen3:1.7b"
    # Ollama requires no key — it must count as configured.
    assert provider.is_configured() is True


def test_registry_builds_groq_and_openrouter_from_existing_provider_abstraction(monkeypatch):
    _set_env(monkeypatch, LLM_PROVIDER="groq", LLM_API_KEY="groq-test", LLM_MODEL="", LLM_BASE_URL="")
    primary = registry.build()
    assert primary.name == "groq"
    assert primary.model == "openai/gpt-oss-20b"
    assert primary.base_url == "https://api.groq.com/openai/v1"
    assert primary.is_configured()

    _set_env(
        monkeypatch,
        LLM_SECONDARY_PROVIDER="openrouter",
        LLM_SECONDARY_API_KEY="openrouter-test",
        LLM_SECONDARY_MODEL="z-ai/glm-5.3:free",
        LLM_SECONDARY_BASE_URL="https://openrouter.ai/api/v1",
    )
    secondary = registry.build_named("secondary")
    assert secondary.name == "openrouter"
    assert secondary.model == "z-ai/glm-5.3:free"
    assert secondary.is_configured()


def test_hosted_provider_rejects_insecure_http_endpoint():
    provider = OpenAICompatibleProvider(
        name="groq", base_url="http://api.groq.com/openai/v1", api_key="key",
        model="openai/gpt-oss-20b", require_https=True,
    )
    assert not provider.is_configured()


def test_registry_gemini_not_configured_without_key(monkeypatch):
    _set_env(monkeypatch, LLM_PROVIDER="gemini", LLM_API_KEY="")
    provider = registry.build()
    assert provider is not None and provider.name == "gemini"
    assert provider.is_configured() is False


def test_placeholder_api_key_is_treated_as_unconfigured(monkeypatch):
    _set_env(monkeypatch, LLM_PROVIDER="openai", LLM_API_KEY="your_api_key_here")
    provider = registry.build()
    assert provider.is_configured() is False


def test_registry_reports_single_active_provider_status(monkeypatch):
    _set_env(monkeypatch, LLM_PROVIDER="openai", LLM_API_KEY="sk-test", LLM_BASE_URL="http://x/v1")
    status = registry.status()
    assert status["provider"] == "openai"
    assert status["configured"] is True
    assert status["available"] is True


# --- provider error classification ---------------------------------------------

def _provider():
    return OpenAICompatibleProvider(
        name="openai", base_url="http://x/v1", api_key="sk-test", model="m"
    )


def test_classify_rate_limit_server_error_and_auth():
    p = _provider()
    limited = p._classify("openai", httpx.Response(
        429, json={"error": {"code": "rate_limit_exceeded"}}, headers={"Retry-After": "30"}
    ))
    assert limited.kind == "rate_limit"
    assert limited.provider_code == "rate_limit_exceeded"
    assert limited.retry_after_seconds == 30
    assert p._classify("openai", httpx.Response(500, text="boom")).kind == "server_error"
    assert p._classify("openai", httpx.Response(401, text="nope")).kind == "auth"
    assert p._classify("openai", httpx.Response(400, text="bad")).kind == "bad_request"


def test_health_check_false_without_base_url():
    p = OpenAICompatibleProvider(
        name="ollama", base_url="", api_key="", model="m", requires_key=False
    )
    import asyncio

    assert asyncio.run(p.health_check()) is False


# --- retry / timeout behaviour --------------------------------------------------

@pytest.mark.asyncio
async def test_complete_json_retries_retryable_then_succeeds(monkeypatch):
    p = _provider()
    calls = {"n": 0}

    async def fake_once(system_prompt, user_prompt, timeout):
        calls["n"] += 1
        if calls["n"] == 1:
            raise ProviderError("timed out", kind="timeout")
        return '{"ok": true}'

    monkeypatch.setattr(p, "_once", fake_once)
    result = await p.complete_json("s", "u", timeout=1, retries=1, backoff=0)
    assert result == '{"ok": true}'
    assert calls["n"] == 2


@pytest.mark.asyncio
async def test_complete_json_does_not_retry_auth_errors(monkeypatch):
    p = _provider()
    calls = {"n": 0}

    async def fake_once(system_prompt, user_prompt, timeout):
        calls["n"] += 1
        raise ProviderError("bad creds", kind="auth", status_code=401)

    monkeypatch.setattr(p, "_once", fake_once)
    with pytest.raises(ProviderError) as exc:
        await p.complete_json("s", "u", timeout=1, retries=3, backoff=0)
    assert exc.value.kind == "auth"
    assert calls["n"] == 1


# --- llm_service fallback-first contracts ---------------------------------------

@pytest.mark.asyncio
async def test_enhance_json_returns_none_when_unconfigured(monkeypatch):
    _set_env(monkeypatch, LLM_PROVIDER="gemini", LLM_API_KEY="")
    svc = LLMService()
    assert await svc.enhance_json(system_prompt="s", user_prompt="u") is None


@pytest.mark.asyncio
async def test_enhance_json_never_raises_on_provider_failure(monkeypatch):
    _set_env(
        monkeypatch,
        LLM_PROVIDER="openai",
        LLM_API_KEY="sk-test",
        LLM_BASE_URL="http://x/v1",
        LLM_ENHANCEMENT_ENABLED="true",
        LLM_SECONDARY_PROVIDER="",
        LLM_SECONDARY_API_KEY="",
        LLM_SECONDARY_MODEL="",
        LLM_SECONDARY_BASE_URL="",
    )

    async def boom(self, system_prompt, user_prompt, *, timeout, retries=0, backoff=0.5):
        raise ProviderError("network down", kind="network")

    monkeypatch.setattr(OpenAICompatibleProvider, "complete_json", boom)
    svc = LLMService()
    assert await svc.enhance_json(system_prompt="s", user_prompt="u") is None


@pytest.mark.asyncio
async def test_generate_json_maps_rate_limit_to_429(monkeypatch):
    _set_env(
        monkeypatch, LLM_PROVIDER="openai", LLM_API_KEY="sk-test", LLM_BASE_URL="http://x/v1"
    )

    async def boom(self, system_prompt, user_prompt, *, timeout, retries=0, backoff=0.5):
        raise ProviderError("quota", kind="rate_limit", status_code=429)

    monkeypatch.setattr(OpenAICompatibleProvider, "complete_json", boom)
    svc = LLMService()
    with pytest.raises(LLMServiceError) as exc:
        await svc.generate_json(system_prompt="s", user_prompt="u")
    assert exc.value.status_code == 429


@pytest.mark.asyncio
async def test_generate_json_maps_timeout_to_504(monkeypatch):
    _set_env(
        monkeypatch, LLM_PROVIDER="openai", LLM_API_KEY="sk-test", LLM_BASE_URL="http://x/v1"
    )

    async def boom(self, system_prompt, user_prompt, *, timeout, retries=0, backoff=0.5):
        raise ProviderError("slow", kind="timeout")

    monkeypatch.setattr(OpenAICompatibleProvider, "complete_json", boom)
    svc = LLMService()
    with pytest.raises(LLMServiceError) as exc:
        await svc.generate_json(system_prompt="s", user_prompt="u")
    assert exc.value.status_code == 504


@pytest.mark.asyncio
async def test_generate_json_falls_back_to_demo_cache_on_live_failure(monkeypatch):
    _set_env(
        monkeypatch, LLM_PROVIDER="openai", LLM_API_KEY="sk-test", LLM_BASE_URL="http://x/v1"
    )

    async def boom(self, system_prompt, user_prompt, *, timeout, retries=0, backoff=0.5):
        raise ProviderError("network", kind="network")

    monkeypatch.setattr(OpenAICompatibleProvider, "complete_json", boom)
    svc = LLMService()
    data, source = await svc.generate_json(
        system_prompt="s",
        user_prompt="u",
        demo_sample_key="sample_a",
        cache_task_key="concept_extraction",
    )
    assert source == "demo_cache"
    assert data.get("concepts")


@pytest.mark.asyncio
async def test_mandatory_call_marks_provider_unavailable_after_failure(monkeypatch):
    _set_env(
        monkeypatch, LLM_PROVIDER="openai", LLM_API_KEY="sk-test", LLM_BASE_URL="http://x/v1"
    )

    async def boom(self, system_prompt, user_prompt, *, timeout, retries=0, backoff=0.5):
        raise ProviderError("network", kind="network")

    monkeypatch.setattr(OpenAICompatibleProvider, "complete_json", boom)
    svc = LLMService()
    with pytest.raises(LLMServiceError):
        await svc.generate_json(system_prompt="s", user_prompt="u")  # records the failure
    assert registry.is_available("openai") is False
    # A subsequent enhancement must short-circuit without another attempt.
    assert await svc.enhance_json(system_prompt="s", user_prompt="u") is None


@pytest.mark.asyncio
async def test_optional_enhancement_does_not_disable_provider(monkeypatch):
    """A short-ceiling enhancement timeout must not poison mandatory calls."""
    _set_env(
        monkeypatch,
        LLM_PROVIDER="openai",
        LLM_API_KEY="sk-test",
        LLM_BASE_URL="http://x/v1",
        LLM_ENHANCEMENT_ENABLED="true",
        LLM_SECONDARY_PROVIDER="",
        LLM_SECONDARY_API_KEY="",
        LLM_SECONDARY_MODEL="",
        LLM_SECONDARY_BASE_URL="",
    )

    calls = {"n": 0}

    async def slow(self, system_prompt, user_prompt, *, timeout, retries=0, backoff=0.5):
        calls["n"] += 1
        raise ProviderError("slow", kind="timeout")

    monkeypatch.setattr(OpenAICompatibleProvider, "complete_json", slow)
    svc = LLMService()

    assert await svc.enhance_json(system_prompt="s", user_prompt="u") is None
    # The optional enhancement timeout must NOT disable the provider...
    assert registry.is_available("openai") is True
    # ...so a mandatory call is still attempted (not short-circuited by a cooldown).
    with pytest.raises(LLMServiceError):
        await svc.generate_json(system_prompt="s", user_prompt="u")
    assert calls["n"] == 2


# --- low-level HTTP behaviour (fake transport, still offline) --------------------

class _FakeResponse:
    def __init__(self, status_code: int, payload=None, text: str = ""):
        self.status_code = status_code
        self._payload = payload
        self.text = text

    def json(self):
        return self._payload


def _patch_client(monkeypatch, *, post=None, get=None):
    import app.services.providers.openai_compatible as mod

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, *args, **kwargs):
            return post()

        async def get(self, *args, **kwargs):
            return get()

    monkeypatch.setattr(mod.httpx, "AsyncClient", FakeClient)


@pytest.mark.asyncio
async def test_once_raises_bad_response_on_malformed_payload(monkeypatch):
    _patch_client(
        monkeypatch, post=lambda: _FakeResponse(200, payload={"unexpected": "shape"}, text="{}")
    )
    p = _provider()
    with pytest.raises(ProviderError) as exc:
        await p.complete_json("s", "u", timeout=1, retries=0)
    assert exc.value.kind == "bad_response"


@pytest.mark.asyncio
async def test_once_raises_timeout_kind(monkeypatch):
    _patch_client(monkeypatch, post=lambda: (_ for _ in ()).throw(httpx.TimeoutException("t")))
    p = _provider()
    with pytest.raises(ProviderError) as exc:
        await p.complete_json("s", "u", timeout=1, retries=0)
    assert exc.value.kind == "timeout"


@pytest.mark.asyncio
async def test_once_raises_network_kind(monkeypatch):
    _patch_client(monkeypatch, post=lambda: (_ for _ in ()).throw(httpx.ConnectError("down")))
    p = _provider()
    with pytest.raises(ProviderError) as exc:
        await p.complete_json("s", "u", timeout=1, retries=0)
    assert exc.value.kind == "network"


@pytest.mark.asyncio
async def test_network_exception_does_not_surface_endpoint_query_credentials(monkeypatch):
    secret = "do-not-log-this-key"
    _patch_client(
        monkeypatch,
        post=lambda: (_ for _ in ()).throw(
            httpx.ConnectError(f"failed for https://provider.example/path?key={secret}")
        ),
    )
    provider = OpenAICompatibleProvider(
        name="provider", base_url="https://provider.example/path?key=do-not-log-this-key",
        api_key=secret, model="test-model", require_https=True,
    )
    with pytest.raises(ProviderError) as exc:
        await provider.complete_json("s", "u", timeout=1, retries=0)
    assert secret not in str(exc.value)
    assert exc.value.__cause__ is None


@pytest.mark.asyncio
async def test_health_check_reflects_status_code(monkeypatch):
    p = _provider()
    _patch_client(monkeypatch, get=lambda: _FakeResponse(200, payload={"data": []}))
    assert await p.health_check() is True
    _patch_client(monkeypatch, get=lambda: _FakeResponse(401, text="unauthorized"))
    assert await p.health_check() is False
    _patch_client(monkeypatch, get=lambda: _FakeResponse(503, text="unavailable"))
    assert await p.health_check() is False


def test_cost_is_only_estimated_when_usage_and_dated_rates_exist(monkeypatch):
    _set_env(
        monkeypatch,
        LLM_INPUT_USD_PER_MILLION_TOKENS="0.5",
        LLM_OUTPUT_USD_PER_MILLION_TOKENS="1.0",
        LLM_PRICING_SOURCE="https://provider.example/pricing",
        LLM_PRICING_AS_OF="2026-12-31",
        LLM_SECONDARY_PROVIDER="",
    )
    provider = OpenAICompatibleProvider(
        name="groq", base_url="https://api.groq.com/openai/v1", api_key="k",
        model="openai/gpt-oss-20b", require_https=True,
    )
    input_tokens, output_tokens, estimate = LLMService._usage_cost(
        provider, {"prompt_tokens": 100, "completion_tokens": 25}
    )
    assert (input_tokens, output_tokens) == (100, 25)
    assert estimate == pytest.approx(0.000075)


def test_concurrency_guard_respects_limit(monkeypatch):
    _set_env(monkeypatch, LLM_MAX_CONCURRENCY="2")
    import asyncio

    async def _run():
        guard = registry.concurrency_guard()
        return guard._value

    assert asyncio.run(_run()) == 2


@pytest.mark.asyncio
async def test_disable_thinking_controls_reasoning_effort(monkeypatch):
    captured = {}

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, headers=None, json=None):
            captured["payload"] = json
            return _FakeResponse(200, payload={"choices": [{"message": {"content": "{}"}}]})

    import app.services.providers.openai_compatible as mod

    monkeypatch.setattr(mod.httpx, "AsyncClient", FakeClient)

    thinking_off = OpenAICompatibleProvider(
        name="ollama",
        base_url="http://x/v1",
        api_key="",
        model="qwen3:1.7b",
        requires_key=False,
        supports_response_format=False,
        disable_thinking=True,
    )
    await thinking_off.complete_json("s", "u", timeout=1, retries=0)
    assert captured["payload"]["reasoning_effort"] == "none"
    # Ollama does not support JSON mode, so response_format must stay absent.
    assert "response_format" not in captured["payload"]

    await _provider().complete_json("s", "u", timeout=1, retries=0)
    assert "reasoning_effort" not in captured["payload"]


# --- dedicated local Ollama provider -------------------------------------------

def test_ollama_provider_normalizes_server_root_and_uses_configured_model():
    provider = OllamaProvider(
        base_url="http://localhost:11434/",
        model="qwen3:1.7b",
        max_concurrency=2,
    )
    assert provider.base_url == "http://localhost:11434/v1"
    assert provider.model == "qwen3:1.7b"
    assert provider.name == "ollama"
    assert provider.is_configured()


@pytest.mark.asyncio
async def test_ollama_provider_caps_timeout_and_disables_json_mode(monkeypatch):
    provider = OllamaProvider(
        base_url="http://localhost:11434/v1",
        model="qwen3:1.7b",
        default_timeout=1.25,
    )
    captured = {}

    async def fake_once(system_prompt, user_prompt, timeout):
        captured["timeout"] = timeout
        return '{"ok": true}'

    monkeypatch.setattr(provider, "_once", fake_once)
    assert await provider.complete_json("system", "user", timeout=10) == '{"ok": true}'
    assert captured["timeout"] == 1.25
    assert provider.supports_response_format is False
    assert provider.disable_thinking is True


@pytest.mark.asyncio
async def test_ollama_provider_bounds_concurrent_requests(monkeypatch):
    provider = OllamaProvider(
        base_url="http://localhost:11434/v1",
        model="qwen3:1.7b",
        max_concurrency=1,
    )
    current = 0
    maximum = 0

    async def fake_once(system_prompt, user_prompt, timeout):
        nonlocal current, maximum
        current += 1
        maximum = max(maximum, current)
        await __import__("asyncio").sleep(0.01)
        current -= 1
        return "{}"

    monkeypatch.setattr(provider, "_once", fake_once)
    import asyncio

    await asyncio.gather(
        provider.complete_json("s", "u1", timeout=1),
        provider.complete_json("s", "u2", timeout=1),
    )
    assert maximum == 1


@pytest.mark.asyncio
async def test_ollama_health_check_requires_configured_model(monkeypatch):
    provider = OllamaProvider(
        base_url="http://localhost:11434/v1",
        model="qwen3:1.7b",
    )
    _patch_client(
        monkeypatch,
        get=lambda: _FakeResponse(200, payload={"data": [{"id": "qwen3:1.7b"}]}),
    )
    assert await provider.health_check()

    _patch_client(
        monkeypatch,
        get=lambda: _FakeResponse(200, payload={"data": [{"id": "other-model"}]}),
    )
    assert not await provider.health_check()


