"""Структурированный журнал аудита: одна JSON-запись на событие (п. 9.2 ТЗ).

Это запись операций агента, а не транскрипт диалога. Токены и ключи не логируются.
"""
from __future__ import annotations

import json
import threading
from datetime import datetime
from pathlib import Path
from typing import Any

from ..config import TZ, settings

EVENT_TYPES = {
    "SESSION_STARTED", "REQUEST_RECEIVED", "INTENT_DETECTED", "CLARIFICATION_ASKED", "PLAN_CREATED",
    "API_CALL", "API_RESULT", "API_ERROR", "VALIDATION_FAILED", "DRAFT_CREATED", "DRAFT_FILLED",
    "CONFIRMATION_REQUESTED", "CONFIRMATION_GRANTED", "CONFIRMATION_DECLINED", "CONFIRMATION_TIMEOUT",
    "CONFIRMATION_REPEATED", "PAYMENT_SENT", "PAYMENT_FAILED", "RESULT_GIVEN", "EXPLANATION_GIVEN",
    "VOICE_TRANSCRIBED", "ACCESS_DENIED",
}


class AuditLog:
    def __init__(self, path: Path | None = None):
        self.path = Path(path or settings.audit_log_path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._mem: list[dict[str, Any]] = []

    def write(self, *, session_id: str, scenario_id: str | None, client_id: int | None, event_type: str, **extra: Any) -> dict:
        assert event_type in EVENT_TYPES, event_type
        rec: dict[str, Any] = {
            "timestamp": datetime.now(TZ).isoformat(timespec="milliseconds"),
            "sessionId": session_id,
            "scenarioId": scenario_id,
            "clientId": client_id,
            "eventType": event_type,
        }
        rec.update({k: v for k, v in extra.items() if v is not None})
        line = json.dumps(rec, ensure_ascii=False, default=str)
        with self._lock:
            self._mem.append(rec)
            with self.path.open("a", encoding="utf-8") as f:
                f.write(line + "\n")
        return rec

    def query(self, session_id: str | None = None, scenario_id: str | None = None, event_type: str | None = None) -> list[dict]:
        with self._lock:
            items = list(self._mem)
        return [r for r in items
                if (session_id is None or r["sessionId"] == session_id)
                and (scenario_id is None or r["scenarioId"] == scenario_id)
                and (event_type is None or r["eventType"] == event_type)]


audit = AuditLog()
