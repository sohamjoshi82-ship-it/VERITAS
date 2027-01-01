"""Modular multi-language execution layer.

Execution logic is never hard-coded per call site: every supported language is
described by a :class:`LanguageSpec` in :mod:`app.services.languages.registry`
and executed through the adapters in :mod:`app.services.languages.runner`.

The SQL "language" is described here as well so the assessment/reporting layers
can treat it as just another selectable runtime, but it is executed through a
dedicated, read-only SQLite harness rather than the generic process adapter.
"""

from app.services.languages.registry import (  # noqa: F401
    LANGUAGES,
    LANGUAGE_IDS,
    SQL_LANGUAGE_ID,
    LanguageSpec,
    available_language_ids,
    get_language,
    language_catalog,
    language_starter_code,
)

__all__ = [
    "LANGUAGES",
    "LANGUAGE_IDS",
    "SQL_LANGUAGE_ID",
    "LanguageSpec",
    "available_language_ids",
    "get_language",
    "language_catalog",
    "language_starter_code",
]
