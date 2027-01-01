"""Policy-driven routing for optional AI work.

Deterministic assessment remains outside this router and always runs first.
This module chooses a single provider order per request; it never fans a task
out to multiple models. Student data reaches a hosted provider only when both
institution policy and the submission's explicit consent permit it.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import List, Optional

from app.core.config import get_settings
from app.services.providers.base import BaseProvider
from app.services.providers.registry import registry


DETERMINISTIC_TASKS = {
    "ast_extraction", "static_analysis", "rubric_evaluation",
    "sandbox_execution", "evidence_verification", "schema_validation",
}


@dataclass(frozen=True)
class RouteDecision:
    task_type: str
    complexity: str
    context_chars: int
    providers: tuple[BaseProvider, ...]
    reason: str
    privacy_restricted: bool = False


class TaskRouter:
    """Resolve a configurable provider order for one structured task."""

    _DEFAULT_ROUTES = {
        "concept_extraction": {"simple": ["local", "primary", "secondary"], "complex": ["primary", "secondary"]},
        "clarification": {"simple": ["local", "primary", "secondary"], "complex": ["primary", "secondary"]},
        "viva_generation": {"simple": ["local"], "complex": ["primary", "secondary"]},
        "viva_followup": {"simple": ["local"], "complex": ["primary", "secondary"]},
        "practical_generation": {"simple": ["primary", "secondary"], "complex": ["primary", "secondary"]},
        "evidence_summary": {"simple": ["primary", "secondary"], "complex": ["primary", "secondary"]},
    }

    def _routes(self) -> dict:
        raw = get_settings().LLM_TASK_ROUTES_JSON
        if not raw.strip():
            return self._DEFAULT_ROUTES
        try:
            parsed = json.loads(raw)
            if not isinstance(parsed, dict):
                return self._DEFAULT_ROUTES
            routes = {k: dict(v) for k, v in self._DEFAULT_ROUTES.items()}
            for task, complexity_map in parsed.items():
                if isinstance(task, str) and isinstance(complexity_map, dict):
                    routes.setdefault(task, {}).update(
                        {c: values for c, values in complexity_map.items()
                         if c in {"simple", "complex"} and isinstance(values, list)}
                    )
            return routes
        except (ValueError, TypeError):
            return self._DEFAULT_ROUTES

    @staticmethod
    def _is_cloud(provider: BaseProvider) -> bool:
        return provider.name not in {"ollama", "local"}

    async def resolve(
        self,
        task_type: str,
        *,
        complexity: str = "complex",
        context_chars: int = 0,
        sensitive_data: bool = False,
        cloud_consent: bool = False,
    ) -> RouteDecision:
        settings = get_settings()
        task = (task_type or "generic").strip().lower()
        complexity = "simple" if complexity == "simple" else "complex"
        if task in DETERMINISTIC_TASKS:
            return RouteDecision(task, complexity, context_chars, (), "deterministic task")
        if context_chars > max(1024, int(settings.LLM_MAX_CONTEXT_CHARS)):
            return RouteDecision(task, complexity, context_chars, (), "context exceeds configured limit")

        all_routes = self._routes()
        configured = all_routes.get(task) or all_routes.get("concept_extraction")
        names = list(configured.get(complexity, ["primary", "secondary"]))
        mode = (settings.LLM_DEPLOYMENT_MODE or "auto").strip().lower()
        explicit_route = bool(
            settings.LLM_TASK_ROUTES_JSON.strip()
            and task in self._configured_overrides(settings.LLM_TASK_ROUTES_JSON)
        )
        if mode == "local" and not explicit_route:
            if task in {"concept_extraction", "clarification"} and complexity == "simple":
                names = ["local"]
                if settings.LLM_LOCAL_CLOUD_FALLBACK_ENABLED:
                    names += ["primary", "secondary"]
            else:
                names = []
        ordered: List[BaseProvider] = []
        privacy_restricted = False
        seen = set()
        for name in names:
            provider = registry.build_named(str(name))
            if provider is None or not provider.is_configured() or provider.name in seen:
                continue
            seen.add(provider.name)
            # The local layer is reserved for lightweight/simple work. A locally
            # configured legacy primary must not silently become the provider for
            # complex tasks; if no cloud provider is configured, callers degrade
            # through their deterministic path instead.
            if complexity == "complex" and not self._is_cloud(provider):
                continue
            if not registry.is_available(provider.name):
                continue
            if sensitive_data and self._is_cloud(provider):
                if not settings.LLM_CLOUD_STUDENT_DATA_ALLOWED:
                    privacy_restricted = True
                    continue
                if settings.LLM_CLOUD_CONSENT_REQUIRED and not cloud_consent:
                    privacy_restricted = True
                    continue
            # A local inference server is probed with a short cached check before
            # route selection; a cloud provider is called only when needed.
            if not self._is_cloud(provider) and not await registry.check_health(provider):
                continue
            ordered.append(provider)

        reason = "configured task route" if ordered else (
            "cloud blocked by privacy policy or missing consent" if privacy_restricted
            else "no healthy configured provider"
        )
        return RouteDecision(task, complexity, context_chars, tuple(ordered), reason, privacy_restricted)

    @staticmethod
    def _configured_overrides(raw: str) -> dict:
        try:
            parsed = json.loads(raw or "{}")
            return parsed if isinstance(parsed, dict) else {}
        except (TypeError, ValueError):
            return {}


task_router = TaskRouter()
