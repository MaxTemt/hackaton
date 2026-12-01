"""Автотесты ключевых требований: безопасность подтверждения, сценарии S1–S15, журнал аудита."""
from __future__ import annotations

import asyncio
import os

os.environ["CONFIRMATION_TIMEOUT_SEC"] = "2"
os.environ.setdefault("AUDIT_LOG_PATH", "logs/test_audit.jsonl")

import httpx
import pytest

from app.main import app
from app.mock_bank.store import store


@pytest.fixture
async def c():
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t", timeout=30) as cl:
        await cl.post("/mock/reset")
        yield cl


async def session(c, cid):
    return (await c.post("/agent/sessions", json={"clientId": cid})).json()["sessionId"]


async def say(c, sid, text):
    return (await c.post(f"/agent/sessions/{sid}/messages", json={"text": text})).json()


async def events(c, sid):
    return [e["eventType"] for e in (await c.get("/agent/audit", params={"sessionId": sid})).json()]


async def sign_calls(c, sid):
    return [e for e in (await c.get("/agent/audit", params={"sessionId": sid, "eventType": "API_CALL"})).json()
            if e["endpoint"].endswith("/sign")]


pytestmark = pytest.mark.asyncio


async def test_s1_search(c):
    sid = await session(c, 2000000020)
    r = await say(c, sid, "Найди последний платёж ООО Гамма")
    assert r["card"]["documentId"] == 20095197 and "6 750,80 BYN" in r["text"] and "20095197" in r["text"]


async def test_s2_clarify_then_answer(c):
    sid = await session(c, 2000000020)
    r = await say(c, sid, "Найди последний платёж поставщику")
    assert r["kind"] == "clarification" and "ООО Гамма" in r["text"]
    r = await say(c, sid, "ООО Гамма")
    assert r["card"]["documentId"] == 20095197


async def test_s3_confirm_yes_sends(c):
    sid = await session(c, 2000000020)
    r = await say(c, sid, "Повтори последний платёж ООО Альфа")
    assert r["state"] == "AWAITING_CONFIRMATION" and await sign_calls(c, sid) == []
    assert "Черновик платежа подготовлен. Подтвердите отправку." in r["text"]
    r = await say(c, sid, "да")
    assert r["kind"] == "payment_result" and "Принят банком" in r["text"]
    ev = await events(c, sid)
    assert ev.index("CONFIRMATION_GRANTED") < ev.index("PAYMENT_SENT")


@pytest.mark.parametrize("answer", ["нет", "ок", "наверное", "👍", "давай"])
async def test_no_sign_without_explicit_yes(c, answer):
    sid = await session(c, 2000000020)
    await say(c, sid, "Повтори последний платёж ООО Альфа")
    await say(c, sid, answer)
    assert await sign_calls(c, sid) == []


async def test_s5_timeout(c):
    sid = await session(c, 2000000020)
    await say(c, sid, "Повтори последний платёж ООО Альфа")
    await asyncio.sleep(2.5)
    ev = (await c.get(f"/agent/sessions/{sid}/events")).json()["events"]
    assert ev and ev[0]["type"] == "confirmation_timeout"
    r = await say(c, sid, "да")
    assert await sign_calls(c, sid) == [] and "не отправлен" in r["text"]
    assert "CONFIRMATION_TIMEOUT" in await events(c, sid)


async def test_s6_s7_forecast(c):
    r = await say(c, await session(c, 2000000031), "Хватит ли денег до конца месяца?")
    assert r["card"]["verdict"] == "Хватит" and r["card"]["remaining"] == "183294.00"
    r = await say(c, await session(c, 2000000032), "Хватит ли денег до конца месяца?")
    assert r["card"]["verdict"] == "Не хватит" and r["card"]["remaining"] == "-1295.00"


async def test_s8_empty(c):
    r = await say(c, await session(c, 2000000023), "Найди платежи за октябрь")
    assert "не найдены" in r["text"] and r["quickReplies"]


async def test_s9_error_500_and_explain(c):
    sid = await session(c, 2000000020)
    await c.post("/mock/faults", json={"target": "documents", "mode": "500"})
    r = await say(c, sid, "Найди последний платёж ООО Гамма")
    assert r["kind"] == "error" and "500" not in r["text"]
    await c.delete("/mock/faults")
    r = await say(c, sid, "Почему ты так решил?")
    assert "500" in r["text"] and "requestId" in r["text"]


