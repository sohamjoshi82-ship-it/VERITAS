import logging

from fastapi import HTTPException, Request, status
from fastapi.responses import JSONResponse

logger = logging.getLogger("veritas")


class VeritasError(Exception):
    def __init__(self, message: str, status_code: int = 400, code: str = "VERITAS_ERROR"):
        self.message = message
        self.status_code = status_code
        self.code = code
        super().__init__(message)


async def veritas_exception_handler(_: Request, exc: VeritasError) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": exc.message, "error_code": exc.code},
    )


async def http_exception_handler(_: Request, exc: HTTPException) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": exc.detail, "error_code": f"HTTP_{exc.status_code}"},
    )


async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    """Catch-all: log the full traceback server-side, return a safe generic message.

    Guarantees stack traces never reach the client and that an unexpected failure
    is never silently swallowed.
    """
    logger.exception(
        "Unhandled error on %s %s", request.method, request.url.path
    )
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={
            "detail": "An unexpected server error occurred. Please try again.",
            "error_code": "INTERNAL_ERROR",
        },
    )

