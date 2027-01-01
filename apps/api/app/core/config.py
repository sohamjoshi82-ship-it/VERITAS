from functools import lru_cache
from pathlib import Path
from typing import List
from pydantic_settings import BaseSettings, SettingsConfigDict


def _resolve_root() -> Path:
    """Locate the project root that contains the shared `packages` and `eval`
    directories. Works both in Docker (code mounted at /app) and when running
    the API directly from the repository (apps/api/app/core/config.py)."""
    here = Path(__file__).resolve()
    for candidate in here.parents:
        if (candidate / "packages").is_dir() and (candidate / "eval").is_dir():
            return candidate
    return here.parents[2]


ROOT_DIR = _resolve_root()

# Proctoring: minimum number of browser-reported focus/tab-switch violations
# before a submission is flagged for faculty attention.
PROCTORING_FLAG_THRESHOLD = 3

# Proctoring: marks deducted from the provisional (rubric-derived) mark for each
# recorded focus/tab-switch violation.
PROCTORING_MARK_PENALTY = 5

# Proctoring: number of violations (warnings) before a submission is suspended.
# Once reached, further viva answers / practical runs are blocked pending review.
PROCTORING_SUSPENSION_THRESHOLD = 5


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(ROOT_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # MongoDB
    MONGODB_URI: str = "mongodb://localhost:27017"
    MONGODB_DB_NAME: str = "veritas"

    # API
    API_HOST: str = "0.0.0.0"
    API_PORT: int = 8000
    CORS_ORIGINS: str = "http://localhost:3000"

    # Authentication
    SECRET_KEY: str = "dev-insecure-secret-change-me"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 1440  # 24 hours
    ACTIVATION_TOKEN_EXPIRE_HOURS: int = 72
    PASSWORD_MIN_LENGTH: int = 8

    # Bootstrap accounts / onboarding
    SEED_DEFAULT_ADMIN: bool = True
    ADMIN_EMAIL: str = "admin@university.edu"
    ADMIN_PASSWORD: str = "Admin@12345"
    ADMIN_NAME: str = "University Administrator"
    FACULTY_INVITE_TOKEN: str = "faculty-activation-demo-token"

    # Demo fixture seeding (POST /demo/seed). Disable in real deployments so the
    # curated A/B/C sample data cannot be injected into a production database.
    DEMO_SEED_ENABLED: bool = True

    # LLM and hybrid-intelligence routing. Deterministic assessment always runs
    # regardless of provider availability.
    LLM_DEPLOYMENT_MODE: str = "auto"  # local | online | auto
    LLM_PROVIDER: str = "openai"  # openai | groq | openrouter | gemini | ollama
    LLM_API_KEY: str = ""
    LLM_MODEL: str = "gpt-4o-mini"
    LLM_BASE_URL: str = "https://api.openai.com/v1"
    LLM_TIMEOUT_SECONDS: int = 30
    LLM_DEMO_CACHE_ENABLED: bool = True

    # Optional local Ollama. An explicitly configured LLM_PROVIDER=ollama keeps
    # the legacy LLM_BASE_URL/LLM_MODEL values; these fields allow local + cloud
    # providers to coexist.
    LLM_LOCAL_ENABLED: bool = True
    LLM_LOCAL_BASE_URL: str = ""
    LLM_LOCAL_MODEL: str = ""
    LLM_LOCAL_API_KEY: str = ""
    LLM_LOCAL_TIMEOUT_SECONDS: float = 12.0
    LLM_LOCAL_MAX_CONCURRENCY: int = 1
    LLM_LOCAL_CLOUD_FALLBACK_ENABLED: bool = False

    # Independently configured second hosted provider used only on controlled
    # failover. Supported names currently match the provider registry.
    LLM_SECONDARY_PROVIDER: str = ""
    LLM_SECONDARY_API_KEY: str = ""
    LLM_SECONDARY_MODEL: str = ""
    LLM_SECONDARY_BASE_URL: str = ""
    LLM_SECONDARY_TIMEOUT_SECONDS: float = 30.0
    # Optional per-million-token price data. Blank values keep estimated cost
    # unavailable; never infer a billed amount from missing provider usage.
    LLM_INPUT_USD_PER_MILLION_TOKENS: str = ""
    LLM_OUTPUT_USD_PER_MILLION_TOKENS: str = ""
    LLM_PRICING_SOURCE: str = ""
    LLM_PRICING_AS_OF: str = ""
    LLM_SECONDARY_INPUT_USD_PER_MILLION_TOKENS: str = ""
    LLM_SECONDARY_OUTPUT_USD_PER_MILLION_TOKENS: str = ""
    LLM_SECONDARY_PRICING_SOURCE: str = ""
    LLM_SECONDARY_PRICING_AS_OF: str = ""
    OPENROUTER_HTTP_REFERER: str = ""
    OPENROUTER_APP_TITLE: str = "VERITAS"

    # Cloud processing of student source/answers is opt-in at both institution
    # policy and per-submission consent. Defaults deny transmission.
    LLM_CLOUD_STUDENT_DATA_ALLOWED: bool = False
    LLM_CLOUD_CONSENT_REQUIRED: bool = True

    # JSON map: {"viva_generation":{"complex":["primary","secondary"]}}.
    # Values may name local, primary, secondary, openai, gemini, or ollama.
    LLM_TASK_ROUTES_JSON: str = ""
    LLM_MAX_CONTEXT_CHARS: int = 24000
    LLM_REQUEST_CACHE_ENABLED: bool = True
    LLM_REQUEST_CACHE_TTL_SECONDS: int = 300
    LLM_HEALTH_CACHE_TTL_SECONDS: float = 15.0
    LLM_CIRCUIT_BREAKER_SECONDS: int = 45

    # Fallback-first enhancement controls (Phase 5)
    LLM_ENHANCEMENT_ENABLED: bool = True
    # Hard ceiling before we give up on optional enhancement and keep rule-based results.
    LLM_ENHANCEMENT_TIMEOUT_SECONDS: float = 4.0
    LLM_MAX_RETRIES: int = 1
    LLM_RETRY_BACKOFF_SECONDS: float = 0.5
    # Controlled concurrency: never run more than N inference requests at once.
    LLM_MAX_CONCURRENCY: int = 1
    # After a provider failure, skip it for this many seconds (availability tracking).
    LLM_HEALTH_COOLDOWN_SECONDS: int = 60

    # Sandbox
    SANDBOX_DOCKER_IMAGE: str = "python:3.11-slim"
    SANDBOX_TIMEOUT_SECONDS: int = 5
    SANDBOX_MEMORY_LIMIT: str = "128m"
    SANDBOX_CPU_QUOTA: int = 50000
    SANDBOX_PIDS_LIMIT: int = 32
    SANDBOX_MAX_OUTPUT_BYTES: int = 16384

    # Paths
    PROMPTS_DIR: str = str(ROOT_DIR / "packages" / "prompts")
    EVAL_DIR: str = str(ROOT_DIR / "eval")

    @property
    def cors_origins_list(self) -> List[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]


@lru_cache()
def get_settings() -> Settings:
    return Settings()
