"""Provider-agnostic LLM interface for VERITAS.

Providers are strictly *optional enhancements*. The core viva workflow never
depends on them: a provider failure may only ever reduce question *quality*,
never availability.
"""

from __future__ import annotations

from abc import ABC, abstractmethod


class ProviderError(Exception):
    """A provider failure classified by kind so callers can react appropriately."""

    def __init__(self, message: str, *, kind: str = "error", status_code: int = 502,
                 provider_code: str | None = None, retry_after_seconds: float | None = None):
        super().__init__(message)
        self.message = message
        self.kind = kind
        self.status_code = status_code
        self.provider_code = provider_code
        self.retry_after_seconds = retry_after_seconds

    def __str__(self) -> str:  # pragma: no cover - trivial
        return self.message


# Kinds that are worth retrying (transient infrastructure problems).
RETRYABLE_KINDS = {"timeout", "network", "server_error"}


class BaseProvider(ABC):
    """Common interface every provider must implement."""

    name: str = "base"
    last_retry_count: int = 0
    # Provider token counts are optional and contain no request text.
    last_usage: dict = {}

    @abstractmethod
    def is_configured(self) -> bool:
        """Whether this provider has enough configuration to be attempted."""

    @abstractmethod
    async def complete_json(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        timeout: float,
        retries: int = 0,
        backoff: float = 0.5,
    ) -> str:
        """Return the raw text payload of a structured JSON completion."""

    @abstractmethod
    async def health_check(self, *, timeout: float = 3.0) -> bool:
        """Best-effort reachability probe. Never raises."""
