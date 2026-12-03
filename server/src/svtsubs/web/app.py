import asyncio
import contextlib
from collections.abc import AsyncIterator
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from svtsubs.downloads.jobs import JobNotFoundError, JobRejectedError
from svtsubs.languages import UnknownLanguageError
from svtsubs.services import Services
from svtsubs.svt import NotFoundError, SvtError
from svtsubs.web.api import router

STATIC_DIR = Path(__file__).parent / "static"


def _error(status: int, exc: Exception) -> JSONResponse:
    return JSONResponse(status_code=status, content={"detail": str(exc)})


def create_app(services: Services, run_worker: bool = True) -> FastAPI:
    @contextlib.asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        worker = (
            asyncio.create_task(services.jobs.run_forever()) if run_worker else None
        )
        yield
        if worker is not None:
            worker.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await worker
        await services.aclose()

    app = FastAPI(title="svtsubs", lifespan=lifespan)
    app.state.services = services
    # The TV app runs from the TV's local files, so its requests come from another origin.
    app.add_middleware(
        CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"]
    )
    app.include_router(router)

    async def not_found(request: Request, exc: Exception) -> JSONResponse:
        return _error(404, exc)

    async def bad_gateway(request: Request, exc: Exception) -> JSONResponse:
        return _error(502, exc)

    async def bad_request(request: Request, exc: Exception) -> JSONResponse:
        return _error(400, exc)

    async def rejected(request: Request, exc: Exception) -> JSONResponse:
        return _error(422, exc)

    app.add_exception_handler(NotFoundError, not_found)
    app.add_exception_handler(JobNotFoundError, not_found)
    app.add_exception_handler(SvtError, bad_gateway)
    app.add_exception_handler(JobRejectedError, rejected)
    app.add_exception_handler(UnknownLanguageError, bad_request)
    app.add_exception_handler(ValueError, bad_request)

    tv_dir = services.settings.tv_app_dir
    if tv_dir is not None and tv_dir.is_dir():
        app.mount("/tv", StaticFiles(directory=tv_dir, html=True), name="tv")

    @app.get("/", include_in_schema=False)
    async def index() -> RedirectResponse:
        return RedirectResponse("/downloads/")

    app.mount(
        "/downloads", StaticFiles(directory=STATIC_DIR, html=True), name="downloads"
    )
    return app
