"""LLM provider abstraction (optional enhancement layer).

Import concrete providers from their modules; this package only re-exports the
most commonly used building blocks.
"""

from app.services.providers.base import BaseProvider, ProviderError
from app.services.providers.registry import registry

__all__ = ["BaseProvider", "ProviderError", "registry"]
