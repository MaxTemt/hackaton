"""Слой инструментов: типизированные вызовы 7 эндпоинтов ДБО.

Каждый вызов: X-Request-ID, таймаут, запись API_CALL / API_RESULT / API_ERROR в журнал
аудита и шаг в трейс сценария. Повторы — только для GET (сетевой сбой/таймаут, 401 → новый токен).
Изменяющие методы (create/patch/sign) не повторяются автоматически и вызываются только
из шлюза подтверждения / модуля платежей.
"""
from __future__ import annotations

import time
import uuid
from dataclasses import dataclass
from typing import Any, Callable

import httpx

from ..config import settings
from .audit import audit
from .trace import Scenario

API_PREFIX = "/api/v1"


@dataclass
class ApiError(Exception):
    status: int | None          # None — сеть/таймаут
    code: str | None
    message: str
    method: str
    endpoint: str
    request_id: str

    def __str__(self) -> str:
        return f"{self.method} {self.endpoint} -> {self.status} {self.code or ''} {self.message}"


def _summary(data: Any) -> str:
    if isinstance(data, list):
        return f"{len(data)} записей"
    if isinstance(data, dict):
        if "balance" in data:
            return f"balance={data['balance']} {data.get('currency', {}).get('alphaCode', '')}"
        if "status" in data and isinstance(data["status"], dict):
            return f"id={data.get('id')} status={data['status'].get('id')} {data['status'].get('name')}"
        if "id" in data and len(data) == 1:
            return f"id={data['id']}"
        if "Id" in data:
            return f"client={data['Id']} accounts={len(data.get('accounts') or [])}"
    return "ok"


