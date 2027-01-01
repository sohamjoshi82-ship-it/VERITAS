"""Routing, privacy gates and same-contract failover tests (offline/fake providers)."""

import json

import pytest
from pydantic import BaseModel

from app.core.config import get_settings
from app.services.llm_service import LLMService, LLMServiceError
from app.services.providers.base import BaseProvider, ProviderError
from app.services.providers.registry import registry
from app.services.task_router import TaskRouter


@pytest.fixture(autouse=True)
def _reset_state():
    get_settings.cache_clear()
    registry._failure_until.clear()
    registry._last_error.clear()
    registry._health_cache.clear()
    yield
    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_deterministic_task_never_selects_a_model(monkeypatch):
    router = TaskRouter()
    decision = await router.resolve("evidence_verification", sensitive_data=True)
    assert decision.providers == ()
    assert decision.reason == "deterministic task"


@pytest.mark.asyncio
async def test_sensitive_cloud_requires_policy_and_per_submission_consent(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER", "openai")
    monkeypatch.setenv("LLM_API_KEY", "test-key")
    monkeypatch.setenv("LLM_SECONDARY_PROVIDER", "")
    monkeypatch.setenv("LLM_LOCAL_ENABLED", "false")
    monkeypatch.setenv("LLM_CLOUD_STUDENT_DATA_ALLOWED", "true")
    monkeypatch.setenv("LLM_ENHANCEMENT_ENABLED", "true")
    monkeypatch.setenv("LLM_CLOUD_STUDENT_DATA_ALLOWED", "true")
    monkeypatch.setenv("LLM_CLOUD_CONSENT_REQUIRED", "true")
    get_settings.cache_clear()

    router = TaskRouter()
    denied = await router.resolve(
        "viva_generation", complexity="complex", sensitive_data=True, cloud_consent=False
    )
    assert denied.providers == ()
    assert denied.privacy_restricted is True
    allowed = await router.resolve(
        "viva_generation", complexity="complex", sensitive_data=True, cloud_consent=True
    )
    assert [p.name for p in allowed.providers] == ["openai"]


@pytest.mark.asyncio
async def test_complex_tasks_never_route_to_local_model_but_simple_tasks_can(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER", "ollama")
    monkeypatch.setenv("LLM_DEPLOYMENT_MODE", "auto")
    monkeypatch.setenv("LLM_LOCAL_ENABLED", "true")
    monkeypatch.setenv("LLM_LOCAL_MODEL", "qwen3:1.7b")
    get_settings.cache_clear()
    local = _FakeProvider("ollama", '{"value":"ok"}')
    monkeypatch.setattr(registry, "build_named", lambda name: local if name in {"primary", "local", "ollama"} else None)

    router = TaskRouter()
    complex_decision = await router.resolve("viva_generation", complexity="complex")
    simple_decision = await router.resolve("viva_generation", complexity="simple")

    assert complex_decision.providers == ()
    assert "no healthy configured provider" in complex_decision.reason
    assert [provider.name for provider in simple_decision.providers] == ["ollama"]


class _Output(BaseModel):
    value: str


class _FakeProvider(BaseProvider):
    def __init__(self, name, raw):
        self.name = name
        self.model = name + "-test"
        self.raw = raw
        self.calls = 0

    def is_configured(self):
        return True

    async def complete_json(self, system_prompt, user_prompt, *, timeout, retries=0, backoff=0.5):
        self.calls += 1
        await __import__("asyncio").sleep(0.02)
        return self.raw

    async def health_check(self, *, timeout=3.0):
        return True


@pytest.mark.asyncio
async def test_semantic_validation_failure_fails_over_to_same_contract(monkeypatch):
    monkeypatch.setenv("LLM_TASK_ROUTES_JSON", json.dumps({
        "test_route": {"complex": ["primary", "secondary"]}
    }))
    get_settings.cache_clear()
    primary = _FakeProvider("primary-test", '{"value":"bad"}')
    secondary = _FakeProvider("secondary-test", '{"value":"grounded"}')

    def build_named(name):
        return primary if name == "primary" else secondary if name == "secondary" else None

    monkeypatch.setattr(registry, "build_named", build_named)

    def validate(data):
        if data["value"] != "grounded":
            raise ValueError("not grounded")

    data, source = await LLMService()._run_chain(
        "system", "request", _Output, validate, task_type="test_route",
        complexity="complex", sensitive_data=False, cloud_consent=False, retries=0,
    )
    assert data == {"value": "grounded"}
    assert source == "live"
    assert primary.calls == 1
    assert secondary.calls == 1


@pytest.mark.asyncio
async def test_groq_primary_failure_fails_over_to_openrouter_secondary(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER", "groq")
    monkeypatch.setenv("LLM_API_KEY", "groq-test")
    monkeypatch.setenv("LLM_MODEL", "openai/gpt-oss-20b")
    monkeypatch.setenv("LLM_BASE_URL", "https://api.groq.com/openai/v1")
    monkeypatch.setenv("LLM_SECONDARY_PROVIDER", "openrouter")
    monkeypatch.setenv("LLM_SECONDARY_API_KEY", "openrouter-test")
    monkeypatch.setenv("LLM_SECONDARY_MODEL", "z-ai/glm-5.3:free")
    monkeypatch.setenv("LLM_SECONDARY_BASE_URL", "https://openrouter.ai/api/v1")
    monkeypatch.setenv("LLM_LOCAL_ENABLED", "false")
    get_settings.cache_clear()
    primary = _FakeProvider("groq", '{"value":"bad"}')
    primary.model = "openai/gpt-oss-20b"
    secondary = _FakeProvider("openrouter", '{"value":"grounded"}')
    secondary.model = "z-ai/glm-5.3:free"

    def build_named(name):
        return primary if name == "primary" else secondary if name == "secondary" else None

    monkeypatch.setattr(registry, "build_named", build_named)
    def validate(data):
        if data["value"] != "grounded":
            raise ValueError("not grounded")

    data, source = await LLMService()._run_chain(
        "system", "synthetic task", _Output, validate, task_type="viva_generation",
        complexity="complex", sensitive_data=False, cloud_consent=False, retries=0,
    )
    assert source == "live"
    assert data == {"value": "grounded"}
    assert primary.calls == secondary.calls == 1


@pytest.mark.asyncio
async def test_groq_rate_limit_falls_over_to_openrouter_without_retrying_groq(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER", "groq")
    monkeypatch.setenv("LLM_API_KEY", "test-key")
    monkeypatch.setenv("LLM_SECONDARY_PROVIDER", "openrouter")
    monkeypatch.setenv("LLM_SECONDARY_API_KEY", "test-key")
    monkeypatch.setenv("LLM_LOCAL_ENABLED", "false")
    get_settings.cache_clear()

    class LimitedProvider(_FakeProvider):
        async def complete_json(self, *args, **kwargs):
            self.calls += 1
            raise ProviderError("rate limited", kind="rate_limit", status_code=429)

    primary = LimitedProvider("groq", "{}")
    secondary = _FakeProvider("openrouter", '{"value":"grounded"}')
    monkeypatch.setattr(registry, "build_named", lambda name: primary if name == "primary" else secondary if name == "secondary" else None)

    data, source = await LLMService()._run_chain(
        "system", "request", _Output, lambda data: None,
        task_type="viva_generation", complexity="complex", sensitive_data=False,
        cloud_consent=False, retries=2,
    )
    assert source == "live"
    assert data["value"] == "grounded"
    assert primary.calls == 1
    assert secondary.calls == 1


@pytest.mark.asyncio
async def test_all_cloud_providers_unconfigured_returns_controlled_degradation(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER", "groq")
    monkeypatch.setenv("LLM_API_KEY", "")
    monkeypatch.setenv("LLM_SECONDARY_PROVIDER", "openrouter")
    monkeypatch.setenv("LLM_SECONDARY_API_KEY", "")
    monkeypatch.setenv("LLM_LOCAL_ENABLED", "false")
    get_settings.cache_clear()
    with pytest.raises(LLMServiceError) as exc:
        await LLMService().generate_json(
            "system", "synthetic request", _Output, task_type="viva_generation",
            complexity="complex", sensitive_data=False,
        )
    assert getattr(exc.value, "status_code", None) == 503
    assert "deterministic results remain available" in str(exc.value)


@pytest.mark.asyncio
async def test_safe_non_sensitive_cache_avoids_duplicate_provider_call(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER", "openai")
    monkeypatch.setenv("LLM_API_KEY", "test-key")
    monkeypatch.setenv("LLM_LOCAL_ENABLED", "false")
    get_settings.cache_clear()
    _REQUEST_CACHE_CLEAR = __import__(
        "app.services.llm_service", fromlist=["_REQUEST_CACHE"]
    )._REQUEST_CACHE
    _REQUEST_CACHE_CLEAR.clear()
    provider = _FakeProvider("openai", '{"value":"cached"}')
    monkeypatch.setattr(registry, "build_named", lambda name: provider if name == "primary" else None)
    service = LLMService()
    first = await service.generate_json("s", "u", _Output, task_type="generic", sensitive_data=False)
    second = await service.generate_json("s", "u", _Output, task_type="generic", sensitive_data=False)
    assert first == second == ({"value": "cached"}, "live")
    assert provider.calls == 1


@pytest.mark.asyncio
async def test_concurrent_sensitive_duplicate_requests_are_coalesced(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER", "openai")
    monkeypatch.setenv("LLM_API_KEY", "test-key")
    monkeypatch.setenv("LLM_LOCAL_ENABLED", "false")
    monkeypatch.setenv("LLM_CLOUD_STUDENT_DATA_ALLOWED", "true")
    monkeypatch.setenv("LLM_ENHANCEMENT_ENABLED", "true")
    get_settings.cache_clear()
    provider = _FakeProvider("openai", '{"value":"one call"}')
    monkeypatch.setattr(registry, "build_named", lambda name: provider if name == "primary" else None)
    service = LLMService()
    results = await __import__("asyncio").gather(
        service.enhance_json("s", "identical student prompt", _Output, sensitive_data=True, cloud_consent=True),
        service.enhance_json("s", "identical student prompt", _Output, sensitive_data=True, cloud_consent=True),
    )
    assert results[0] == results[1] == ({"value": "one call"}, "live")
    assert provider.calls == 1
