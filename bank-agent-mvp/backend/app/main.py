"""Точка входа: uvicorn app.main:app --host 0.0.0.0 --port 8000

/api/v1/*   — mock ДБО (7 эндпоинтов спецификации)
/agent/*    — API агента для фронтенда и голоса
/mock/*     — переключатели ошибок для демо
/docs       — OpenAPI (Swagger)
"""
from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .agent.orchestrator import orchestrator
from .agent.routes import mock_router, router
from .agent.session import sessions
from .config import settings
from .mock_bank.api import app as mock_app


async def _timeout_sweeper():
    """Фиксирует CONFIRMATION_TIMEOUT даже если пользователь молчит и ничего не присылает."""
    while True:
        await asyncio.sleep(1)
        for s in list(sessions.sessions.values()):
            if s.draft and s.draft.state == "AWAITING_CONFIRMATION" and not s.lock.locked():
                orchestrator.expire_if_needed(s)


@asynccontextmanager
async def lifespan(_: FastAPI):
    task = asyncio.create_task(_timeout_sweeper())
    yield
    task.cancel()


app = FastAPI(title="AI-агент бизнес-банка ИП (MVP)", version="0.1.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=[o.strip() for o in settings.cors_origins.split(",")],
                   allow_methods=["*"], allow_headers=["*"])
app.include_router(router)
app.include_router(mock_router)
app.mount("/api/v1", mock_app)
