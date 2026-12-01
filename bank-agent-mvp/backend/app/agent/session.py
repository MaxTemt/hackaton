"""Состояние сессии: клиент, найденные операции, активный черновик, сценарии и трейсы."""
from __future__ import annotations

import asyncio
import uuid
from dataclasses import dataclass, field
from datetime import datetime

from ..config import TZ
from typing import Any

from .bank_client import BankClient
from .trace import Scenario

# Состояния конечного автомата платежа (п. 5.3 ТЗ)
NEW, DRAFT_CREATED, DRAFT_FILLED, AWAITING, CONFIRMED, SENT, CANCELLED, SEND_FAILED = (
    "NEW", "DRAFT_CREATED", "DRAFT_FILLED", "AWAITING_CONFIRMATION", "CONFIRMED", "SENT", "CANCELLED", "SEND_FAILED")


@dataclass
class Draft:
    draft_id: int
    scenario_id: str
    requisites: dict
    requisites_hash: str
    idem_create: str
    state: str = NEW
    idem_sign: str | None = None
    expires_at: datetime | None = None
    source_doc_id: int | None = None
    warnings: list[str] = field(default_factory=list)
    balance: dict | None = None
    bank_status: dict | None = None
    history: list[dict] = field(default_factory=list)

    def move(self, new_state: str, why: str) -> None:
        allowed = {
            NEW: {DRAFT_CREATED, CANCELLED},
            DRAFT_CREATED: {DRAFT_FILLED, CANCELLED},
            DRAFT_FILLED: {AWAITING, CANCELLED},
            AWAITING: {CONFIRMED, CANCELLED, AWAITING},
            CONFIRMED: {SENT, SEND_FAILED},
        }
        if new_state not in allowed.get(self.state, set()):
            raise RuntimeError(f"Недопустимый переход {self.state} → {new_state}")
        self.history.append({"from": self.state, "to": new_state, "why": why, "at": datetime.now(TZ).isoformat(timespec="seconds")})
        self.state = new_state


@dataclass
class Pending:
    intent: str
    slots: dict
    missing: str
    scenario_id: str
    question: str
    options: list[dict] = field(default_factory=list)


@dataclass
class Session:
    id: str
    client_id: int
    bank: BankClient
    client_card: dict | None = None
    scenarios: dict[str, Scenario] = field(default_factory=dict)
    order: list[str] = field(default_factory=list)
    pending: Pending | None = None
    draft: Draft | None = None
    drafts: dict[int, Draft] = field(default_factory=dict)
    last_search: dict | None = None
    cancelled_draft_ids: set[int] = field(default_factory=set)
    notices: list[dict] = field(default_factory=list)
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    created_at: datetime = field(default_factory=datetime.now)

    def new_scenario(self, intent: str, text: str) -> Scenario:
        sid = f"sc-{len(self.order) + 1:04d}"
        sc = Scenario(id=sid, intent=intent, userText=text)
        self.scenarios[sid] = sc
        self.order.append(sid)
        return sc

    def last_explainable(self) -> Scenario | None:
        for sid in reversed(self.order):
            sc = self.scenarios[sid]
            if sc.intent not in ("EXPLAIN",):
                return sc
        return None


class SessionStore:
    def __init__(self) -> None:
        self.sessions: dict[str, Session] = {}

    def create(self, client_id: int) -> Session:
        sid = f"s-{uuid.uuid4().hex[:8]}"
        s = Session(id=sid, client_id=client_id, bank=BankClient(client_id, sid))
        self.sessions[sid] = s
        return s

    def get(self, sid: str) -> Session | None:
        return self.sessions.get(sid)


sessions = SessionStore()
