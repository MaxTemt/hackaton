"""Хранилище трейсов сценариев — единственный источник для объяснений (FR-7)."""
from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import datetime
from typing import Any

from ..config import TZ


@dataclass
class Step:
    n: int
    action: str
    endpoint: str | None = None
    method: str | None = None
    params: dict | None = None
    httpStatus: int | None = None
    requestId: str | None = None
    durationMs: int | None = None
    result: str | None = None
    ok: bool = True


@dataclass
class Scenario:
    id: str
    intent: str
    userText: str
    startedAt: str = field(default_factory=lambda: datetime.now(TZ).isoformat(timespec="seconds"))
    steps: list[Step] = field(default_factory=list)
    facts: list[dict] = field(default_factory=list)          # {"text", "source"}
    assumptions: list[str] = field(default_factory=list)
    gaps: list[dict] = field(default_factory=list)            # {"text", "impact"}
    clarifications: list[dict] = field(default_factory=list)  # {"question", "reason"}
    errors: list[dict] = field(default_factory=list)          # {"what", "reason", "endpoint", "httpStatus", "requestId"}
    conclusion: str | None = None
    outcome: str | None = None
    data: dict[str, Any] = field(default_factory=dict)        # ключевые числа (для прогноза и т.п.)

    def step(self, action: str, **kw) -> Step:
        s = Step(n=len(self.steps) + 1, action=action, **kw)
        self.steps.append(s)
        return s

    def fact(self, text: str, source: str | None = None) -> None:
        if not any(f["text"] == text for f in self.facts):
            self.facts.append({"text": text, "source": source})

    def assume(self, text: str) -> None:
        if text not in self.assumptions:
            self.assumptions.append(text)

    def gap(self, text: str, impact: str) -> None:
        if not any(g["text"] == text for g in self.gaps):
            self.gaps.append({"text": text, "impact": impact})

    def to_dict(self) -> dict:
        return asdict(self)
