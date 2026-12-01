"""Тесты объединённого проекта: данные для экранов, распознавание через stt-service, ключ доступа."""
from __future__ import annotations

import os

os.environ.setdefault("AUDIT_LOG_PATH", "logs/test_audit.jsonl")

import httpx
import pytest
from fastapi import FastAPI, File, Header, HTTPException, UploadFile

from app.config import settings
from app.main import app
from app.voice import stt as stt_module

STT_KEY = "test-stt-key"


def make_fake_stt(text: str = "Какой у меня баланс?", status: int = 200) -> FastAPI:
    """Повторяет контракт stt-service: POST /transcribe, X-API-Key, формат по расширению файла."""
    fake = FastAPI()

    @fake.post("/transcribe")
    async def transcribe(file: UploadFile = File(...), x_api_key: str | None = Header(None)):
        if x_api_key != STT_KEY:
            raise HTTPException(401, "Invalid or missing API key")
        if not (file.filename or "").lower().endswith((".m4a", ".mp3", ".wav", ".webm", ".ogg")):
            raise HTTPException(400, "Unsupported audio format")
        if status != 200:
            raise HTTPException(status, "No speech detected")
        await file.read()
        return {"text": text, "language": "ru", "language_probability": 0.99, "duration_seconds": 1.5,
                "confidence": 0.9, "durationMs": 1500}

    return fake


@pytest.fixture
def use_stt(monkeypatch):
    def _use(fake_app: FastAPI, key: str = STT_KEY):
        monkeypatch.setattr(settings, "stt_provider", "http")
        monkeypatch.setattr(settings, "stt_http_url", "http://stt/transcribe")
        monkeypatch.setattr(settings, "stt_http_api_key", key)
        monkeypatch.setattr(stt_module, "_http_client",
                            lambda timeout: httpx.AsyncClient(transport=httpx.ASGITransport(app=fake_app), timeout=timeout))
    return _use


@pytest.fixture
async def c():
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t", timeout=30) as cl:
        await cl.post("/mock/reset")
        yield cl


async def session(c, cid=2000000020):
    return (await c.post("/agent/sessions", json={"clientId": cid})).json()["sessionId"]


AUDIO = {"file": ("voice.m4a", b"\x00\x01fake-audio", "audio/m4a")}


async def test_overview_has_screen_data(c):
    sid = await session(c)
    r = await c.get(f"/agent/sessions/{sid}/overview")
    assert r.status_code == 200
    d = r.json()
    assert [a["balance"] for a in d["accounts"]] == [24950.0, 19830.0]
    assert {cp["name"] for cp in d["counterparties"]} >= {"ООО Альфа", "ООО Гамма"}
    assert d["documents"] and {"id", "counterparty", "amount", "status", "docDate", "payerAccount"} <= set(d["documents"][0])
    assert d["gaps"] == []


async def test_overview_partial_failure_is_reported(c):
    sid = await session(c)
    await c.post("/mock/faults", json={"target": "documents", "mode": "500", "count": -1})
    d = (await c.get(f"/agent/sessions/{sid}/overview")).json()
    await c.delete("/mock/faults")
    assert d["documents"] == [] and any("Документы" in g for g in d["gaps"])
    assert len(d["accounts"]) == 2


async def test_stt_endpoint_returns_text(c, use_stt):
    use_stt(make_fake_stt("Найди последний платёж ООО Гамма"))
    r = await c.post("/agent/stt", files=AUDIO, data={"language": "ru"})
    assert r.status_code == 200, r.text
    assert r.json()["text"] == "Найди последний платёж ООО Гамма"
    assert r.json()["durationMs"] == 1500


async def test_stt_extension_from_mime_when_filename_missing(c, use_stt):
    use_stt(make_fake_stt("Какой баланс?"))
    r = await c.post("/agent/stt", files={"file": ("blob", b"abc", "audio/webm")})
    assert r.status_code == 200, r.text


async def test_stt_wrong_key_is_clear_error(c, use_stt):
    use_stt(make_fake_stt(), key="wrong")
    r = await c.post("/agent/stt", files=AUDIO)
    assert r.status_code == 502 and "STT_HTTP_API_KEY" in r.json()["detail"]


async def test_stt_no_speech_gives_empty_text(c, use_stt):
    use_stt(make_fake_stt(status=422))
    r = await c.post("/agent/stt", files=AUDIO)
    assert r.status_code == 200 and r.json()["text"] == ""


async def test_stt_service_down(c, monkeypatch):
    monkeypatch.setattr(settings, "stt_provider", "http")
    monkeypatch.setattr(settings, "stt_http_url", "http://127.0.0.1:9/transcribe")
    r = await c.post("/agent/stt", files=AUDIO)
    assert r.status_code == 502 and "недоступен" in r.json()["detail"]


async def test_voice_goes_through_agent(c, use_stt):
    use_stt(make_fake_stt("Какой у меня баланс?"))
    sid = await session(c)
    r = (await c.post(f"/agent/sessions/{sid}/voice", files=AUDIO, data={"language": "ru"})).json()
    assert r["transcript"]["text"] == "Какой у меня баланс?"
    assert r["intent"] == "CHECK_BALANCE" and r["card"]["type"] == "balances"


async def test_voice_cannot_confirm_payment_with_low_confidence(c, monkeypatch, use_stt):
    sid = await session(c)
    r = (await c.post(f"/agent/sessions/{sid}/messages", json={"text": "Повтори последний платёж ООО Гамма"})).json()
    assert r["state"] == "AWAITING_CONFIRMATION"
    fake = make_fake_stt("да")

    @fake.post("/low")
    async def low(file: UploadFile = File(...)):
        return {"text": "да", "confidence": 0.2}

    use_stt(fake)
    monkeypatch.setattr(settings, "stt_http_url", "http://stt/low")
    r = (await c.post(f"/agent/sessions/{sid}/voice", files=AUDIO)).json()
    assert r["kind"] == "clarification"
    st = (await c.get(f"/agent/sessions/{sid}")).json()
    assert st["state"] == "AWAITING_CONFIRMATION"


async def test_agent_api_key(c, monkeypatch):
    monkeypatch.setattr(settings, "agent_api_key", "secret-key")
    assert (await c.get("/agent/health")).status_code == 200
    assert (await c.get("/agent/clients")).status_code == 401
    assert (await c.get("/agent/clients", headers={"X-API-Key": "nope"})).status_code == 401
    assert (await c.get("/agent/clients", headers={"X-API-Key": "secret-key"})).status_code == 200
    assert (await c.post("/mock/reset")).status_code == 401
