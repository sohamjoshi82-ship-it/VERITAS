import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import get_settings
from app.core.database import close_mongo_connection, connect_to_mongo, db_manager
from app.core.errors import (
    VeritasError,
    http_exception_handler,
    unhandled_exception_handler,
    veritas_exception_handler,
)
from app.routers import (
    admin,
    analytics,
    assessments,
    attempts,
    auth,
    coding,
    demo,
    evidence,
    health,
    intelligence,
    practical,
    students,
    submissions,
    viva,
)
from app.services.auth_service import ensure_indexes, seed_defaults

logger = logging.getLogger("veritas")


@asynccontextmanager
async def lifespan(_: FastAPI):
    await connect_to_mongo()
    try:
        if db_manager.db is not None:
            await ensure_indexes(db_manager.db)
            await seed_defaults(db_manager.db)
    except Exception as exc:  # pragma: no cover - startup resilience
        logger.warning("Startup database initialisation failed: %s", exc)
    yield
    await close_mongo_connection()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="VERITAS API",
        description="AI-powered code understanding and practical verification platform.",
        version="0.2.0",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.add_exception_handler(VeritasError, veritas_exception_handler)
    app.add_exception_handler(HTTPException, http_exception_handler)
    app.add_exception_handler(Exception, unhandled_exception_handler)

    app.include_router(health.router)
    app.include_router(auth.router)
    app.include_router(assessments.router)
    app.include_router(attempts.router)
    app.include_router(coding.router)
    app.include_router(submissions.router)
    app.include_router(viva.router)
    app.include_router(practical.router)
    app.include_router(evidence.router)
    app.include_router(analytics.router)
    app.include_router(students.router)
    app.include_router(admin.router)
    app.include_router(intelligence.router)
    app.include_router(demo.router)

    return app


app = create_app()
