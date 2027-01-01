"""Ollama provider using its OpenAI-compatible local API.

Ollama is an optional local inference layer. It shares request/response parsing
and error classification with the OpenAI-compatible provider while adding a
per-instance concurrency bound and a provider-specific timeout ceiling.
"""

from __future__ import annotations

import asyncio
from typing import Optional
from urllib.parse import urlparse

import httpx

from app.services.providers.openai_compatible import OpenAICompatibleProvider


class OllamaProvider(OpenAICompatibleProvider):
    """OpenAI-compatible adapter for an Ollama server.

    ``base_url`` may be the server root (``http://localhost:11434``) or its
    OpenAI-compatible API root (``http://localhost:11434/v1``). The model is
    always supplied explicitly so routing can reuse the deployment's setting.
    """

    def __init__(
        self,
        *,
        base_url: str,
        model: str,
        api_key: str = "",
        max_concurrency: int = 1,
        default_timeout: Optional[float] = None,
    ) -> None:
        normalized_url = (base_url or "").rstrip("/")
        if normalized_url and not normalized_url.endswith("/v1"):
            normalized_url = f"{normalized_url}/v1"
        super().__init__(
            name="ollama",
            base_url=normalized_url,
            api_key=api_key or "",
            model=model,
            requires_key=False,
            supports_response_format=False,
            disable_thinking=True,
        )
        self.max_concurrency = max(1, int(max_concurrency))
        self.default_timeout = (
            max(0.01, float(default_timeout)) if default_timeout is not None else None
        )
        self._semaphore: Optional[asyncio.Semaphore] = None
        self._semaphore_loop = None

    def _request_semaphore(self) -> asyncio.Semaphore:
        """Create the semaphore lazily so the provider works across test loops."""
        loop = asyncio.get_running_loop()
        if self._semaphore is None or self._semaphore_loop is not loop:
            self._semaphore = asyncio.Semaphore(self.max_concurrency)
            self._semaphore_loop = loop
        return self._semaphore

    def is_configured(self) -> bool:
        if not super().is_configured() or not self.model:
            return False
        parsed = urlparse(self.base_url)
        local_hosts = {"localhost", "127.0.0.1", "::1", "host.docker.internal"}
        # A remote inference endpoint is accepted only over TLS with an explicit
        # bearer credential; local host-only Ollama stays private and keyless.
        return parsed.hostname in local_hosts or (
            parsed.scheme == "https" and bool(self.api_key.strip())
        )

    async def complete_json(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        timeout: float,
        retries: int = 0,
        backoff: float = 0.5,
    ) -> str:
        if self.default_timeout is not None:
            timeout = min(float(timeout), self.default_timeout)
        async with self._request_semaphore():
            return await super().complete_json(
                system_prompt,
                user_prompt,
                timeout=timeout,
                retries=retries,
                backoff=backoff,
            )

    async def health_check(self, *, timeout: float = 3.0) -> bool:
        """Check reachability and ensure the configured model is available.

        Ollama's OpenAI-compatible ``/v1/models`` response contains model IDs.
        A reachable server without the selected model is not considered ready.
        This method intentionally never raises.
        """
        if not self.is_configured() or not self.model:
            return False
        try:
            async with httpx.AsyncClient(timeout=timeout) as client:
                response = await client.get(f"{self.base_url}/models", headers=self._headers())
            if response.status_code >= 400:
                return False
            payload = response.json()
            data = payload.get("data") if isinstance(payload, dict) else None
            if not isinstance(data, list):
                return False
            model_ids = {
                item.get("id")
                for item in data
                if isinstance(item, dict) and isinstance(item.get("id"), str)
            }
            return self.model in model_ids
        except Exception:
            return False