async def test_s10_s11_validation(c):
    sid = await session(c, 2000000020)
    r = await say(c, sid, "Переведи денег")
    assert "сумму и получателя" in r["text"]
    sid = await session(c, 2000000020)
    r = await say(c, sid, "Переведи −500 BYN ООО Альфа")
    assert r["kind"] == "validation_error"
    assert not [e for e in (await c.get("/agent/audit", params={"sessionId": sid, "eventType": "API_CALL"})).json()
                if e["method"] != "GET"]


async def test_s12_not_in_directory(c):
    r = await say(c, await session(c, 2000000031), "Заплати ООО Сигма 100 BYN")
    assert "нет в вашем справочнике" in r["text"] and r["state"] == "IDLE"


async def test_s13_two_accounts(c):
    sid = await session(c, 2000000030)
    r = await say(c, sid, "Заплати ООО АСТРА 500 BYN")
    assert r["kind"] == "clarification" and "2 счёта" in r["text"]
    r = await say(c, sid, "2")
    assert r["card"]["requisites"]["recipientAccount"] == "BY47BPSB30121962750139400000"


async def test_s14_low_balance_warning(c):
    r = await say(c, await session(c, 2000000022), "Повтори платёж ООО Дзета")
    assert "18,00 BYN" in r["text"] and r["state"] == "AWAITING_CONFIRMATION"


async def test_button_hash_mismatch_rejected(c):
    sid = await session(c, 2000000020)
    r = await say(c, sid, "Повтори последний платёж ООО Альфа")
    bad = (await c.post(f"/agent/sessions/{sid}/confirmation",
                        json={"draftId": r["card"]["draftId"], "requisitesHash": "sha256:bad", "answer": "да"})).json()
    assert bad["kind"] == "confirmation_request" and await sign_calls(c, sid) == []
    ok = (await c.post(f"/agent/sessions/{sid}/confirmation",
                       json={"draftId": r["card"]["draftId"], "requisitesHash": r["card"]["requisitesHash"], "answer": "да"})).json()
    assert ok["kind"] == "payment_result"


async def test_topic_change_cancels(c):
    sid = await session(c, 2000000020)
    await say(c, sid, "Повтори последний платёж ООО Альфа")
    r = await say(c, sid, "Сколько у меня на счетах?")
    assert "не отправлен" in r["text"] and await sign_calls(c, sid) == []


async def test_edit_amount_requires_new_confirmation(c):
    sid = await session(c, 2000000020)
    r1 = await say(c, sid, "Повтори последний платёж ООО Альфа")
    r2 = await say(c, sid, "измени сумму на 900")
    assert r2["card"]["requisites"]["amount"] == "900.00" and r2["card"]["requisitesHash"] != r1["card"]["requisitesHash"]
    stale = (await c.post(f"/agent/sessions/{sid}/confirmation",
                          json={"draftId": r1["card"]["draftId"], "requisitesHash": r1["card"]["requisitesHash"], "answer": "да"})).json()
    assert await sign_calls(c, sid) == [] and stale["kind"] == "confirmation_request"


async def test_mock_api_contract(c):
    # обязательные заголовки, оба формата ошибок, идемпотентность
    tok = (await c.post("/api/v1/auth/token", json={"clientId": 2000000020})).json()["access_token"]
    h = {"Authorization": f"Bearer {tok}", "X-Request-ID": "t1"}
    assert (await c.get("/api/v1/clients/2000000020", headers={"Authorization": f"Bearer {tok}"})).status_code == 400
    assert (await c.get("/api/v1/clients/2000000021", headers=h)).status_code == 403
    r = await c.get("/api/v1/accounts/BY00XXXX/balance", headers=h)
    assert r.status_code == 400 and r.json()["error"]["code"] == "INVALID_IBAN"
    body = {"docType": "PAYDOCBY", "serviceType": "MOBILE_CLIENT", "customerCreatorId": 30700047}
    a = await c.post("/api/v1/clients/2000000020/documents", json=body, headers={**h, "X-Idempotency-Key": "k1"})
    b = await c.post("/api/v1/clients/2000000020/documents", json=body, headers={**h, "X-Idempotency-Key": "k1"})
    assert a.status_code == b.status_code == 201 and a.json() == b.json()
    x = await c.post("/api/v1/clients/2000000020/documents", json={**body, "serviceType": "INTERNET_CLIENT"},
                     headers={**h, "X-Idempotency-Key": "k1"})
    assert x.status_code == 409
    r = await c.get("/api/v1/clients/2000000020/documents", params={"limit": 101}, headers=h)
    assert r.status_code == 400 and "path" in r.json()
