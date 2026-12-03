from typing import Any, Optional
import uuid
from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import IntegrityError, SQLAlchemyError

from app.core.logging import get_logger

logger = get_logger("exceptions")


class AppException(Exception):
    """Base domain exception for structured, centralized API error responses."""

    def __init__(
        self,
        message: str,
        status_code: int = status.HTTP_400_BAD_REQUEST,
        error_code: str = "APP_ERROR",
        details: Optional[Any] = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.error_code = error_code
        self.details = details


class BadRequestException(AppException):
    """Raised when client input or business preconditions are invalid."""

    def __init__(self, message: str = "Bad request", error_code: str = "BAD_REQUEST", details: Optional[Any] = None):
        super().__init__(message=message, status_code=status.HTTP_400_BAD_REQUEST, error_code=error_code, details=details)


class UnauthorizedException(AppException):
    """Raised when authentication is missing, invalid, or revoked."""

    def __init__(self, message: str = "Unauthorized", error_code: str = "UNAUTHORIZED", details: Optional[Any] = None):
        super().__init__(message=message, status_code=status.HTTP_401_UNAUTHORIZED, error_code=error_code, details=details)


class ForbiddenException(AppException):
    """Raised when an authenticated actor lacks permission for an action."""

    def __init__(self, message: str = "Forbidden", error_code: str = "FORBIDDEN", details: Optional[Any] = None):
        super().__init__(message=message, status_code=status.HTTP_403_FORBIDDEN, error_code=error_code, details=details)


class NotFoundException(AppException):
    """Raised when a requested entity does not exist or is outside tenant scope."""

    def __init__(self, message: str = "Resource not found", error_code: str = "NOT_FOUND", details: Optional[Any] = None):
        super().__init__(message=message, status_code=status.HTTP_404_NOT_FOUND, error_code=error_code, details=details)


class ConflictException(AppException):
    """Raised on duplicate resources, slot collisions, or optimistic state conflicts."""

    def __init__(self, message: str = "Resource conflict", error_code: str = "CONFLICT", details: Optional[Any] = None):
        super().__init__(message=message, status_code=status.HTTP_409_CONFLICT, error_code=error_code, details=details)


def _get_request_id(request: Request) -> str:
    return getattr(request.state, "request_id", None) or request.headers.get("X-Request-Id") or uuid.uuid4().hex


def _error_response(
    status_code: int,
    detail: str,
    error_code: str,
    request_id: str,
    extra: Optional[dict[str, Any]] = None,
) -> JSONResponse:
    payload: dict[str, Any] = {
        "detail": detail,
        "error_code": error_code,
        "request_id": request_id,
    }
    if extra:
        payload.update(extra)
    return JSONResponse(
        status_code=status_code,
        content=payload,
        headers={"X-Request-Id": request_id},
    )


def _is_unique_violation(exc: IntegrityError) -> bool:
    """Return True only when an IntegrityError represents a unique-constraint violation."""
    orig = getattr(exc, "orig", None)
    if orig is not None:
        code = getattr(orig, "sqlstate", None) or getattr(orig, "pgcode", None)
        if code is not None:
            return code == "23505"
        if orig.__class__.__name__ == "UniqueViolation":
            return True
    message = str(orig if orig is not None else exc).lower()
    return any(
        marker in message
        for marker in (
            "unique constraint failed",
            "unique violation",
            "duplicate key value violates unique constraint",
            "duplicate entry",
        )
    )


def register_exception_handlers(app: FastAPI) -> None:
    """Register centralized exception handlers on the FastAPI application."""

    @app.exception_handler(AppException)
    async def app_exception_handler(request: Request, exc: AppException) -> JSONResponse:
        request_id = _get_request_id(request)
        log_fn = logger.error if exc.status_code >= 500 else logger.warning
        log_fn(
            "domain_exception",
            request_id=request_id,
            error_code=exc.error_code,
            status_code=exc.status_code,
            path=request.url.path,
            detail=exc.message,
        )
        extra = {"details": exc.details} if exc.details is not None else None
        return _error_response(exc.status_code, exc.message, exc.error_code, request_id, extra=extra)

    @app.exception_handler(RequestValidationError)
    async def validation_exception_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
        request_id = _get_request_id(request)
        sanitized_errors = []
        for err in exc.errors():
            sanitized_errors.append(
                {
                    "loc": list(err.get("loc", [])),
                    "msg": str(err.get("msg", "Invalid value")),
                    "type": str(err.get("type", "value_error")),
                }
            )
        detail = "Request validation failed."
        if sanitized_errors:
            first_msg = sanitized_errors[0]["msg"]
            if first_msg.lower().startswith("value error,"):
                first_msg = first_msg[len("value error,"):].lstrip()
            if first_msg:
                detail = first_msg
        logger.warning(
            "request_validation_failed",
            request_id=request_id,
            path=request.url.path,
            error_count=len(sanitized_errors),
        )
        return _error_response(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=detail,
            error_code="VALIDATION_ERROR",
            request_id=request_id,
            extra={"errors": sanitized_errors},
        )

    @app.exception_handler(IntegrityError)
    async def integrity_exception_handler(request: Request, exc: IntegrityError) -> JSONResponse:
        request_id = _get_request_id(request)
        if _is_unique_violation(exc):
            logger.warning(
                "database_unique_constraint_conflict",
                request_id=request_id,
                path=request.url.path,
                error=str(exc),
            )
            return _error_response(
                status.HTTP_409_CONFLICT,
                detail="Resource conflict or duplicate record.",
                error_code="INTEGRITY_ERROR",
                request_id=request_id,
            )

        logger.error(
            "database_integrity_error",
            request_id=request_id,
            path=request.url.path,
            error=str(exc),
            exc_info=True,
        )
        return _error_response(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="A database error occurred. Please try again.",
            error_code="DATABASE_ERROR",
            request_id=request_id,
        )

    @app.exception_handler(SQLAlchemyError)
    async def sqlalchemy_exception_handler(request: Request, exc: SQLAlchemyError) -> JSONResponse:
        request_id = _get_request_id(request)
        logger.error(
            "database_error",
            request_id=request_id,
            path=request.url.path,
            error=str(exc),
            exc_info=True,
        )
        return _error_response(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="A database error occurred. Please try again.",
            error_code="DATABASE_ERROR",
            request_id=request_id,
        )

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
        request_id = _get_request_id(request)
        logger.error(
            "unhandled_server_exception",
            request_id=request_id,
            path=request.url.path,
            error=str(exc),
            exc_info=True,
        )
        return _error_response(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal server error.",
            error_code="INTERNAL_SERVER_ERROR",
            request_id=request_id,
        )
