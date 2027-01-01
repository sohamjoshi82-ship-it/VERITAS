"""Opt-in smoke tests for configured providers; never part of routine test runs."""

import json
import os

import pytest

from app.services.providers.registry import registry


pytestmark = pytest.mark.asyncio


async def _smoke(provider_name: str) -> None:
    if os.getenv("RUN_LLM_INTEGRATION_TESTS", "").lower() not in {"1", "true", "yes"}:
        pytest.skip("Set RUN_LLM_INTEGRATION_TESTS=true after provider credentials are configured.")
    provider = registry.build_named(provider_name)
    if provider is None or not provider.is_configured():
        pytest.skip(f"Provider {provider_name} is not configured.")
    assert await provider.health_check(timeout=8), f"{provider_name} health check failed"
    raw = await provider.complete_json(
        "Return only a JSON object.",
        'Return exactly an object with boolean property "ok" set to true.',
        timeout=20,
        retries=0,
    )
    assert json.loads(raw).get("ok") is True


async def test_primary_provider_integration_smoke():
    await _smoke("primary")


async def test_secondary_provider_integration_smoke():
    await _smoke("secondary")


async def test_local_ollama_integration_smoke():
    await _smoke("local")
