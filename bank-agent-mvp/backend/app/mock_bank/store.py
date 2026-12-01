"""In-memory состояние mock-банка: клиенты, счета, контрагенты, документы, идемпотентность, переключатели ошибок."""
from __future__ import annotations

import copy
import json
import threading
from dataclasses import dataclass
from pathlib import Path

from ..config import BASE_DIR, settings

DATA_DIR = BASE_DIR / "data"

STATUS = {
    17001: {"id": 17001, "name": "Черновик", "businessDescription": None, "iconName": "Warning", "statusColor": "#9B9B9B"},
    17010: {"id": 17010, "name": "Готов к подписанию", "businessDescription": None, "iconName": "InProgress", "statusColor": "#F5A623"},
    17015: {"id": 17015, "name": "Ожидает вторую подпись", "businessDescription": None, "iconName": "InProgress", "statusColor": "#F5A623"},
    17020: {"id": 17020, "name": "Принят банком", "businessDescription": None, "iconName": "InProgress", "statusColor": "#2B7DE9"},
    17041: {"id": 17041, "name": "Исполнен", "businessDescription": None, "iconName": "Success", "statusColor": "#21A19A"},
    17050: {"id": 17050, "name": "Отклонен", "businessDescription": None, "iconName": "Error", "statusColor": "#E94B3C"},
}
FINAL_STATUSES = {17015, 17020, 17041, 17050}

PATCHABLE = {
    "PAYMENT_TYPE", "PAYMENT_URGENCY", "CHARGES_TYPE", "COMMON_COLUMNS_DOC_DATE", "COMMON_COLUMNS_DOC_NUMBER",
    "COMMON_COLUMNS_CUSTOMER_ACCOUNT", "COMMON_COLUMNS_CUSTOMER_CURRENCY_CODE", "COMMON_COLUMNS_AMOUNT",
    "PAYMENT_PURPOSE", "COMMON_COLUMNS_CONTRAGENT", "COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER",
    "COMMON_COLUMNS_CONTRAGENT_ACCOUNT", "CONTRAGENT_BANK_NAME", "COMMON_COLUMNS_CONTRAGENT_BANK_BIC",
    "COMMON_COLUMNS_CONTRAGENT_BANK_COUNTRY_CODE",
}
READ_ONLY = {"COMMON_COLUMNS_DATE_RECEIVED", "COMMON_COLUMNS_DATE_EXECUTION", "COMMON_COLUMNS_DOC_REFERENCE", "COMMON_COLUMNS_CUSTOMER_UNP"}
REQUIRED_FOR_SIGN = PATCHABLE - {"CONTRAGENT_BANK_NAME"}

# Цели переключателей ошибок
FAULT_TARGETS = {"client", "balance", "counterparties", "documents", "create", "patch", "sign", "*"}


@dataclass
class Fault:
    target: str
    mode: str          # "500" | "502" | "504" | "401" | "403" | "404" | "422" | "empty" | "timeout"
    remaining: int     # -1 = пока не сбросят


class MockStore:
    def __init__(self) -> None:
        self.lock = threading.RLock()
        self.reset()

    def reset(self) -> None:
        with self.lock:
            seed = json.loads((DATA_DIR / "seed.json").read_text(encoding="utf-8"))
            self.clients: dict[int, dict] = {c["id"]: c for c in seed["clients"]}
            self.directory: list[dict] = seed["counterparties"]
            self.client_cps: dict[int, list[str]] = {}
            for l in seed["client_counterparties"]:
                self.client_cps.setdefault(l["clientId"], []).append(l["counterpartyId"])
            self.balances: dict[tuple[int, str], dict] = {
                (b["clientId"], b["accountNumber"]): b for b in seed["balances"]
            }
            self.documents: dict[int, list[dict]] = {int(k): copy.deepcopy(v) for k, v in seed["documents"].items()}
            if settings.mock_extra_docs:
                extra = json.loads((DATA_DIR / "extra_documents.json").read_text(encoding="utf-8"))
                for k, v in extra["documents"].items():
                    self.documents.setdefault(int(k), []).extend(copy.deepcopy(v))
            ids = [d["id"] for docs in self.documents.values() for d in docs]
            self.next_doc_id = max(ids) + 1 if ids else 20095222
            self.idempotency: dict[str, tuple[str, int, dict]] = {}
            self.faults: list[Fault] = []
            self.revoked_tokens: set[str] = set()

    # ---------- переключатели ошибок ----------
    def set_fault(self, target: str, mode: str, count: int = -1) -> None:
        with self.lock:
            self.faults = [f for f in self.faults if f.target != target]
            self.faults.append(Fault(target, mode, count))

    def clear_faults(self) -> None:
        with self.lock:
            self.faults = []

    def take_fault(self, target: str) -> Fault | None:
        with self.lock:
            for f in self.faults:
                if f.target in (target, "*") and f.remaining != 0:
                    if f.remaining > 0:
                        f.remaining -= 1
                    return f
        return None

    # ---------- данные ----------
    def account_owner_by_card(self, acc: str) -> int | None:
        for cid, c in self.clients.items():
            if acc in (c.get("accounts") or []):
                return cid
        return None

    def counterparties_for(self, client_id: int) -> list[dict]:
        ids = self.client_cps.get(client_id, [])
        return [copy.deepcopy(c) for c in self.directory if c["counterparty_id"] in ids]

    def find_doc(self, client_id: int, doc_id: int) -> dict | None:
        for d in self.documents.get(client_id, []):
            if d["id"] == doc_id:
                return d
        return None


store = MockStore()
