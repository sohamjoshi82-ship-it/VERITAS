"""Google Gemini (generativelanguage) provider."""

from __future__ import annotations

import asyncio
import random

import httpx

from app.services.providers.base import RETRYABLE_KINDS, BaseProvider, ProviderError

_PLACEHOLDER_KEYS = {"", "your_api_key_here", "changeme"}


class GeminiProvider(BaseProvider):
    name = "gemini"

    def __init__(self, *, api_key: str, model: str, base_url: str = "https://generativelanguage.googleapis.com/v1beta") -> None:
        self.api_key = (api_key or "").strip()
        self.model = model or "gemini-2.0-flash"
        self.base_url = base_url.rstrip("/")
        self.last_usage = {}

    def is_configured(self) -> bool:
        return self.api_key not in _PLACEHOLDER_KEYS and bool(self.base_url)

    @staticmethod
    def _classify(resp: httpx.Response) -> ProviderError:
        code = resp.status_code
        if code == 429:
            return ProviderError("Gemini quota/rate limit exceeded (429).", kind="rate_limit", status_code=429)
        if code in (401, 403):
            return ProviderError(f"Gemini rejected the API key ({code}).", kind="auth", status_code=code)
        if code >= 500:
            return ProviderError(f"Gemini server error ({code}).", kind="server_error", status_code=code)
        return ProviderError(f"Gemini returned HTTP {code}.", kind="bad_request", status_code=code)

    async def _once(self, system_prompt: str, user_prompt: str, timeout: float) -> str:
        url = f"{self.base_url}/models/{self.model}:generateContent?key={self.api_key}"
        payload = {
            "systemInstruction": {"parts": [{"text": system_prompt}]},
            "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
            "generationConfig": {"temperature": 0.2, "responseMimeType": "application/json"},
        }
        try:
            async with httpx.AsyncClient(timeout=timeout) as client:
                resp = await client.post(url, json=payload)
        except httpx.TimeoutException:
            raise ProviderError("Gemini request timed out.", kind="timeout") from None
        except httpx.RequestError:
            raise ProviderError("Gemini network request failed.", kind="network") from None

        if resp.status_code >= 400:
            raise self._classify(resp)
        try:
            payload = resp.json()
            usage = payload.get("usageMetadata")
            self.last_usage = dict(usage) if isinstance(usage, dict) else {}
            return payload["candidates"][0]["content"]["parts"][0]["text"]
        except (KeyError, IndexError, TypeError) as exc:
            raise ProviderError(
                "Gemini returned an unexpected response structure.", kind="bad_response"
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
                resp = await client.get(f"{self.base_url}/models?key={self.api_key}")
            return 200 <= resp.status_code < 300
        except Exception:
            return False
