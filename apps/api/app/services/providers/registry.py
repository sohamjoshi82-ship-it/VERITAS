"""Provider registry with bounded health probes, circuit breakers and metrics.

The registry creates providers lazily from environment settings and never stores
request content. Provider names in returned diagnostics are safe to expose to
administrators; credentials and endpoint query strings are never returned.
"""

from __future__ import annotations

import asyncio
import time
from typing import Dict, Optional

from app.core.config import get_settings
from app.services.providers.base import BaseProvider, ProviderError

OLLAMA_DEFAULT_BASE_URL = "http://host.docker.internal:11434/v1"
OLLAMA_DEFAULT_MODEL = "qwen3:1.7b"
OPENAI_DEFAULT_BASE_URL = "https://api.openai.com/v1"
OPENAI_DEFAULT_MODEL = "gpt-4o-mini"
GEMINI_DEFAULT_MODEL = "gemini-2.0-flash"
GROQ_DEFAULT_BASE_URL = "https://api.groq.com/openai/v1"
GROQ_DEFAULT_MODEL = "openai/gpt-oss-20b"
OPENROUTER_DEFAULT_BASE_URL = "https://openrouter.ai/api/v1"
OPENROUTER_DEFAULT_MODEL = "z-ai/glm-5.3:free"


class ProviderRegistry:
    def __init__(self) -> None:
        self._failure_until: Dict[str, float] = {}
        self._last_error: Dict[str, str] = {}
        self._rate_limited: Dict[str, bool] = {}
        self._semaphore: Optional[asyncio.Semaphore] = None
        self._semaphore_loop = None
        self._semaphore_limit = 0
        self._health_cache: Dict[str, tuple[float, bool]] = {}
        self._metrics: Dict[str, Dict[str, float]] = {}

    @staticmethod
    def _openai_compatible(name: str, base_url: str, api_key: str, model: str, *,
                           requires_key: bool = True, disable_thinking: bool = False,
                           extra_headers: Optional[dict] = None,
                           require_https: bool = False) -> BaseProvider:
        from app.services.providers.openai_compatible import OpenAICompatibleProvider
        return OpenAICompatibleProvider(
            name=name, base_url=base_url, api_key=api_key, model=model,
            requires_key=requires_key, supports_response_format=requires_key,
            disable_thinking=disable_thinking, extra_headers=extra_headers,
            require_https=require_https,
        )

    def build_named(self, name: str) -> Optional[BaseProvider]:
        settings = get_settings()
        name = (name or "").strip().lower()
        primary = (settings.LLM_PROVIDER or "openai").strip().lower()

        if name in {"", "none", "deterministic"}:
            return None
        if name == "primary":
            name = primary
        if name == "secondary":
            name = (settings.LLM_SECONDARY_PROVIDER or "").strip().lower()
            if not name:
                return None
            api_key = settings.LLM_SECONDARY_API_KEY
            model = settings.LLM_SECONDARY_MODEL
            base_url = settings.LLM_SECONDARY_BASE_URL
        else:
            api_key = settings.LLM_API_KEY
            model = settings.LLM_MODEL
            base_url = settings.LLM_BASE_URL

        if name == "local":
            if not settings.LLM_LOCAL_ENABLED:
                return None
            # When Ollama is the legacy primary, retain its already configured
            # model and URL unless an explicit local override was provided.
            if primary == "ollama":
                base_url = settings.LLM_LOCAL_BASE_URL or settings.LLM_BASE_URL or OLLAMA_DEFAULT_BASE_URL
                model = settings.LLM_LOCAL_MODEL or settings.LLM_MODEL or OLLAMA_DEFAULT_MODEL
            else:
                base_url = settings.LLM_LOCAL_BASE_URL or OLLAMA_DEFAULT_BASE_URL
                model = settings.LLM_LOCAL_MODEL or OLLAMA_DEFAULT_MODEL
            from app.services.providers.ollama import OllamaProvider
            return OllamaProvider(
                base_url=base_url, model=model, api_key=settings.LLM_LOCAL_API_KEY,
                max_concurrency=settings.LLM_LOCAL_MAX_CONCURRENCY,
                default_timeout=settings.LLM_LOCAL_TIMEOUT_SECONDS,
            )
        if name == "ollama":
            # Explicit legacy provider configuration should keep existing values.
            from app.services.providers.ollama import OllamaProvider
            url = base_url or settings.LLM_LOCAL_BASE_URL or OLLAMA_DEFAULT_BASE_URL
            mdl = model or settings.LLM_LOCAL_MODEL or OLLAMA_DEFAULT_MODEL
            return OllamaProvider(
                base_url=url, model=mdl, api_key=settings.LLM_LOCAL_API_KEY or api_key,
                max_concurrency=settings.LLM_LOCAL_MAX_CONCURRENCY,
                default_timeout=settings.LLM_LOCAL_TIMEOUT_SECONDS,
            )
        if name == "gemini":
            from app.services.providers.gemini import GeminiProvider
            return GeminiProvider(
                api_key=api_key,
                model=model or GEMINI_DEFAULT_MODEL,
                base_url=base_url or "https://generativelanguage.googleapis.com/v1beta",
            )
        if name in {"openai", "openai_compatible", "groq", "openrouter"}:
            compatible_defaults = {
                "groq": (GROQ_DEFAULT_BASE_URL, GROQ_DEFAULT_MODEL),
                "openrouter": (OPENROUTER_DEFAULT_BASE_URL, OPENROUTER_DEFAULT_MODEL),
                "openai": (OPENAI_DEFAULT_BASE_URL, OPENAI_DEFAULT_MODEL),
                "openai_compatible": (OPENAI_DEFAULT_BASE_URL, OPENAI_DEFAULT_MODEL),
            }
            default_url, default_model = compatible_defaults[name]
            extra_headers = {}
            if name == "openrouter":
                settings = get_settings()
                if settings.OPENROUTER_HTTP_REFERER.strip():
                    extra_headers["HTTP-Referer"] = settings.OPENROUTER_HTTP_REFERER.strip()
                if settings.OPENROUTER_APP_TITLE.strip():
                    extra_headers["X-Title"] = settings.OPENROUTER_APP_TITLE.strip()
            return self._openai_compatible(
                "openai" if name == "openai_compatible" else name,
                base_url or default_url,
                api_key,
                model or default_model,
                extra_headers=extra_headers,
                require_https=name in {"groq", "openrouter"},
            )
        return None

    def build(self) -> Optional[BaseProvider]:
        return self.build_named("primary")

    def active_provider(self) -> Optional[BaseProvider]:
        return self.build()

    def is_available(self, name: str) -> bool:
        return time.monotonic() >= self._failure_until.get(name, 0.0)

    def mark_failure(self, name: str, exc: Optional[Exception] = None) -> None:
        settings = get_settings()
        cooldown = max(1, int(settings.LLM_CIRCUIT_BREAKER_SECONDS or settings.LLM_HEALTH_COOLDOWN_SECONDS))
        self._failure_until[name] = time.monotonic() + cooldown
        if isinstance(exc, ProviderError):
            self._last_error[name] = exc.kind
            if exc.kind == "rate_limit":
                self._rate_limited[name] = True
        else:
            self._last_error[name] = "error"

    def mark_success(self, name: str) -> None:
        self._failure_until.pop(name, None)
        self._last_error.pop(name, None)
        self._rate_limited.pop(name, None)

    async def check_health(self, provider: BaseProvider, *, force: bool = False) -> bool:
        now = time.monotonic()
        ttl = max(0.0, float(get_settings().LLM_HEALTH_CACHE_TTL_SECONDS))
        cached = self._health_cache.get(provider.name)
        if not force and cached and now - cached[0] < ttl:
            return cached[1]
        try:
            healthy = await provider.health_check(timeout=min(2.0, float(get_settings().LLM_LOCAL_TIMEOUT_SECONDS)))
        except Exception:
            healthy = False
        self._health_cache[provider.name] = (time.monotonic(), bool(healthy))
        return bool(healthy)

    def _metric(self, provider: str, key: str, amount: float = 1.0) -> None:
        row = self._metrics.setdefault(provider, {"requests": 0, "successes": 0, "failures": 0,
                                                  "retries": 0, "fallbacks": 0,
                                                  "latency_ms_total": 0, "validation_failures": 0})
        row[key] = row.get(key, 0) + amount

    def record_request(self, provider: str, latency_ms: float, *, success: bool,
                       retries: int = 0, fallback: bool = False,
                       validation_failure: bool = False, input_tokens: Optional[int] = None,
                       output_tokens: Optional[int] = None,
                       estimated_cost_usd: Optional[float] = None) -> None:
        self._metric(provider, "requests", 1)
        self._metric(provider, "latency_ms_total", max(0.0, latency_ms))
        self._metric(provider, "retries", retries)
        if fallback:
            self._metric(provider, "fallbacks", 1)
        if validation_failure:
            self._metric(provider, "validation_failures", 1)
        if input_tokens is not None:
            self._metric(provider, "input_tokens", max(0, input_tokens))
        if output_tokens is not None:
            self._metric(provider, "output_tokens", max(0, output_tokens))
        if estimated_cost_usd is not None:
            self._metric(provider, "estimated_cost_usd", max(0.0, estimated_cost_usd))
        if success:
            self._metric(provider, "successes", 1)
        else:
            self._metric(provider, "failures", 1)

    def metrics_snapshot(self) -> Dict[str, Dict[str, float]]:
        return {name: dict(values) for name, values in self._metrics.items()}

    def concurrency_guard(self) -> asyncio.Semaphore:
        loop = asyncio.get_running_loop()
        limit = max(1, int(get_settings().LLM_MAX_CONCURRENCY))
        if self._semaphore is None or self._semaphore_loop is not loop or self._semaphore_limit != limit:
            self._semaphore = asyncio.Semaphore(limit)
            self._semaphore_loop = loop
            self._semaphore_limit = limit
        return self._semaphore

    def status(self) -> Dict[str, object]:
        settings = get_settings()
        provider = self.active_provider()
        name = provider.name if provider else "none"
        configured = bool(provider and provider.is_configured())
        secondary = self.build_named("secondary")
        local = self.build_named("local")
        return {
            "provider": name,
            "model": getattr(provider, "model", None),
            "configured": configured,
            "available": configured and self.is_available(name),
            "rate_limited": bool(self._rate_limited.get(name)),
            "last_error": self._last_error.get(name),
            "secondary_provider": secondary.name if secondary and secondary.is_configured() else None,
            "local_provider": local.name if local and local.is_configured() else None,
            "local_model": getattr(local, "model", None),
            "cloud_student_data_allowed": bool(settings.LLM_CLOUD_STUDENT_DATA_ALLOWED),
            "metrics": self.metrics_snapshot(),
        }


registry = ProviderRegistry()
