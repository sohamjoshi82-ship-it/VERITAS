import asyncio
from datetime import datetime, timezone

import docker
from fastapi import APIRouter

from app.core.config import get_settings
from app.core.database import ping_mongo
from app.services.llm_service import llm

router = APIRouter(tags=["health"])


def _check_docker() -> bool:
    try:
        client = docker.from_env()
        client.ping()
        return True
    except Exception:
        return False


@router.get("/health")
async def health_check():
    settings = get_settings()
    mongo_ok = await ping_mongo()
    docker_ok = await asyncio.to_thread(_check_docker)
    llm_status = llm.provider_status()

    return {
        "status": "ok" if mongo_ok else "degraded",
        "mongodb": "connected" if mongo_ok else "disconnected",
        "docker_sandbox": "available" if docker_ok else "unavailable",
        "llm_provider": llm_status,
        "sandbox_image": settings.SANDBOX_DOCKER_IMAGE,
        "demo_cache_enabled": settings.LLM_DEMO_CACHE_ENABLED,
        "checked_at": datetime.now(timezone.utc).isoformat(),
    }
