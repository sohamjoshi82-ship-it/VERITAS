"""OpenAI-compatible chat-completions provider.

This one implementation serves both OpenAI and Ollama, because Ollama exposes an
OpenAI-compatible endpoint at ``{host}/v1``. Differences (auth header, JSON-mode
support) are expressed via constructor flags rather than a separate class.
"""

from __future__ import annotations

import asyncio
import random
import re
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime

import httpx

from app.services.providers.base import RETRYABLE_KINDS, BaseProvider, ProviderError

_PLACEHOLDER_KEYS = {"", "your_api_key_here", "changeme"}


class OpenAICompatibleProvider(BaseProvider):
    def __init__(
        self,
        *,
        name: str,
        base_url: str,
        api_key: str,
        model: str,
        requires_key: bool = True,
        supports_response_format: bool = True,
        disable_thinking: bool = False,
        extra_headers: dict | None = None,
        require_https: bool = False,
    ) -> None:
        self.name = name
        self.base_url = (base_url or "").rstrip("/")
        self.api_key = api_key or ""
        self.model = model
        self.requires_key = requires_key
        self.supports_response_format = supports_response_format
        # Reasoning models (e.g. qwen3) emit a long hidden chain-of-thought before
        # answering. On slow local hardware that dominates latency, so we ask for a
        # direct answer instead. Ignored by providers/models that do not reason.
        self.disable_thinking = disable_thinking
        self.extra_headers = dict(extra_headers or {})
        self.require_https = require_https
        self.last_usage = {}

    def is_configured(self) -> bool:
        if self.requires_key and (self.api_key or "").strip() in _PLACEHOLDER_KEYS:
            return False
        if not self.base_url:
            return False
        return not self.require_https or self.base_url.lower().startswith("https://")

    def _headers(self) -> dict:
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        headers.update(self.extra_headers)
        return headers

    @staticmethod
    def _classify(name: str, resp: httpx.Response) -> ProviderError:
        code = resp.status_code
        provider_code = None
        try:
            body = resp.json()
            error = body.get("error") if isinstance(body, dict) else None
            raw_code = (error.get("code") or error.get("type") or error.get("error_type")) if isinstance(error, dict) else None
            if raw_code is not None and re.fullmatch(r"[A-Za-z0-9_.-]{1,60}", str(raw_code)):
                provider_code = str(raw_code)
        except (ValueError, TypeError):
            pass
        retry_after = None
        retry_value = resp.headers.get("Retry-After")
        if retry_value:
            try:
                retry_after = max(0.0, float(retry_value))
            except ValueError:
                try:
                    retry_date = parsedate_to_datetime(retry_value)
                    if retry_date.tzinfo is None:
                        retry_date = retry_date.replace(tzinfo=timezone.utc)
                    retry_after = max(0.0, (retry_date - datetime.now(timezone.utc)).total_seconds())
                except (TypeError, ValueError, OverflowError):
                    retry_after = None
        if code == 429:
            return ProviderError(f"{name} rate limit exceeded (429).", kind="rate_limit", status_code=429,
                                 provider_code=provider_code, retry_after_seconds=retry_after)
        if code in (401, 403):
            return ProviderError(f"{name} rejected the credentials ({code}).", kind="auth", status_code=code,
                                 provider_code=provider_code, retry_after_seconds=retry_after)
        if code >= 500:
            return ProviderError(f"{name} server error ({code}).", kind="server_error", status_code=code,
                                 provider_code=provider_code, retry_after_seconds=retry_after)
        return ProviderError(f"{name} returned HTTP {code}.", kind="bad_request", status_code=code,
                             provider_code=provider_code, retry_after_seconds=retry_after)

    async def _once(self, system_prompt: str, user_prompt: str, timeout: float) -> str:
        url = f"{self.base_url}/chat/completions"
        payload = {
            "model": self.model,
            "temperature": 0.2,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
        }
        if self.supports_response_format:
            payload["response_format"] = {"type": "json_object"}
        if self.disable_thinking:
            payload["reasoning_effort"] = "none"
        try:
            async with httpx.AsyncClient(timeout=timeout) as client:
                resp = await client.post(url, headers=self._headers(), json=payload)
        except httpx.TimeoutException:
            raise ProviderError(f"{self.name} request timed out.", kind="timeout") from None
        except httpx.RequestError:
            # Do not include exception URLs: custom endpoint URLs can carry
            # credentials in query strings.
            raise ProviderError(f"{self.name} network request failed.", kind="network") from None

        if resp.status_code >= 400:
            raise self._classify(self.name, resp)
        try:
            payload = resp.json()
            usage = payload.get("usage")
            self.last_usage = dict(usage) if isinstance(usage, dict) else {}
            return payload["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError) as exc:
            raise ProviderError(
                f"{self.name} returned an unexpected response structure.", kind="bad_response"
            ) from exc

    async def complete_json(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        timeout: float,
        retries: int = 0,
        backoff: float = 0.5,
    ) -> str:
        attempt = 0
        self.last_retry_count = 0
        self.last_usage = {}
        while True:
            try:
                result = await self._once(system_prompt, user_prompt, timeout)
                self.last_retry_count = attempt
                return result
            except ProviderError as exc:
                if exc.kind in RETRYABLE_KINDS and attempt < retries:
                    attempt += 1
                    self.last_retry_count = attempt
                    delay = backoff * (2 ** (attempt - 1)) * random.uniform(0.75, 1.25)
                    await asyncio.sleep(min(10.0, delay))
                    continue
                raise

    async def health_check(self, *, timeout: float = 3.0) -> bool:
        if not self.is_configured():
            return False
        try:
            async with httpx.AsyncClient(timeout=timeout) as client:
                resp = await client.get(f"{self.base_url}/models", headers=self._headers())
            return 200 <= resp.status_code < 300
        except Exception:
            return False
