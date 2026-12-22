import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.routes import contests, problems, rooms, ws
from app.core.config import settings
from app.core.redis_client import redis_client
from app.core.snapshot_flush import flush_loop, flush_once
from app.services.runners import available_languages, backend_name

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)-8s %(name)s: %(message)s",
)

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    flush_task = asyncio.create_task(flush_loop())
    logger.info("Tandem backend started")

    yield

    # Persist whatever is in memory before going down, otherwise anything
    # written since the last 30-second flush is lost on restart.
    flush_task.cancel()
    try:
        await flush_task
    except asyncio.CancelledError:
        pass

    try:
        await flush_once()
    except Exception:
        logger.exception("Final snapshot flush failed")

    await redis_client.aclose()
    logger.info("Tandem backend stopped")


app = FastAPI(
    title="Tandem",
    description="Collaborative coding rooms: shared editor, shared whiteboard, sandboxed execution.",
    version="0.1.0",
    lifespan=lifespan,
)

@app.middleware("http")
async def catch_unhandled_errors(request: Request, call_next):
    """Turn an unhandled exception into a JSON 500 inside the middleware stack.

    Starlette's own error handling sits *outside* CORSMiddleware, so a crash
    would otherwise produce a response with no CORS headers. The browser then
    reports it as a CORS failure and the real error never reaches the client,
    which is a genuinely confusing way to debug a backend bug.

    Handling it here, beneath CORS, means the frontend sees an honest 500.
    """
    try:
        return await call_next(request)
    except Exception:
        logger.exception("Unhandled error on %s %s", request.method, request.url.path)
        return JSONResponse(
            status_code=500,
            content={"detail": "The server hit an unexpected error. Check the backend logs."},
        )


# Added last, so it is the outermost middleware and therefore wraps the error
# handler above — every response, including a 500, carries CORS headers.
# Without this a browser frontend cannot call the API at all.
# allow_credentials is deliberately False, which is what makes the default
# wildcard origin usable: a browser refuses a response that allows any origin
# *and* credentials, so permitting both would silently block every request it
# was meant to allow. Nothing here needs credentials -- no cookies, no
# Authorization header -- so turning them off costs nothing and buys an API
# that any frontend origin can call. See cors_origin_list in core/config.py.
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(rooms.router)
app.include_router(ws.router)
app.include_router(problems.router)
app.include_router(contests.router)


@app.get("/", tags=["meta"])
async def root():
    return {"service": "tandem", "status": "ok"}


@app.get("/health", tags=["meta"])
async def health():
    """Report on each service the backend depends on.

    Returns 200 regardless, with a per-dependency breakdown, so the frontend
    can show which container needs starting instead of a blank failure.
    """
    checks: dict[str, dict] = {}

    try:
        await redis_client.ping()
        checks["redis"] = {"ok": True}
    except Exception as exc:
        checks["redis"] = {"ok": False, "detail": str(exc)}

    # Reported under "piston" for the frontend's sake, which has read that key
    # since before there was a choice of runner. The backend actually in use is
    # named alongside it rather than in the key.
    try:
        languages = await available_languages()
        checks["piston"] = {"ok": True, "backend": backend_name(), "languages": languages}
    except Exception as exc:
        checks["piston"] = {"ok": False, "backend": backend_name(), "detail": str(exc)}

    return {"status": "ok" if all(c["ok"] for c in checks.values()) else "degraded",
            "checks": checks}


@app.get("/languages", tags=["meta"])
async def languages():
    """Languages the Run endpoint can currently execute."""
    try:
        return {"languages": await available_languages()}
    except Exception as exc:
        return {"languages": [], "detail": str(exc)}