class BankClient:
    def __init__(self, client_id: int, session_id: str, transport: httpx.AsyncBaseTransport | None = None):
        self.client_id = client_id
        self.session_id = session_id
        if settings.mock_inprocess and transport is None:
            transport = httpx.ASGITransport(app=_inprocess_app())
            base = "http://mock-bank" + API_PREFIX
        else:
            base = settings.bank_api_base
        self.http = httpx.AsyncClient(base_url=base, transport=transport, timeout=settings.api_timeout_sec)
        self._token: str | None = None

    async def close(self) -> None:
        await self.http.aclose()

    async def _auth(self) -> None:
        r = await self.http.post("/auth/token", json={"clientId": self.client_id},
                                 headers={"X-Request-ID": str(uuid.uuid4())})
        r.raise_for_status()
        self._token = r.json()["access_token"]   # токен не логируется

    async def call(self, sc: Scenario | None, action: str, method: str, path: str, *, params: dict | None = None,
                   body: dict | None = None, idem_key: str | None = None, step_result: Callable[[Any], str] | None = None) -> Any:
        if self._token is None:
            await self._auth()
        endpoint = f"{method} {API_PREFIX}{path}"
        attempts = 2 if method == "GET" else 1
        reauthed = False
        last_err: ApiError | None = None
        attempt = 0
        while attempt < attempts:
            attempt += 1
            rid = str(uuid.uuid4())
            headers = {"Authorization": f"Bearer {self._token}", "X-Request-ID": rid}
            if body is not None:
                headers["Content-Type"] = "application/json"
            if idem_key:
                headers["X-Idempotency-Key"] = idem_key
            sid = sc.id if sc else None
            audit.write(session_id=self.session_id, scenario_id=sid, client_id=self.client_id, event_type="API_CALL",
                        step=action, endpoint=endpoint, method=method, requestId=rid,
                        inputSummary={"params": params, "body": _safe_body(body)} if (params or body) else None,
                        idempotencyKey=idem_key)
            t0 = time.perf_counter()
            try:
                resp = await self.http.request(method, path, params=_clean(params), json=body, headers=headers)
            except (httpx.TimeoutException, httpx.TransportError) as e:
                ms = int((time.perf_counter() - t0) * 1000)
                last_err = ApiError(None, "NETWORK_TIMEOUT" if isinstance(e, httpx.TimeoutException) else "NETWORK_ERROR",
                                    "Сервис не ответил вовремя", method, endpoint, rid)
                self._log_err(sc, action, last_err, ms, params)
                continue
            ms = int((time.perf_counter() - t0) * 1000)
            if resp.status_code == 401 and not reauthed and method == "GET":
                # истёкшая сессия: в mock — повторная выдача токена, один повтор
                last_err = _to_err(resp, method, endpoint, rid)
                self._log_err(sc, action, last_err, ms, params)
                await self._auth()
                reauthed = True
                attempts += 1
                continue
            if resp.status_code >= 400:
                last_err = _to_err(resp, method, endpoint, rid)
                self._log_err(sc, action, last_err, ms, params)
                raise last_err
            data = resp.json()
            summ = _summary(data)
            audit.write(session_id=self.session_id, scenario_id=sid, client_id=self.client_id, event_type="API_RESULT",
                        step=action, endpoint=endpoint, method=method, httpStatus=resp.status_code, requestId=rid,
                        durationMs=ms, outputSummary=summ)
            if sc:
                sc.step(action, endpoint=endpoint, method=method, params=params, httpStatus=resp.status_code,
                        requestId=rid, durationMs=ms, result=step_result(data) if step_result else summ)
            return data
        assert last_err is not None
        raise last_err

    def _log_err(self, sc: Scenario | None, action: str, e: ApiError, ms: int, params: dict | None) -> None:
        audit.write(session_id=self.session_id, scenario_id=sc.id if sc else None, client_id=self.client_id,
                    event_type="API_ERROR", step=action, endpoint=e.endpoint, method=e.method, httpStatus=e.status,
                    requestId=e.request_id, durationMs=ms, errorCode=e.code, outputSummary=e.message)
        if sc:
            sc.step(action, endpoint=e.endpoint, method=e.method, params=params, httpStatus=e.status,
                    requestId=e.request_id, durationMs=ms, result=f"ошибка: {e.message}", ok=False)

    # ---------- типизированные методы ----------
    async def get_client(self, sc, cid: int):
        return await self.call(sc, "Получить карточку клиента и список счетов", "GET", f"/clients/{cid}",
                               step_result=lambda d: f"{len(d.get('accounts') or [])} счет(а/ов) в карточке")

    async def get_balance(self, sc, acc: str):
        return await self.call(sc, f"Получить баланс счёта …{acc[-4:]}", "GET", f"/accounts/{acc}/balance",
                               step_result=lambda d: f"баланс {d['balance']} {d['currency']['alphaCode']}")

    async def get_counterparties(self, sc, cid: int, name: str | None = None, unp: str | None = None):
        return await self.call(sc, "Получить справочник контрагентов", "GET", f"/clients/{cid}/counterparties",
                               params={"name": name, "unp": unp},
                               step_result=lambda d: f"{len(d)} записей: " + ", ".join(sorted({c['name'] for c in d})) if d else "0 записей")

    async def get_documents_all(self, sc, cid: int, **filters) -> list[dict]:
        """Проходит все страницы (limit=100, offset)."""
        out: list[dict] = []
        offset = 0
        while True:
            page = await self.call(sc, "Получить документы клиента", "GET", f"/clients/{cid}/documents",
                                   params={"docType": "PAYDOCBY", **filters, "limit": 100, "offset": offset},
                                   step_result=lambda d: f"{len(d)} документов")
            out.extend(page)
            if len(page) < 100:
                return out
            offset += 100

    async def create_document(self, sc, cid: int, idem_key: str):
        return await self.call(sc, "Создать черновик платёжного поручения", "POST", f"/clients/{cid}/documents",
                               body={"docType": "PAYDOCBY", "serviceType": "MOBILE_CLIENT",
                                     "customerCreatorId": settings.user_id},
                               idem_key=idem_key, step_result=lambda d: f"создан черновик id={d['id']}")

    async def patch_document(self, sc, cid: int, doc_id: int, attributes: list[dict]):
        return await self.call(sc, "Заполнить реквизиты черновика", "PATCH", f"/clients/{cid}/documents/{doc_id}",
                               body={"isFavorite": False, "attributes": attributes},
                               step_result=lambda d: f"статус «{d['status']['name']}» ({d['status']['id']})")

    async def sign_document(self, sc, cid: int, doc_id: int, idem_key: str, confirmation_ref: str):
        import base64
        sig = base64.b64encode(f"SIMULATED-USER-CONFIRMATION:{confirmation_ref}".encode()).decode()
        return await self.call(sc, "Подписать и отправить в банк", "POST", f"/clients/{cid}/documents/{doc_id}/sign",
                               body={"signerId": settings.user_id, "signType": settings.sign_type, "signature": sig},
                               idem_key=idem_key,
                               step_result=lambda d: f"статус «{d['status']['name']}» ({d['status']['id']})")


_WRAPPER = None


def _inprocess_app():
    """Mock ДБО внутри процесса, смонтированный под /api/v1 (как при сетевом вызове)."""
    global _WRAPPER
    if _WRAPPER is None:
        from fastapi import FastAPI
        from ..mock_bank.api import app as mock_app
        _WRAPPER = FastAPI()
        _WRAPPER.mount(API_PREFIX, mock_app)
    return _WRAPPER


def _clean(params: dict | None) -> dict | None:
    if not params:
        return None
    return {k: v for k, v in params.items() if v is not None}


def _safe_body(body: dict | None) -> dict | None:
    if not body:
        return None
    b = dict(body)
    if "signature" in b:
        b["signature"] = "***"
    return b


def _to_err(resp: httpx.Response, method: str, endpoint: str, rid: str) -> ApiError:
    try:
        j = resp.json()
    except Exception:
        j = {}
    if isinstance(j.get("error"), dict):  # формат /balance
        return ApiError(resp.status_code, j["error"].get("code"), j["error"].get("message", ""), method, endpoint, rid)
    return ApiError(resp.status_code, j.get("error"), j.get("message", resp.text[:200]), method, endpoint, rid)
