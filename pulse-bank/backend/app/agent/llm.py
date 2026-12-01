"""Опциональная ЛОКАЛЬНАЯ модель (Ollama) — fallback для классификации неопознанных реплик.

По умолчанию выключено (LLM_PROVIDER=none). Публичные LLM-сервисы не используются:
данные банка не должны покидать защищённый контур (раздел 5 ТЗ). Модель НЕ получает
данные клиента и НЕ может вызывать изменяющие методы — она только возвращает имя намерения.
"""
from __future__ import annotations

import json

import httpx

from ..config import settings

INTENTS = ["SEARCH_TRANSACTION", "REPEAT_PAYMENT", "CREATE_PAYMENT", "CHECK_BALANCE", "FORECAST_BALANCE",
           "LIST_COUNTERPARTIES", "EXPLAIN", "OUT_OF_SCOPE"]

PROMPT = ("Ты классификатор намерений банковского ассистента для ИП. Верни JSON {\"intent\": одно из "
          + ", ".join(INTENTS) + "}. Реплика пользователя: ")


async def classify_intent(text: str) -> str | None:
    if settings.llm_provider != "ollama":
        return None
    try:
        async with httpx.AsyncClient(timeout=8) as c:
            r = await c.post(f"{settings.ollama_url}/api/chat", json={
                "model": settings.ollama_model, "stream": False, "format": "json",
                "messages": [{"role": "user", "content": PROMPT + text[:500]}]})
            r.raise_for_status()
            intent = json.loads(r.json()["message"]["content"]).get("intent")
            return intent if intent in INTENTS and intent != "OUT_OF_SCOPE" else None
    except Exception:
        return None
