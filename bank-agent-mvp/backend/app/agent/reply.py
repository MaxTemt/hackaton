"""Структура ответа агента — контракт с фронтендом и голосовым модулем."""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

from .trace import Scenario


@dataclass
class Reply:
    text: str
    kind: str = "answer"   # answer | clarification | confirmation_request | payment_result | error | validation_error | explanation | info
    scenario: Scenario | None = None
    card: dict | None = None
    quick_replies: list[str] = field(default_factory=list)
    state: str = "IDLE"    # IDLE | AWAITING_CLARIFICATION | AWAITING_CONFIRMATION
    notices: list[dict] = field(default_factory=list)
    transcript: dict | None = None

    def to_dict(self, session_id: str) -> dict[str, Any]:
        sc = self.scenario
        sources = []
        if sc:
            for s in sc.steps:
                if s.endpoint:
                    sources.append({"step": s.n, "action": s.action, "endpoint": s.endpoint, "httpStatus": s.httpStatus,
                                    "requestId": s.requestId, "result": s.result, "ok": s.ok})
        return {
            "sessionId": session_id,
            "scenarioId": sc.id if sc else None,
            "intent": sc.intent if sc else None,
            "kind": self.kind,
            "state": self.state,
            "text": self.text,
            "speechText": speech_text(self.text),
            "card": self.card,
            "quickReplies": self.quick_replies,
            "sources": sources,
            "facts": sc.facts if sc else [],
            "assumptions": sc.assumptions if sc else [],
            "gaps": sc.gaps if sc else [],
            "notices": self.notices,
            "transcript": self.transcript,
        }


def speech_text(text: str) -> str:
    """Короткая версия для озвучивания (TTS): первый абзац без технических ссылок и масок."""
    first = text.strip().split("\n\n")[0]
    first = re.sub(r"\(источник[^)]*\)", "", first)
    first = re.sub(r"Источник:.*", "", first)
    first = first.replace("…", "счёт, оканчивающийся на ").replace("BYN", "белорусских рублей")
    first = first.replace("•", "").replace("«", "").replace("»", "")
    return re.sub(r"\s+", " ", first).strip()
