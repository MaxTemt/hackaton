"""Mock API ДБО: 7 эндпоинтов спецификации + выдача тестового JWT.

Воспроизводит оба формата ошибок, идемпотентность, статусы документов и
переключатели ошибок (500/502/504/пустой список и др.) для демонстрации.
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import json
import re
import time
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from ..config import TZ, settings
from .store import FINAL_STATUSES, PATCHABLE, READ_ONLY, REQUIRED_FOR_SIGN, STATUS, store

app = FastAPI(title="Mock ДБО API (синтетические данные)", version="1.0")

ERR_NAMES = {400: "Bad Request", 401: "Unauthorized", 403: "Forbidden", 404: "Not Found", 409: "Conflict",
             422: "Unprocessable Entity", 500: "Internal Server Error", 502: "Bad Gateway", 504: "Gateway Timeout"}


# ---------------- ошибки (два формата из спецификации) ----------------
def err(status: int, message: str, path: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={
        "timestamp": datetime.now(TZ).isoformat(timespec="seconds"),
        "status": status, "error": ERR_NAMES.get(status, "Error"), "message": message, "path": path})


def balance_err(status: int, code: str, message: str, request_id: str | None) -> JSONResponse:
    return JSONResponse(status_code=status, content={
        "timestamp": datetime.now(TZ).isoformat(timespec="seconds"),
        "requestId": request_id, "error": {"code": code, "message": message}})


# ---------------- тестовый JWT ----------------
def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def issue_token(client_id: int) -> str:
    header = _b64(json.dumps({"alg": "HS256", "typ": "JWT"}).encode())
    payload = _b64(json.dumps({"sub": str(settings.user_id), "clientId": client_id,
                               "exp": int(time.time()) + settings.mock_token_ttl, "test": True}).encode())
    sig = _b64(hmac.new(settings.mock_jwt_secret.encode(), f"{header}.{payload}".encode(), hashlib.sha256).digest())
    return f"{header}.{payload}.{sig}"


def verify_token(auth: str | None) -> dict | None:
    if not auth or not auth.startswith("Bearer "):
        return None
    token = auth[7:]
    try:
        header, payload, sig = token.split(".")
        exp_sig = _b64(hmac.new(settings.mock_jwt_secret.encode(), f"{header}.{payload}".encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(sig, exp_sig) or token in store.revoked_tokens:
            return None
        data = json.loads(base64.urlsafe_b64decode(payload + "=="))
        if data["exp"] < time.time():
            return None
        return data
    except Exception:
        return None


async def guard(request: Request, target: str, client_id: int | None, *, balance: bool = False):
    """Общие проверки: X-Request-ID, токен, переключатели ошибок, доступ к клиенту."""
    rid = request.headers.get("X-Request-ID")
    path = request.url.path
    if not rid:
        return (balance_err(400, "MISSING_REQUEST_ID", "Отсутствует заголовок X-Request-ID", None) if balance
                else err(400, "Отсутствует обязательный заголовок X-Request-ID", path)), None
    fault = store.take_fault(target)
    if fault:
        if fault.mode == "timeout":
            await asyncio.sleep(settings.api_timeout_sec + 1)
            return (balance_err(504, "ABS_TIMEOUT", "Превышено время ожидания ответа от АБС", rid) if balance
                    else err(500, "Таймаут при обращении к АБС", path)), None
        if fault.mode != "empty":
            st = int(fault.mode)
            if balance:
                code = {500: "INTERNAL_ERROR", 502: "ABS_UNAVAILABLE", 504: "ABS_TIMEOUT", 401: "UNAUTHORIZED",
                        403: "FORBIDDEN", 404: "ACCOUNT_NOT_FOUND"}.get(st, "ERROR")
                return balance_err(st, code, f"Смоделированная ошибка {st}", rid), None
            return err(st, f"Смоделированная ошибка {st} ({ERR_NAMES.get(st, '')})", path), None
    claims = verify_token(request.headers.get("Authorization"))
    if not claims:
        return (balance_err(401, "UNAUTHORIZED", "Токен отсутствует, невалиден или истёк", rid) if balance
                else err(401, "Отсутствует, невалиден или истёк токен авторизации", path)), None
    if client_id is not None:
        if client_id not in store.clients:
            return err(404, f"Клиент с id={client_id} не найден", path), None
        if claims.get("clientId") != client_id:
            return err(403, f"Недостаточно прав доступа к данным клиента id={client_id}", path), None
    return None, (claims, fault)


# ---------------- auth (mock) ----------------
@app.post("/auth/token")
async def auth_token(body: dict):
    cid = body.get("clientId")
    if not isinstance(cid, int) or cid not in store.clients:
        return err(404, f"Клиент с id={cid} не найден", "/api/v1/auth/token")
    return {"access_token": issue_token(cid), "token_type": "Bearer", "expires_in": settings.mock_token_ttl,
            "note": "Тестовый JWT для mock-среды"}


# ---------------- 1. GET /clients/{id} ----------------
@app.get("/clients/{client_id}")
async def get_client(client_id: str, request: Request):
    if not client_id.isdigit():
        return err(400, "Параметр id должен быть числом", request.url.path)
    cid = int(client_id)
    resp, ctx = await guard(request, "client", cid)
    if resp:
        return resp
    c = store.clients[cid]
    out = {"Id": c["id"], **{k: v for k, v in c.items() if k != "id"}}
    out["accounts"] = c.get("accounts") or []
    return out


# ---------------- 2. GET /accounts/{acc}/balance ----------------
@app.get("/accounts/{account}/balance")
async def get_balance(account: str, request: Request):
    rid = request.headers.get("X-Request-ID")
    resp, ctx = await guard(request, "balance", None, balance=True)
    if resp:
        return resp
    claims, _ = ctx
    cid = claims["clientId"]
    if not re.fullmatch(r"BY\d{2}[A-Z0-9]{24}", account or ""):
        return balance_err(400, "INVALID_IBAN", f"Некорректный формат IBAN: {account}", rid)
    if settings.mock_strict_iban_checksum:
        from ..agent.validators import iban_checksum_ok
        if not iban_checksum_ok(account):
            return balance_err(400, "INVALID_IBAN_CHECKSUM", f"Неверная контрольная сумма IBAN: {account}", rid)
    b = store.balances.get((cid, account))
    if b is None:
        owner = store.account_owner_by_card(account)
        other = [k for k in store.balances if k[1] == account and k[0] != cid]
        if (owner is not None and owner != cid) or other:
            return balance_err(403, "ACCOUNT_ACCESS_DENIED", f"Счёт {account} принадлежит другому клиенту", rid)
        return balance_err(404, "ACCOUNT_NOT_FOUND", f"Счет {account} не найден", rid)
    return {"accountNumber": account, "clientId": cid,
            "currency": {"code": "933", "alphaCode": "BYN"}, "balance": f"{Decimal(b['balance']):.2f}"}


# ---------------- 3. GET /clients/{id}/counterparties ----------------
@app.get("/clients/{client_id}/counterparties")
async def get_counterparties(client_id: str, request: Request, unp: str | None = None, name: str | None = None):
    if not client_id.isdigit():
        return err(400, "Параметр id должен быть числом", request.url.path)
    cid = int(client_id)
    resp, ctx = await guard(request, "counterparties", cid)
    if resp:
        return resp
    if unp is not None and not re.fullmatch(r"\d{1,9}", unp):
        return err(400, "Невалидный параметр unp", request.url.path)
    if ctx[1] and ctx[1].mode == "empty":
        return []
    items = store.counterparties_for(cid)
    if unp:
        items = [c for c in items if c["unp"] == unp]
    if name:
        n = name.lower().replace("ё", "е")
        items = [c for c in items if n in c["name"].lower().replace("ё", "е")]
    return items


# ---------------- 4. GET /clients/{id}/documents ----------------
def _attr(doc: dict, name: str) -> str | None:
    for a in doc["attributes"]:
        if a["enumName"] == name:
            return a["value"]
    return None


@app.get("/clients/{client_id}/documents")
async def get_documents(client_id: str, request: Request, docType: str | None = None, statusId: int | None = None,
                        dateFrom: str | None = None, dateTo: str | None = None, isFavorite: bool | None = None,
                        limit: int = 20, offset: int = 0):
    if not client_id.isdigit():
        return err(400, "Параметр id должен быть числом", request.url.path)
    cid = int(client_id)
    resp, ctx = await guard(request, "documents", cid)
    if resp:
        return resp
    try:
        df = date.fromisoformat(dateFrom) if dateFrom else None
        dt = date.fromisoformat(dateTo) if dateTo else None
    except ValueError:
        return err(400, "Невалидные даты фильтрации (ожидается YYYY-MM-DD)", request.url.path)
    if not (1 <= limit <= 100) or offset < 0:
        return err(400, "limit должен быть от 1 до 100, offset ≥ 0", request.url.path)
    if ctx[1] and ctx[1].mode == "empty":
        return []
    out = []
    for d in store.documents.get(cid, []):
        if docType and d["docType"] != docType:
            continue
        if statusId is not None and d["status"]["id"] != statusId:
            continue
        if isFavorite is not None and d["isFavorite"] != isFavorite:
            continue
        ds = _attr(d, "COMMON_COLUMNS_DOC_DATE")
        dd = datetime.strptime(ds, "%d.%m.%Y").date() if ds else None
        if df and (dd is None or dd < df):
            continue
        if dt and (dd is None or dd > dt):
            continue
        out.append(d)
    return out[offset: offset + limit]


# ---------------- 5. POST /clients/{id}/documents ----------------
def _idem(key: str, body: Any) -> tuple[str, tuple | None]:
    h = hashlib.sha256(json.dumps(body, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    return h, store.idempotency.get(key)


@app.post("/clients/{client_id}/documents")
async def create_document(client_id: str, request: Request):
    path = request.url.path
    if not client_id.isdigit():
        return err(400, "Параметр id должен быть числом", path)
    cid = int(client_id)
    resp, ctx = await guard(request, "create", cid)
    if resp:
        return resp
    key = request.headers.get("X-Idempotency-Key")
    if not key:
        return err(400, "Отсутствует обязательный заголовок X-Idempotency-Key", path)
    try:
        body = await request.json()
    except Exception:
        return err(400, "Некорректный синтаксис JSON", path)
    if body.get("docType") != "PAYDOCBY" or body.get("serviceType") not in ("MOBILE_CLIENT", "INTERNET_CLIENT") \
            or not isinstance(body.get("customerCreatorId"), int):
        return err(400, "Неверное значение docType/serviceType/customerCreatorId", path)
    with store.lock:
        h, prev = _idem(key, {"op": "create", "cid": cid, **body})
        if prev:
            if prev[0] != h:
                return err(409, "Повторный запрос с тем же X-Idempotency-Key, но другим телом", path)
            return JSONResponse(status_code=prev[1], content=prev[2], headers={"Location": f"/api/v1/clients/{cid}/documents/{prev[2]['id']}"})
        doc_id = store.next_doc_id
        store.next_doc_id += 1
        doc = {"id": doc_id, "attributes": [], "docType": "PAYDOCBY", "status": dict(STATUS[17001]),
               "customerCreatorId": body["customerCreatorId"], "postClientCreatorId": cid,
               "serviceType": body["serviceType"], "isFavorite": False}
        store.documents.setdefault(cid, []).append(doc)
        store.idempotency[key] = (h, 201, {"id": doc_id})
    return JSONResponse(status_code=201, content={"id": doc_id},
                        headers={"Location": f"/api/v1/clients/{cid}/documents/{doc_id}",
                                 "X-Request-ID": request.headers.get("X-Request-ID", "")})


# ---------------- 6. PATCH /clients/{id}/documents/{docId} ----------------
@app.patch("/clients/{client_id}/documents/{doc_id}")
async def patch_document(client_id: str, doc_id: str, request: Request):
    path = request.url.path
    if not client_id.isdigit() or not doc_id.isdigit():
        return err(400, "Идентификаторы должны быть числами", path)
    cid, did = int(client_id), int(doc_id)
    resp, ctx = await guard(request, "patch", cid)
    if resp:
        return resp
    try:
        body = await request.json()
    except Exception:
        return err(400, "Некорректный синтаксис JSON", path)
    doc = store.find_doc(cid, did)
    if not doc:
        return err(404, f"Документ {did} не найден", path)
    if doc["status"]["id"] in FINAL_STATUSES:
        return err(409, f"Документ {did} находится в статусе «{doc['status']['name']}» и не может быть изменён", path)
    attrs = body.get("attributes") or []
    names = [a.get("enumName") for a in attrs]
    if len(names) != len(set(names)):
        return err(400, "Дубли enumName в одном запросе", path)
    for n in names:
        if n in READ_ONLY:
            return err(400, f"Атрибут {n} доступен только для чтения", path)
        if n not in PATCHABLE:
            return err(400, f"Недопустимый атрибут {n}", path)
    for a in attrs:
        if a["enumName"] == "COMMON_COLUMNS_AMOUNT" and a.get("value"):
            try:
                v = Decimal(a["value"])
                if v <= 0 or not re.fullmatch(r"\d+\.\d{2}", a["value"]):
                    raise InvalidOperation
            except InvalidOperation:
                return err(422, f"Некорректная сумма: {a['value']}", path)
        if a["enumName"] in ("COMMON_COLUMNS_CONTRAGENT_ACCOUNT", "COMMON_COLUMNS_CUSTOMER_ACCOUNT") and a.get("value"):
            if not re.fullmatch(r"BY\d{2}[A-Z0-9]{24}", a["value"]):
                return err(422, f"Некорректный IBAN: {a['value']}", path)
    with store.lock:
        cur = {a["enumName"]: a for a in doc["attributes"]}
        for a in attrs:
            if a.get("value") in (None, ""):
                cur.pop(a["enumName"], None)
            else:
                cur[a["enumName"]] = {"enumName": a["enumName"], "value": str(a["value"])}
        client = store.clients[cid]
        cur["COMMON_COLUMNS_CUSTOMER_UNP"] = {"enumName": "COMMON_COLUMNS_CUSTOMER_UNP", "value": client["unp"]}
        doc["attributes"] = list(cur.values())
        if "isFavorite" in body and isinstance(body["isFavorite"], bool):
            doc["isFavorite"] = body["isFavorite"]
        filled = REQUIRED_FOR_SIGN.issubset(cur.keys())
        doc["status"] = dict(STATUS[17010 if filled else 17001])
    return doc


# ---------------- 7. POST /clients/{id}/documents/{docId}/sign ----------------
@app.post("/clients/{client_id}/documents/{doc_id}/sign")
async def sign_document(client_id: str, doc_id: str, request: Request):
    path = request.url.path
    if not client_id.isdigit() or not doc_id.isdigit():
        return err(400, "Идентификаторы должны быть числами", path)
    cid, did = int(client_id), int(doc_id)
    resp, ctx = await guard(request, "sign", cid)
    if resp:
        return resp
    key = request.headers.get("X-Idempotency-Key")
    if not key:
        return err(400, "Отсутствует обязательный заголовок X-Idempotency-Key", path)
    try:
        body = await request.json()
    except Exception:
        return err(400, "Некорректный синтаксис JSON", path)
    if not isinstance(body.get("signerId"), int) or body.get("signType") not in ("GOS_ECP", "OTP_SMS", "MOBILE_ECP") \
            or not body.get("signature"):
        return err(400, "Нарушена структура запроса подписи (signerId, signType, signature)", path)
    if body["signType"] in ("GOS_ECP", "MOBILE_ECP") and not body.get("certificateSerial"):
        return err(400, "Для ЭЦП обязателен certificateSerial", path)
    with store.lock:
        h, prev = _idem(key, {"op": "sign", "cid": cid, "did": did, **body})
        if prev:
            if prev[0] != h:
                return err(409, "Конфликт X-Idempotency-Key", path)
            return JSONResponse(status_code=prev[1], content=prev[2])
        doc = store.find_doc(cid, did)
        if not doc:
            return err(404, f"Документ {did} не найден", path)
        if doc["status"]["id"] != 17010:
            return err(409, f"Документ {did} в статусе «{doc['status']['name']}» нельзя подписать", path)
        if body["signature"] == "INVALID":
            return err(422, "Ошибка проверки ЭЦП: подпись не соответствует хэшу документа", path)
        amount = Decimal(_attr(doc, "COMMON_COLUMNS_AMOUNT") or "0")
        new_status = 17015 if amount > Decimal(str(settings.second_signature_threshold)) else 17020
        doc["status"] = dict(STATUS[new_status])
        doc["attributes"] = [a for a in doc["attributes"] if a["enumName"] != "COMMON_COLUMNS_DATE_RECEIVED"]
        doc["attributes"].append({"enumName": "COMMON_COLUMNS_DATE_RECEIVED",
                                  "value": settings.now().strftime("%d.%m.%Y %H:%M:%S")})
        store.idempotency[key] = (h, 200, json.loads(json.dumps(doc)))
    return doc
