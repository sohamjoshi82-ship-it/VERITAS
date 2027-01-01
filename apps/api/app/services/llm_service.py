"""Validated, privacy-aware orchestration across deterministic/local/cloud AI.

Deterministic work is deliberately performed by callers first. This service
routes optional structured generation, applies the same schema and semantic
validator to every provider, then returns the first acceptable response.
Request prompts are never persisted in metrics or cache keys.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import random
import re
import time
from pathlib import Path
from typing import Any, Callable, Dict, Optional, Tuple, Type, TypeVar

from pydantic import BaseModel, ValidationError

from app.core.config import get_settings
from app.core.errors import VeritasError
from app.services.providers.base import ProviderError
from app.services.providers.registry import registry
from app.services.task_router import task_router

T = TypeVar("T", bound=BaseModel)
OutputValidator = Callable[[Dict[str, Any]], None]

_KIND_TO_STATUS = {
    "timeout": 504, "rate_limit": 429, "auth": 502, "server_error": 502,
    "network": 502, "bad_request": 502, "bad_response": 502,
    "error": 502, "not_configured": 503, "unavailable": 503,
}
_REQUEST_CACHE: Dict[str, tuple[float, Dict[str, Any], str]] = {}
_REQUEST_INFLIGHT: Dict[str, asyncio.Future] = {}


class LLMServiceError(VeritasError):
    def __init__(self, message: str, status_code: int = 502):
        super().__init__(message=message, status_code=status_code, code="LLM_ERROR")


def _extract_json_object(raw_text: str) -> Dict[str, Any]:
    text = raw_text.strip()
    fence_match = re.search(r"\x60\x60\x60(?:json)?\s*([\s\S]*?)\x60\x60\x60", text)
    if fence_match:
        text = fence_match.group(1).strip()
    try:
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass
    start, end = text.find("{"), text.rfind("}")
    if start >= 0 and end > start:
        try:
            parsed = json.loads(text[start:end + 1])
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError as exc:
            raise LLMServiceError(f"LLM returned invalid JSON: {exc}") from exc
    raise LLMServiceError("LLM response did not contain a valid JSON object.")


class LLMService:
    def __init__(self) -> None:
        self._task_metrics: Dict[str, Dict[str, Any]] = {}

    def _metric(self, task: str, *, provider: Optional[str] = None, model: Optional[str] = None,
                latency_ms: float = 0, fallback: bool = False, retries: int = 0,
                cache_hit: bool = False, validation_failure: bool = False,
                success: Optional[bool] = None) -> None:
        row = self._task_metrics.setdefault(task, {
            "requests": 0, "latency_ms_total": 0.0, "provider_calls": {}, "provider_models": {},
            "last_provider": None, "last_model": None,
            "fallbacks": 0, "cache_hits": 0, "validation_failures": 0, "retries": 0,
            "failures": 0, "logical_requests": 0, "input_tokens": 0,
            "output_tokens": 0, "usage_unavailable": 0, "estimated_cost_usd": 0.0,
            "cost_unavailable": 0, "cost_available": 0,
        })
        if provider:
            row["requests"] += 1
            row["latency_ms_total"] += max(0.0, latency_ms)
        row["fallbacks"] += int(fallback)
        row["cache_hits"] += int(cache_hit)
        row["validation_failures"] += int(validation_failure)
        row["retries"] += max(0, int(retries))
        if provider and success is False:
            row["failures"] += 1
        if provider:
            calls = row["provider_calls"]
            calls[provider] = calls.get(provider, 0) + 1
            if model:
                row["provider_models"][provider] = model
            row["last_provider"] = provider
            row["last_model"] = model

    def _touch_request(self, task: str) -> Dict[str, Any]:
        row = self._task_metrics.setdefault(task, {
            "requests": 0, "latency_ms_total": 0.0, "provider_calls": {}, "provider_models": {},
            "last_provider": None, "last_model": None, "fallbacks": 0,
            "cache_hits": 0, "validation_failures": 0, "retries": 0,
            "failures": 0, "logical_requests": 0, "input_tokens": 0,
            "output_tokens": 0, "usage_unavailable": 0, "estimated_cost_usd": 0.0,
            "cost_unavailable": 0, "cost_available": 0,
        })
        row["logical_requests"] += 1
        return row

    def provider_status(self) -> Dict[str, Any]:
        data = registry.status()
        data["task_metrics"] = {
            task: {
                **v,
                "average_latency_ms": round(v["latency_ms_total"] / max(1, v["requests"]), 2),
                "cache_hit_rate": round(100 * v["cache_hits"] / max(1, v["logical_requests"]), 1),
            }
            for task, v in self._task_metrics.items()
        }
        data["request_cache"] = {
            "enabled": bool(get_settings().LLM_REQUEST_CACHE_ENABLED),
            "entries": len(_REQUEST_CACHE),
        }
        return data

    def is_available(self) -> bool:
        return bool(registry.status().get("available"))

    async def detailed_provider_status(self) -> Dict[str, Any]:
        """Admin diagnostic snapshot including a short cached Ollama health probe."""
        data = self.provider_status()
        local = registry.build_named("local")
        data["local_available"] = (
            await registry.check_health(local)
            if local is not None and local.is_configured()
            else False
        )
        secondary = registry.build_named("secondary")
        data["secondary_available"] = bool(
            secondary and secondary.is_configured() and registry.is_available(secondary.name)
        )
        return data

    def _load_demo_cache(self, demo_sample_key: str, task_key: str) -> Optional[Dict[str, Any]]:
        settings = get_settings()
        if not settings.LLM_DEMO_CACHE_ENABLED or not demo_sample_key:
            return None
        cache_path = Path(settings.EVAL_DIR) / "evaluation" / f"{demo_sample_key}_cache.json"
        if not cache_path.exists():
            return None
        try:
            with cache_path.open("r", encoding="utf-8") as f:
                data = json.load(f)
            return data.get(task_key)
        except (OSError, ValueError, TypeError):
            return None

    @staticmethod
    def _materialize(data: Dict[str, Any], response_schema: Optional[Type[T]],
                     validator: Optional[OutputValidator], source: str) -> Tuple[Dict[str, Any], str]:
        if response_schema is not None:
            data = response_schema.model_validate(data).model_dump()
        if validator is not None:
            validator(data)
        return data, source

    @staticmethod
    def _cache_key(task_type: str, system_prompt: str, user_prompt: str,
                   response_schema: Optional[Type[T]]) -> str:
        # Hash only; request text is neither retained nor exposed by diagnostics.
        payload = "\0".join((task_type, system_prompt, user_prompt,
                              getattr(response_schema, "__name__", "dict")))
        return hashlib.sha256(payload.encode("utf-8")).hexdigest()

    @staticmethod
    def _usage_cost(provider, usage: Dict[str, Any]) -> Tuple[Optional[int], Optional[int], Optional[float]]:
        """Return provider-reported token counts and explicitly configured estimate."""
        settings = get_settings()
        input_tokens = usage.get("prompt_tokens", usage.get("input_tokens", usage.get("promptTokenCount")))
        output_tokens = usage.get("completion_tokens", usage.get("output_tokens", usage.get("candidatesTokenCount")))
        try:
            input_tokens = max(0, int(input_tokens)) if input_tokens is not None else None
        except (TypeError, ValueError):
            input_tokens = None
        try:
            output_tokens = max(0, int(output_tokens)) if output_tokens is not None else None
        except (TypeError, ValueError):
            output_tokens = None

        secondary = registry.build_named("secondary")
        is_secondary = bool(
            secondary and secondary.name == getattr(provider, "name", None)
            and secondary.model == getattr(provider, "model", None)
            and getattr(secondary, "base_url", None) == getattr(provider, "base_url", None)
        )
        prefix = "LLM_SECONDARY_" if is_secondary else "LLM_"
        input_rate = getattr(settings, prefix + "INPUT_USD_PER_MILLION_TOKENS")
        output_rate = getattr(settings, prefix + "OUTPUT_USD_PER_MILLION_TOKENS")
        source = getattr(settings, prefix + "PRICING_SOURCE")
        as_of = getattr(settings, prefix + "PRICING_AS_OF")
        estimated = None
        if (input_tokens is not None and output_tokens is not None
                and str(input_rate).strip() and str(output_rate).strip()
                and source.strip() and as_of.strip()):
            try:
                estimated = (
                    input_tokens * float(input_rate) + output_tokens * float(output_rate)
                ) / 1_000_000
            except (TypeError, ValueError):
                estimated = None
        return input_tokens, output_tokens, estimated

    def _record_usage(self, task_type: str, provider) -> Tuple[Optional[int], Optional[int], Optional[float]]:
        input_tokens, output_tokens, estimated_cost = self._usage_cost(
            provider, getattr(provider, "last_usage", {}) or {}
        )
        row = self._task_metrics.setdefault(task_type, {
            "requests": 0, "latency_ms_total": 0.0, "provider_calls": {}, "provider_models": {},
            "last_provider": None, "last_model": None, "fallbacks": 0, "cache_hits": 0,
            "validation_failures": 0, "retries": 0, "failures": 0, "logical_requests": 0,
            "input_tokens": 0, "output_tokens": 0, "usage_unavailable": 0,
            "estimated_cost_usd": 0.0, "cost_unavailable": 0, "cost_available": 0,
        })
        if input_tokens is None or output_tokens is None:
            row["usage_unavailable"] += 1
        else:
            row["input_tokens"] += input_tokens
            row["output_tokens"] += output_tokens
        if estimated_cost is None:
            row["cost_unavailable"] += 1
        else:
            row["estimated_cost_usd"] += estimated_cost
            row["cost_available"] += 1
        return input_tokens, output_tokens, estimated_cost

    def _cache_get(self, key: str) -> Optional[Tuple[Dict[str, Any], str]]:
        now = time.monotonic()
        for k in [k for k, value in _REQUEST_CACHE.items() if now - value[0] > get_settings().LLM_REQUEST_CACHE_TTL_SECONDS]:
            _REQUEST_CACHE.pop(k, None)
        value = _REQUEST_CACHE.get(key)
        return (dict(value[1]), value[2]) if value else None

    def _cache_put(self, key: str, data: Dict[str, Any], source: str) -> None:
        if len(_REQUEST_CACHE) > 256:
            _REQUEST_CACHE.pop(next(iter(_REQUEST_CACHE)))
        _REQUEST_CACHE[key] = (time.monotonic(), dict(data), source)

    async def _singleflight(self, key: str, operation: Callable[[], Any]) -> Any:
        """Coalesce identical concurrent requests without retaining prompt text."""
        future = _REQUEST_INFLIGHT.get(key)
        if future is not None:
            return await asyncio.shield(future)
        future = asyncio.get_running_loop().create_future()
        _REQUEST_INFLIGHT[key] = future
        try:
            result = await operation()
            if not future.done():
                future.set_result(result)
            return result
        except asyncio.CancelledError:
            if not future.done():
                future.cancel()
            raise
        except Exception as exc:
            if not future.done():
                future.set_exception(exc)
                # Mark the owner-side exception as observed if there are no waiters.
                future.exception()
            raise
        finally:
            if _REQUEST_INFLIGHT.get(key) is future:
                _REQUEST_INFLIGHT.pop(key, None)

    async def _run_chain(
        self, system_prompt: str, user_prompt: str, response_schema: Optional[Type[T]],
        validator: Optional[OutputValidator], *, task_type: str, complexity: str,
        sensitive_data: bool, cloud_consent: bool, retries: int,
        timeout_override: Optional[float] = None,
        track_availability: bool = True,
    ) -> Tuple[Dict[str, Any], str]:
        settings = get_settings()
        decision = await task_router.resolve(
            task_type, complexity=complexity, context_chars=len(system_prompt) + len(user_prompt),
            sensitive_data=sensitive_data, cloud_consent=cloud_consent,
        )
        if not decision.providers:
            raise LLMServiceError(
                "No eligible inference provider is available for this task. "
                + decision.reason + "; deterministic results remain available.",
                status_code=503,
            )

        last_error: Optional[Exception] = None
        for index, provider in enumerate(decision.providers):
            started = time.perf_counter()
            validation_failure = False
            try:
                timeout = float(timeout_override) if timeout_override else (
                    float(settings.LLM_LOCAL_TIMEOUT_SECONDS)
                    if provider.name in {"ollama", "local"}
                    else float(settings.LLM_TIMEOUT_SECONDS)
                )
                secondary = registry.build_named("secondary")
                if (
                    index > 0
                    and timeout_override is None
                    and secondary is not None
                    and provider.name == secondary.name
                    and getattr(provider, "model", None) == getattr(secondary, "model", None)
                    and getattr(provider, "base_url", None) == getattr(secondary, "base_url", None)
                ):
                    timeout = float(settings.LLM_SECONDARY_TIMEOUT_SECONDS)
                async with registry.concurrency_guard():
                    raw = await asyncio.wait_for(
                        provider.complete_json(
                            system_prompt, user_prompt, timeout=timeout,
                            retries=max(0, min(retries, settings.LLM_MAX_RETRIES)),
                            backoff=float(settings.LLM_RETRY_BACKOFF_SECONDS),
                        ),
                        timeout=timeout,
                    )
                parsed = _extract_json_object(raw)
                data, _ = self._materialize(parsed, response_schema, validator, "live")
                elapsed = (time.perf_counter() - started) * 1000
                registry.mark_success(provider.name)
                retry_count = int(getattr(provider, "last_retry_count", 0))
                input_tokens, output_tokens, estimated_cost = self._record_usage(task_type, provider)
                self._metric(task_type, provider=provider.name, model=getattr(provider, "model", None), latency_ms=elapsed,
                             fallback=index > 0, retries=retry_count, success=True)
                registry.record_request(provider.name, elapsed, success=True,
                                        retries=retry_count, fallback=index > 0,
                                        input_tokens=input_tokens, output_tokens=output_tokens,
                                        estimated_cost_usd=estimated_cost)
                return data, "live"
            except (ValidationError, LLMServiceError, ValueError, VeritasError) as exc:
                validation_failure = True
                last_error = exc
                elapsed = (time.perf_counter() - started) * 1000
                input_tokens, output_tokens, estimated_cost = self._record_usage(task_type, provider)
                self._metric(task_type, provider=provider.name, model=getattr(provider, "model", None), latency_ms=elapsed,
                             fallback=index > 0, validation_failure=validation_failure, success=False)
                registry.record_request(provider.name, elapsed, success=False,
                                        retries=int(getattr(provider, "last_retry_count", 0)),
                                        fallback=index > 0, validation_failure=validation_failure,
                                        input_tokens=input_tokens, output_tokens=output_tokens,
                                        estimated_cost_usd=estimated_cost)
            except ProviderError as exc:
                last_error = exc
                if track_availability:
                    registry.mark_failure(provider.name, exc)
                elapsed = (time.perf_counter() - started) * 1000
                retry_count = int(getattr(provider, "last_retry_count", 0))
                self._metric(task_type, provider=provider.name, model=getattr(provider, "model", None), latency_ms=elapsed,
                             fallback=index > 0, retries=retry_count, success=False)
                registry.record_request(provider.name, elapsed, success=False,
                                        retries=retry_count, fallback=index > 0)
            except asyncio.CancelledError:
                # Propagate client disconnect/cancellation to the HTTP provider.
                raise
            except asyncio.TimeoutError as exc:
                last_error = ProviderError("Provider request timed out.", kind="timeout")
                if track_availability:
                    registry.mark_failure(provider.name, last_error)
                elapsed = (time.perf_counter() - started) * 1000
                self._metric(task_type, provider=provider.name, model=getattr(provider, "model", None),
                             latency_ms=elapsed, fallback=index > 0, success=False)
                registry.record_request(provider.name, elapsed, success=False, fallback=index > 0)
            except Exception as exc:
                last_error = exc
                registry.mark_failure(provider.name, ProviderError("provider call failed", kind="error"))
                elapsed = (time.perf_counter() - started) * 1000
                self._metric(task_type, provider=provider.name, model=getattr(provider, "model", None),
                             latency_ms=elapsed, fallback=index > 0, success=False)
                registry.record_request(provider.name, elapsed, success=False, fallback=index > 0)
        if isinstance(last_error, LLMServiceError):
            raise last_error
        raise LLMServiceError(
            f"All eligible providers failed for task '{task_type}'.",
            status_code=_KIND_TO_STATUS.get(getattr(last_error, "kind", "error"), 502),
        ) from last_error

    async def generate_json(
        self,
        system_prompt: str,
        user_prompt: str,
        response_schema: Optional[Type[T]] = None,
        demo_sample_key: Optional[str] = None,
        cache_task_key: Optional[str] = None,
        *,
        task_type: str = "generic",
        complexity: str = "complex",
        sensitive_data: bool = False,
        cloud_consent: bool = False,
        validator: Optional[OutputValidator] = None,
        idempotency_key: Optional[str] = None,
    ) -> Tuple[Dict[str, Any], str]:
        """Strict structured generation with route-aware validation/failover."""
        settings = get_settings()
        self._touch_request(task_type)
        fingerprint = self._cache_key(task_type, system_prompt, user_prompt, response_schema)
        cache_key = (
            hashlib.sha256((str(idempotency_key) + "\0" + fingerprint).encode()).hexdigest()
            if idempotency_key else fingerprint
        )
        # Never retain source/answer-derived responses in process cache by default.
        if settings.LLM_REQUEST_CACHE_ENABLED and not sensitive_data:
            cached = self._cache_get(cache_key)
            if cached:
                self._metric(task_type, cache_hit=True)
                return self._materialize(cached[0], response_schema, validator, cached[1])

        try:
            data, source = await self._singleflight(
                cache_key,
                lambda: self._run_chain(
                    system_prompt, user_prompt, response_schema, validator,
                    task_type=task_type, complexity=complexity,
                    sensitive_data=sensitive_data, cloud_consent=cloud_consent,
                    retries=settings.LLM_MAX_RETRIES,
                ),
            )
            if settings.LLM_REQUEST_CACHE_ENABLED and not sensitive_data:
                self._cache_put(cache_key, data, source)
            return data, source
        except (LLMServiceError, ValidationError) as exc:
            if demo_sample_key and cache_task_key:
                cached = self._load_demo_cache(demo_sample_key, cache_task_key)
                if cached is not None:
                    try:
                        data, _ = self._materialize(cached, response_schema, validator, "demo_cache")
                        return data, "demo_cache"
                    except (ValidationError, ValueError, VeritasError):
                        pass
            if isinstance(exc, ValidationError):
                raise LLMServiceError(f"LLM output failed schema validation: {exc}") from exc
            raise

    async def enhance_json(
        self,
        system_prompt: str,
        user_prompt: str,
        response_schema: Optional[Type[T]] = None,
        *,
        timeout: Optional[float] = None,
        demo_sample_key: Optional[str] = None,
        cache_task_key: Optional[str] = None,
        task_type: str = "generic",
        complexity: str = "complex",
        sensitive_data: bool = False,
        cloud_consent: bool = False,
        validator: Optional[OutputValidator] = None,
        idempotency_key: Optional[str] = None,
    ) -> Optional[Tuple[Dict[str, Any], str]]:
        """Optional AI enhancement; failure leaves deterministic output intact."""
        settings = get_settings()
        self._touch_request(task_type)
        if settings.LLM_ENHANCEMENT_ENABLED:
            try:
                fingerprint = self._cache_key(task_type, system_prompt, user_prompt, response_schema)
                key = (
                    hashlib.sha256((str(idempotency_key) + "\0" + fingerprint).encode()).hexdigest()
                    if idempotency_key else fingerprint
                )
                data, source = await self._singleflight(
                    key,
                    lambda: self._run_chain(
                        system_prompt, user_prompt, response_schema, validator,
                        task_type=task_type, complexity=complexity,
                        sensitive_data=sensitive_data, cloud_consent=cloud_consent,
                        retries=0, timeout_override=timeout,
                        track_availability=False,
                    ),
                )
                return data, source
            except (LLMServiceError, ValidationError, ValueError, VeritasError):
                pass

        # Curated demo cache is immutable/local; apply the same output validators.
        if demo_sample_key and cache_task_key:
            cached = self._load_demo_cache(demo_sample_key, cache_task_key)
            if cached is not None:
                try:
                    data, _ = self._materialize(cached, response_schema, validator, "demo_cache")
                    return data, "demo_cache"
                except (ValidationError, ValueError, VeritasError):
                    return None
        return None


llm = LLMService()
