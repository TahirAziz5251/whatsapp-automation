import asyncio
import logging
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from app.core.config import settings
from app.api.router import api_router
from app.db.init_db import bootstrap_database

logger = logging.getLogger(__name__)

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Bootstrap and verify database schema, tables, and seeds on startup
    bootstrap_database()
    worker_task = None
    is_local_unbridged = (
        getattr(settings, "POSTGRES_SERVER", "") in ("localhost", "127.0.0.1")
        and "evolution-go" in getattr(settings, "EVOLUTION_API_URL", "")
    )
    if getattr(settings, "ENABLE_OUTBOX_DISPATCHER", True) and not is_local_unbridged:
        from app.workers.outbox_dispatcher import run_outbox_and_reminder_loop
        worker_task = asyncio.create_task(run_outbox_and_reminder_loop())
    try:
        yield
    finally:
        if worker_task:
            worker_task.cancel()
            try:
                await worker_task
            except asyncio.CancelledError:
                pass

app = FastAPI(
    title=settings.PROJECT_NAME,
    version="1.0.0",
    description="Multi-Tenant WhatsApp AI Business Automation, CRM & Operations SaaS",
    openapi_url=f"{settings.API_V1_STR}/openapi.json",
    docs_url=f"{settings.API_V1_STR}/docs",
    redoc_url=f"{settings.API_V1_STR}/redoc",
    lifespan=lifespan
)

# CORS middleware for Next.js frontend
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    logger.exception(f"Unhandled API error on {request.method} {request.url.path}: {exc}")
    return JSONResponse(
        status_code=500,
        content={"detail": f"Internal server error: {type(exc).__name__}"},
    )

# Mount API v1 router
app.include_router(api_router, prefix=settings.API_V1_STR)

@app.get("/")
def root():
    return {
        "product": "GlimsTech AI",
        "description": "Multi-Tenant Clinic Operations & WhatsApp AI SaaS",
        "version": "1.0.0",
        "docs": f"{settings.API_V1_STR}/docs"
    }
