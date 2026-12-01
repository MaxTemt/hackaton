"""HTTP API агента — контракт для фронтенда (Expo) и голосового модуля."""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field

from ..config import settings
from ..mock_bank.store import FAULT_TARGETS, store
from ..voice.stt import STTError, get_provider
from .audit import audit
from .orchestrator import orchestrator
from .reply import Reply
from .session import sessions

router = APIRouter(prefix="/agent", tags=["agent"])
mock_router = APIRouter(prefix="/mock", tags=["demo controls"])


class CreateSession(BaseModel):
    clientId: int = Field(..., examples=[2000000020])


class MessageIn(BaseModel):
    text: str = Field(..., min_length=1, max_length=2000, examples=["Найди последний платёж ООО Гамма"])
    channel: Literal["text", "voice"] = "text"


class ConfirmationIn(BaseModel):
    draftId: int
    requisitesHash: str
    answer: str = Field(..., examples=["да", "нет"])


class FaultIn(BaseModel):
    target: str = Field(..., examples=["documents"], description="client|balance|counterparties|documents|create|patch|sign|*")
    mode: str = Field(..., examples=["500"], description="500|502|504|401|403|404|422|empty|timeout")
    count: int = Field(-1, description="Сколько раз сработать; -1 — пока не сбросят")


def _session(sid: str):
    s = sessions.get(sid)
    if not s:
        raise HTTPException(404, "Сессия не найдена")
    return s


@router.get("/health")
async def health():
    return {"ok": True, "today": settings.mock_today.isoformat(), "llm": settings.llm_provider, "stt": settings.stt_provider,
            "confirmationTimeoutSec": settings.confirmation_timeout_sec}


@router.get("/clients")
async def list_clients():
    """Список синтетических клиентов для выбора в демо (имитация входа, допущение A1)."""
    return [{"id": c["id"], "name": c["name"], "type": (c.get("type") or {}).get("nameShort"),
             "accounts": len(c.get("accounts") or [])} for c in store.clients.values()]


@router.post("/sessions")
async def create_session(body: CreateSession):
    if body.clientId not in store.clients:
        raise HTTPException(404, "Клиент не найден")
    s = sessions.create(body.clientId)
    r = await orchestrator.start_session(s)
    return {"sessionId": s.id, "clientId": s.client_id, "client": s.client_card, "reply": r.to_dict(s.id)}


@router.get("/sessions/{sid}")
async def get_session(sid: str):
    s = _session(sid)
    orchestrator.expire_if_needed(s)
    d = s.draft
    return {"sessionId": s.id, "clientId": s.client_id,
            "state": "AWAITING_CONFIRMATION" if d and d.state == "AWAITING_CONFIRMATION" else (
                "AWAITING_CLARIFICATION" if s.pending else "IDLE"),
            "pendingQuestion": s.pending.question if s.pending else None,
            "draft": orchestrator.card_of(d) if d else None,
            "scenarios": [{"id": k, "intent": v.intent, "userText": v.userText, "conclusion": v.conclusion} for k, v in s.scenarios.items()]}


@router.post("/sessions/{sid}/messages")
async def post_message(sid: str, body: MessageIn):
    s = _session(sid)
    r = await orchestrator.handle(s, body.text, channel=body.channel)
    return r.to_dict(s.id)


@router.post("/sessions/{sid}/voice")
async def post_voice(sid: str, file: UploadFile = File(...), language: str = Form("ru")):
    """Голосовой ввод: аудио → STT (локально/в контуре) → тот же конвейер, что и текст."""
    s = _session(sid)
    audio = await file.read()
    if not audio:
        raise HTTPException(400, "Пустой аудиофайл")
    provider = get_provider()
    try:
        res = await provider.transcribe(audio, file.content_type or "audio/m4a", language)
    except STTError as e:
        r = Reply(str(e), "error", None, quick_replies=[])
        return r.to_dict(s.id)
    audit.write(session_id=s.id, scenario_id=None, client_id=s.client_id, event_type="VOICE_TRANSCRIBED",
                outputSummary={"provider": res.provider, "chars": len(res.text), "confidence": res.confidence})
    transcript = {"text": res.text, "confidence": res.confidence, "provider": res.provider}
    if not res.text or (res.confidence is not None and res.confidence < settings.stt_min_confidence):
        r = Reply(f"Не расслышал уверенно{': «' + res.text + '»' if res.text else ''}. Повторите, пожалуйста, или напишите текстом.",
                  "clarification", None, transcript=transcript)
        return r.to_dict(s.id)
    r = await orchestrator.handle(s, res.text, channel="voice")
    r.transcript = transcript
    return r.to_dict(s.id)


@router.post("/sessions/{sid}/confirmation")
async def post_confirmation(sid: str, body: ConfirmationIn):
    """Кнопки «Да/Нет» на карточке. Подтверждение привязано к draftId и хэшу реквизитов."""
    s = _session(sid)
    async with s.lock:
        notices = orchestrator.expire_if_needed(s)
        from .nlu import CONFIRM_WORDS, DECLINE_WORDS, _strip_punct, normalize
        a = _strip_punct(normalize(body.answer))
        if a in DECLINE_WORDS and s.draft and s.draft.state == "AWAITING_CONFIRMATION" and s.draft.draft_id == body.draftId:
            r = orchestrator.decline(s, body.answer, reason="user_declined")
        else:
            r = await orchestrator.confirm(s, body.answer, channel="button", draft_id=body.draftId,
                                           requisites_hash=body.requisitesHash)
        r.notices = notices
        if s.draft and s.draft.state == "AWAITING_CONFIRMATION":
            r.state = "AWAITING_CONFIRMATION"
        return r.to_dict(s.id)


@router.get("/sessions/{sid}/events")
async def get_events(sid: str, after: int = 0):
    """Асинхронные уведомления (например, таймаут подтверждения). Фронт опрашивает раз в 2–3 с, пока ждёт подтверждения."""
    s = _session(sid)
    orchestrator.expire_if_needed(s)
    return {"events": s.notices[after:], "next": len(s.notices)}


@router.get("/sessions/{sid}/scenarios/{scid}")
async def get_trace(sid: str, scid: str):
    s = _session(sid)
    sc = s.scenarios.get(scid)
    if not sc:
        raise HTTPException(404, "Сценарий не найден")
    return sc.to_dict()


@router.get("/audit")
async def get_audit(sessionId: str | None = None, scenarioId: str | None = None, eventType: str | None = None):
    return audit.query(sessionId, scenarioId, eventType)


# ---------------- управление mock-средой для демо ----------------
@mock_router.get("/faults")
async def faults():
    return [f.__dict__ for f in store.faults]


@mock_router.post("/faults")
async def set_fault(body: FaultIn):
    if body.target not in FAULT_TARGETS:
        raise HTTPException(400, f"target должен быть одним из {sorted(FAULT_TARGETS)}")
    if body.mode not in {"500", "502", "504", "401", "403", "404", "409", "422", "empty", "timeout"}:
        raise HTTPException(400, "Недопустимый mode")
    store.set_fault(body.target, body.mode, body.count)
    return {"ok": True, "faults": [f.__dict__ for f in store.faults]}


@mock_router.delete("/faults")
async def clear_faults():
    store.clear_faults()
    return {"ok": True}


@mock_router.post("/reset")
async def reset():
    store.reset()
    return {"ok": True}
