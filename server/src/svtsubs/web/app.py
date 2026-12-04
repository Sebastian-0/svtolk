import contextlib
from collections.abc import AsyncIterator

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import (
    JSONResponse,
    PlainTextResponse,
    RedirectResponse,
    Response,
)
from fastapi.staticfiles import StaticFiles

from svtsubs.languages import UnknownLanguageError
from svtsubs.services import Services
from svtsubs.svt import NotFoundError, SvtError
from svtsubs.web.api import router


def _error(status: int, exc: Exception) -> JSONResponse:
    return JSONResponse(status_code=status, content={"detail": str(exc)})


def create_app(services: Services) -> FastAPI:
    @contextlib.asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        yield
        await services.aclose()

    app = FastAPI(title="svtsubs", lifespan=lifespan)
    app.state.services = services
    # The TV app runs from the TV's local files, so its requests come from another origin.
    app.add_middleware(
        CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"]
    )
    app.add_middleware(GZipMiddleware, minimum_size=2000)
    app.include_router(router)

    async def not_found(request: Request, exc: Exception) -> JSONResponse:
        return _error(404, exc)

    async def bad_gateway(request: Request, exc: Exception) -> JSONResponse:
        return _error(502, exc)

    async def bad_request(request: Request, exc: Exception) -> JSONResponse:
        return _error(400, exc)

    app.add_exception_handler(NotFoundError, not_found)
    app.add_exception_handler(SvtError, bad_gateway)
    app.add_exception_handler(UnknownLanguageError, bad_request)
    app.add_exception_handler(ValueError, bad_request)

    tv_dir = services.settings.tv_app_dir
    serves_tv = tv_dir is not None and tv_dir.is_dir()
    if serves_tv:
        app.mount("/tv", StaticFiles(directory=tv_dir, html=True), name="tv")

    @app.get("/", include_in_schema=False)
    async def index() -> Response:
        if serves_tv:
            return RedirectResponse("/tv/")
        return PlainTextResponse("svtsubs is running")

    return app
