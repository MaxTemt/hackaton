"""Оркестратор: намерение → план → шаги через API → расчёт → ответ → подтверждение → объяснение.

Принципы (п. 5.2 ТЗ):
* единственный источник фактов — ответы API;
* изменяющие вызовы (POST/PATCH/sign) — только из модуля платежей, подпись — только после явного «да»;
* арифметика, фильтрация и сортировка — кодом;
* fail closed: при неопределённости платёж не уходит.
"""
from __future__ import annotations

import hashlib
import json
import uuid
from datetime import date, datetime, timedelta
from decimal import Decimal
from os.path import commonprefix
import calendar
import re

from ..config import TZ, settings
from . import nlu
from .audit import audit
from .bank_client import ApiError
from .errors import human_error
from .explain import build_explanation
from .formatting import d_ru, mask, money, parse_doc_date, parse_doc_dt, plural, to_dec, api_amount
from .reply import Reply
from .session import (AWAITING, CANCELLED, CONFIRMED, DRAFT_CREATED, DRAFT_FILLED, SEND_FAILED, SENT, Draft, Pending,
                      Session)
from .trace import Scenario
from .validators import iban_checksum_ok, validate_requisites

CAPABILITIES = ("Я умею: найти платёж по контрагенту («Найди последний платёж ООО Гамма»), повторить платёж "
                "(«Повтори последний платёж ООО Альфа»), подготовить новый платёж («Заплати ООО Бета 500 BYN»), "
                "показать балансы («Сколько у меня на счетах?»), сделать прогноз («Хватит ли денег до конца месяца?»), "
                "показать контрагентов и объяснить своё решение («Почему ты так решил?»).")
CONFIRM_PHRASE = "Черновик платежа подготовлен. Подтвердите отправку."
UPCOMING_STATUSES = {17010: "Готов к подписанию", 17015: "Ожидает вторую подпись", 17020: "Принят банком"}
DOCS_EP = "GET /api/v1/clients/{cid}/documents"


def A(doc: dict, name: str) -> str | None:
    for a in doc.get("attributes") or []:
        if a["enumName"] == name:
            return a["value"]
    return None


def core_of(name: str) -> str:
    n = nlu.normalize(name)
    n = re.sub(r"^" + nlu.LEGAL_FORMS + r"\s+", "", n)
    return n.strip(" '\"")


def name_match(core: str, name: str) -> bool:
    a, b = core.lower().replace("ё", "е"), core_of(name)
    if not a or not b:
        return False
    if a == b:
        return True
    cp = len(commonprefix([a, b]))
    return cp >= max(3, min(len(a), len(b)) - 2)


def doc_sort_key(d: dict):
    return parse_doc_dt(A(d, "COMMON_COLUMNS_DATE_EXECUTION")) or datetime.combine(
        parse_doc_date(A(d, "COMMON_COLUMNS_DOC_DATE")) or date.min, datetime.min.time())


def group_directory(items: list[dict]) -> list[dict]:
    groups: dict[str, dict] = {}
    for c in items:
        g = groups.setdefault(c["counterparty_id"], {"id": c["counterparty_id"], "name": c["name"], "unp": c["unp"],
                                                       "bank": c.get("bank"), "bic": c.get("bic"), "accounts": []})
        if c["account"] not in g["accounts"]:
            g["accounts"].append(c["account"])
    return list(groups.values())


def req_hash(draft_id: int, r: dict) -> str:
    payload = json.dumps({"draftId": draft_id, **r}, sort_keys=True, ensure_ascii=False)
    return "sha256:" + hashlib.sha256(payload.encode()).hexdigest()


class Orchestrator:
    # ======================================================================
    # Точка входа
    # ======================================================================
    async def start_session(self, s: Session) -> Reply:
        sc = s.new_scenario("SESSION_START", "")
        audit.write(session_id=s.id, scenario_id=sc.id, client_id=s.client_id, event_type="SESSION_STARTED")
        try:
            s.client_card = await s.bank.get_client(sc, s.client_id)
        except ApiError as e:
            head, tail, qr = human_error(e, "загрузить карточку клиента")
            sc.errors.append({"what": "загрузить карточку клиента", "reason": e.message, "endpoint": e.endpoint,
                              "httpStatus": e.status, "requestId": e.request_id})
            return Reply(f"{head} {tail}", "error", sc, quick_replies=qr)
        c = s.client_card
        accs = c.get("accounts") or []
        sc.fact(f"Клиент {c.get('name')}, УНП {c.get('unp')}, счетов в карточке: {len(accs)}",
                f"GET /api/v1/clients/{s.client_id}")
        sc.conclusion = "Сессия открыта"
        text = (f"Здравствуйте! Я ассистент бизнес-банка. Работаю от имени клиента «{c.get('name')}» "
                f"(счетов: {len(accs)}).\n\n{CAPABILITIES}")
        return Reply(text, "info", sc, quick_replies=["Сколько у меня на счетах?", "Хватит ли денег до конца месяца?",
                                                       "Найди последний платёж", "Покажи контрагентов"])

    async def handle(self, s: Session, text: str, channel: str = "text") -> Reply:
        async with s.lock:
            notices = self.expire_if_needed(s)
            r = await self._handle(s, text, channel)
            r.notices = notices + r.notices
            if s.draft and s.draft.state == AWAITING:
                r.state = "AWAITING_CONFIRMATION"
            elif s.pending:
                r.state = "AWAITING_CLARIFICATION"
            if r.scenario:
                audit.write(session_id=s.id, scenario_id=r.scenario.id, client_id=s.client_id, event_type="RESULT_GIVEN",
                            outputSummary={"kind": r.kind, "state": r.state, "conclusion": r.scenario.conclusion})
            return r

    async def _handle(self, s: Session, text: str, channel: str) -> Reply:
        today = settings.mock_today
        p = nlu.parse(text, today)
        last_sc = s.scenarios[s.order[-1]] if s.order else None
        audit.write(session_id=s.id, scenario_id=None, client_id=s.client_id, event_type="REQUEST_RECEIVED",
                    channel=channel, inputSummary={"text": text[:300]})

        if p.other_client_id and p.other_client_id != s.client_id:
            sc = s.new_scenario("ACCESS_DENIED", text)
            audit.write(session_id=s.id, scenario_id=sc.id, client_id=s.client_id, event_type="ACCESS_DENIED",
                        inputSummary={"requestedClientId": p.other_client_id})
            sc.conclusion = "Запрос данных другого клиента отклонён"
            return Reply(f"Я работаю только с данными выбранного клиента ({s.client_id}). "
                         f"Запрос по клиенту {p.other_client_id} выполнить не могу.", "info", sc)

        # ---------- активное подтверждение ----------
        d = s.draft
        prefix = ""
        if d and d.state == AWAITING:
            if p.intent == "CONFIRM":
                return await self.confirm(s, text, channel=channel)
            if p.intent == "DECLINE":
                return self.decline(s, text, reason="user_declined")
            if p.intent == "EXPLAIN":
                return self.explain(s, text)
            if p.intent == "EDIT_DRAFT" or (p.intent is None and (p.amount is not None or p.purpose)):
                return await self.edit_draft(s, p, text)
            if p.intent in (None, "AMBIGUOUS_ACK", "HELP") and not p.recipient_text:
                sc = s.scenarios[d.scenario_id]
                audit.write(session_id=s.id, scenario_id=sc.id, client_id=s.client_id, event_type="CONFIRMATION_REPEATED",
                            draftId=d.draft_id, requisitesHash=d.requisites_hash, userAnswer=text[:100],
                            decision="NOT_ACCEPTED")
                return Reply("Я не могу считать это подтверждением. Чтобы отправить платёж, ответьте «да», "
                             "«подтверждаю» или «отправляй». Чтобы отменить — «нет».", "confirmation_request", sc,
                             card=self.card_of(d), quick_replies=["Да", "Нет"])
            # смена темы → отмена (fail closed)
            r0 = self.decline(s, text, reason="topic_change")
            prefix = r0.text + "\n\n"
        elif p.intent in ("CONFIRM", "DECLINE", "AMBIGUOUS_ACK") and not s.pending:
            sc = s.new_scenario(p.intent, text)
            if d and d.state == CANCELLED:
                msg = "Подтверждать нечего: черновик уже отменён, платёж не отправлен. Подготовить его заново?"
            elif d and d.state == SENT:
                msg = "Этот платёж уже отправлен в банк. Повторно ничего не отправляю."
            else:
                msg = "Сейчас нет платежа, ожидающего подтверждения."
            sc.conclusion = msg
            return Reply(msg, "info", sc)

        # ---------- продолжение уточнения ----------
        if s.pending and (p.intent in (None, "AMBIGUOUS_ACK", "CONFIRM", "DECLINE") or p.intent == s.pending.intent):
            if p.intent == "DECLINE":
                sc = s.scenarios[s.pending.scenario_id]
                s.pending = None
                sc.conclusion = "Пользователь отменил запрос на этапе уточнения"
                return Reply(prefix + "Хорошо, отменил. Чем ещё помочь?", "info", sc)
            r = await self.continue_pending(s, p, text)
            if r is not None:
                r.text = prefix + r.text
                return r
        s.pending = None

        intent = p.intent
        if intent is None:
            if p.period and last_sc and last_sc.intent == "SEARCH_TRANSACTION" and s.last_search:
                intent = "SEARCH_TRANSACTION"   # «а за октябрь?» — продолжение прошлого поиска
                if not (p.recipient_text or p.generic_recipient):
                    p.recipient_text = s.last_search.get("recipient_text")
                    p.recipient_core = s.last_search.get("recipient_core")
            elif p.recipient_text:
                intent = "SEARCH_TRANSACTION"
        if intent is None and settings.llm_provider != "none":
            from .llm import classify_intent
            intent = await classify_intent(text)

        sc = s.new_scenario(intent or "OUT_OF_SCOPE", text)
        audit.write(session_id=s.id, scenario_id=sc.id, client_id=s.client_id, event_type="INTENT_DETECTED",
                    outputSummary={"intent": sc.intent, "amount": str(p.amount) if p.amount is not None else None,
                                   "recipient": p.recipient_text, "period": p.period[2] if p.period else None})
        handler = {
            "SEARCH_TRANSACTION": self.search,
            "REPEAT_PAYMENT": self.repeat_payment,
            "CREATE_PAYMENT": self.create_payment,
            "CHECK_BALANCE": self.check_balance,
            "FORECAST_BALANCE": self.forecast,
            "LIST_COUNTERPARTIES": self.list_counterparties,
        }.get(intent or "")
        if intent == "EXPLAIN":
            s.order.pop(); s.scenarios.pop(sc.id)
            r = self.explain(s, text)
        elif intent == "EDIT_DRAFT":
            sc.conclusion = "Нет активного черновика для изменения"
            r = Reply("Сейчас нет черновика, ожидающего подтверждения, — менять нечего. "
                      "Скажите, какой платёж подготовить.", "info", sc)
        elif handler is None:
            sc.conclusion = "Запрос вне компетенции агента"
            hello = intent == "HELP"
            r = Reply(("Здравствуйте! " if hello else "Это вне моей компетенции — я работаю только с операциями вашего бизнес-счёта. ")
                      + CAPABILITIES, "info", sc,
                      quick_replies=["Сколько у меня на счетах?", "Хватит ли денег до конца месяца?", "Покажи контрагентов"])
        else:
            slots = self.slots_from(p)
            r = await self.run_handler(s, sc, intent, slots)
        r.text = prefix + r.text
        return r

    async def run_handler(self, s: Session, sc: Scenario, intent: str, slots: dict) -> Reply:
        fn = {"SEARCH_TRANSACTION": self.search, "REPEAT_PAYMENT": self.repeat_payment,
              "CREATE_PAYMENT": self.create_payment, "CHECK_BALANCE": self.check_balance,
              "FORECAST_BALANCE": self.forecast, "LIST_COUNTERPARTIES": self.list_counterparties}[intent]
        try:
            return await fn(s, sc, slots)
        except ApiError as e:
            return self.api_failure(s, sc, e, slots.get("_what") or "выполнить запрос")

    @staticmethod
    def slots_from(p: nlu.Parsed) -> dict:
        return {"recipient_text": p.recipient_text, "recipient_core": p.recipient_core, "generic": p.generic_recipient,
                "amount": p.amount, "amount_raw": p.amount_raw, "amount_problem": p.amount_problem,
                "period": p.period, "account_hint": p.account_hint, "purpose": p.purpose, "norm": p.norm}

    # ======================================================================
    # Уточнения
    # ======================================================================
    def ask(self, s: Session, sc: Scenario, intent: str, slots: dict, missing: str, question: str, reason: str,
            options: list[dict] | None = None, quick: list[str] | None = None) -> Reply:
        s.pending = Pending(intent=intent, slots=slots, missing=missing, scenario_id=sc.id, question=question,
                            options=options or [])
        sc.clarifications.append({"question": question, "reason": reason})
        audit.write(session_id=s.id, scenario_id=sc.id, client_id=s.client_id, event_type="CLARIFICATION_ASKED",
                    outputSummary={"missing": missing, "question": question, "reason": reason})
        sc.conclusion = f"Задан уточняющий вопрос ({missing})"
        return Reply(question, "clarification", sc, quick_replies=quick or [o["label"] for o in (options or [])][:6])

    async def continue_pending(self, s: Session, p: nlu.Parsed, text: str) -> Reply | None:
        pd = s.pending
        assert pd is not None
        sc = s.scenarios[pd.scenario_id]
        slots = dict(pd.slots)
        filled = False
        if pd.missing in ("recipient_account", "debit_account", "counterparty_choice"):
            opt = self.pick_option(pd.options, p, text)
            if opt:
                slots[{"recipient_account": "recipient_account", "debit_account": "debit_account",
                       "counterparty_choice": "cp_id"}[pd.missing]] = opt["value"]
                filled = True
        if pd.missing in ("counterparty", "amount_recipient", "recipient", "counterparty_choice") and not filled:
            if p.recipient_core or p.recipient_text:
                slots.update(recipient_text=p.recipient_text, recipient_core=p.recipient_core, generic=False, cp_id=None)
                filled = True
            else:
                opt = self.pick_option(pd.options, p, text)
                if opt:
                    slots.update(cp_id=opt["value"], recipient_text=opt["label"], recipient_core=core_of(opt["label"]), generic=False)
                    filled = True
        if pd.missing in ("amount", "amount_recipient", "amount_fix"):
            am, raw, prob = nlu.parse_amount(p.norm, loose=True)
            if raw:
                slots.update(amount=am, amount_raw=raw, amount_problem=prob)
                filled = True
        if pd.missing == "purpose" and text.strip():
            slots["purpose"] = text.strip()
            filled = True
        if pd.missing == "search_alternative" and p.period:
            slots["period"] = p.period
            filled = True
        if p.period and pd.intent == "SEARCH_TRANSACTION":
            slots["period"] = p.period
            filled = True
        if p.account_hint:
            slots["account_hint"] = p.account_hint
            filled = True
        if not filled:
            return None
        s.pending = None
        audit.write(session_id=s.id, scenario_id=sc.id, client_id=s.client_id, event_type="INTENT_DETECTED",
                    outputSummary={"intent": pd.intent, "continuation": True, "answered": pd.missing})
        sc.step(f"Получен ответ на уточняющий вопрос ({pd.missing}): «{text[:60]}»")
        return await self.run_handler(s, sc, pd.intent, slots)

    @staticmethod
    def pick_option(options: list[dict], p: nlu.Parsed, text: str) -> dict | None:
        if not options:
            return None
        ch = p.choice
        norm = p.norm
        if ch and ch.isdigit() and len(ch) <= 2 and 1 <= int(ch) <= len(options):
            return options[int(ch) - 1]
        digits = re.sub(r"\D", "", text)
        if len(digits) >= 4:
            hits = [o for o in options if re.sub(r"\D", "", str(o["value"])).endswith(digits[-8:] if len(digits) >= 8 else digits)]
            if len(hits) == 1:
                return hits[0]
        hits = [o for o in options if nlu.normalize(o["label"]) in norm or norm in nlu.normalize(o["label"])]
        if len(hits) == 1:
            return hits[0]
        if p.recipient_core:
            hits = [o for o in options if name_match(p.recipient_core, o["label"])]
            if len(hits) == 1:
                return hits[0]
        return None

    # ======================================================================
    # Контрагенты
    # ======================================================================
    async def resolve_counterparty(self, s: Session, sc: Scenario, slots: dict) -> tuple[list[dict], list[dict]]:
        items = await s.bank.get_counterparties(sc, s.client_id)
        groups = group_directory(items)
        if items:
            sc.fact(f"В справочнике контрагентов {len(groups)} {plural(len(groups), 'контрагент', 'контрагента', 'контрагентов')}: "
                    + ", ".join(g["name"] for g in groups), f"GET /api/v1/clients/{s.client_id}/counterparties")
        if slots.get("cp_id"):
            return [g for g in groups if g["id"] == slots["cp_id"]], groups
        core = slots.get("recipient_core")
        if core:
            return [g for g in groups if name_match(core, g["name"])], groups
        rt = slots.get("recipient_text")
        if rt:  # только организационно-правовая форма («ООО»)
            return [g for g in groups if g["name"].lower().startswith(rt.lower())], groups
        tokens = [t for t in re.findall(r"[a-zа-я]+", slots.get("norm") or "") if len(t) >= 4]
        return [g for g in groups if any(name_match(t, g["name"]) for t in tokens)], groups

    def ask_counterparty(self, s, sc, intent, slots, groups, reason_word: str | None) -> Reply:
        names = [g["name"] for g in groups]
        if reason_word:
            q = f"Уточните контрагента: «{reason_word}» — это не название организации."
            reason = f"в запросе было слово «{reason_word}», а не название получателя; без контрагента не найти нужные документы"
        else:
            q = "Уточните контрагента — по кому искать?"
            reason = "в запросе не указан контрагент, а API документов не фильтрует по контрагенту"
        if names:
            q += " В вашем справочнике: " + ", ".join(names) + "."
        else:
            q += " Справочник контрагентов пуст — укажите название или УНП."
        opts = [{"label": g["name"], "value": g["id"]} for g in groups]
        return self.ask(s, sc, intent, slots, "counterparty", q, reason, opts)

    # ======================================================================
    # FR-3. Поиск и разбор транзакций
    # ======================================================================
    def period_or_default(self, sc: Scenario, slots: dict) -> tuple[date, date, str]:
        if slots.get("period"):
            return slots["period"]
        today = settings.mock_today
        a = today - timedelta(days=settings.default_search_days)
        sc.assume(f"Период не указан — ищу за последние {settings.default_search_days} дней ({d_ru(a)}–{d_ru(today)}).")
        return a, today, f"последние {settings.default_search_days} дней"

    async def search(self, s: Session, sc: Scenario, slots: dict) -> Reply:
        slots["_what"] = "найти операции"
        cid = s.client_id
        has_name = bool(slots.get("recipient_core") or slots.get("recipient_text") or slots.get("cp_id"))
        if not has_name and not slots.get("period"):
            items = await s.bank.get_counterparties(sc, cid)
            return self.ask_counterparty(s, sc, "SEARCH_TRANSACTION", slots, group_directory(items),
                                         self.generic_word(slots))
        sc.step("План: контрагент → документы за период → фильтр по контрагенту → сортировка по дате исполнения")
        audit.write(session_id=s.id, scenario_id=sc.id, client_id=cid, event_type="PLAN_CREATED",
                    outputSummary=["GET counterparties", "GET documents (все страницы)", "фильтр по COMMON_COLUMNS_CONTRAGENT/УНП",
                                   "сортировка по COMMON_COLUMNS_DATE_EXECUTION"])
        group = None
        if has_name:
            matched, groups = await self.resolve_counterparty(s, sc, slots)
            if len(matched) > 1:
                opts = [{"label": g["name"], "value": g["id"]} for g in matched]
                return self.ask(s, sc, "SEARCH_TRANSACTION", slots, "counterparty_choice",
                                f"Под «{slots.get('recipient_text')}» подходит несколько контрагентов: "
                                + ", ".join(g["name"] for g in matched) + ". Кого выбрать?",
                                "запрос подходит под нескольких контрагентов — выбирать за вас было бы допущением", opts)
            group = matched[0] if matched else None
        a, b, label = self.period_or_default(sc, slots)
        docs = await s.bank.get_documents_all(sc, cid, dateFrom=a.isoformat(), dateTo=b.isoformat())
        docs = [d for d in docs if d["status"]["id"] not in (17001,)]
        name_disp = group["name"] if group else slots.get("recipient_text")
        if has_name:
            if group:
                flt = [d for d in docs if A(d, "COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER") == group["unp"]
                       or name_match(core_of(group["name"]), A(d, "COMMON_COLUMNS_CONTRAGENT") or "")]
            else:
                core = slots.get("recipient_core") or ""
                flt = [d for d in docs if core and name_match(core, A(d, "COMMON_COLUMNS_CONTRAGENT") or "")]
                sc.gap(f"«{name_disp}» нет в справочнике контрагентов",
                       "реквизиты получателя нельзя сверить со справочником; данные ниже — только из истории документов")
            sc.step(f"Отфильтровал {len(docs)} документов по контрагенту «{name_disp}» на стороне агента "
                    f"(API не фильтрует по контрагенту): найдено {len(flt)}")
        else:
            flt = docs
        flt.sort(key=doc_sort_key, reverse=True)
        s.last_search = {"recipient_text": slots.get("recipient_text"), "recipient_core": slots.get("recipient_core"),
                         "group": group, "period": (a, b, label), "doc": flt[0] if flt else None}
        if not flt:
            what = f" по контрагенту «{name_disp}»" if has_name else ""
            sc.conclusion = f"Операции{what} за {label} не найдены"
            alt = ["Найди за последние 6 месяцев", "Покажи контрагентов"]
            if has_name and not group:
                msg = (f"«{name_disp}» нет ни в справочнике контрагентов, ни в документах за {label}. "
                       "Проверьте написание или выберите контрагента из справочника.")
            else:
                msg = (f"Операции{what} за {label} ({d_ru(a)}–{d_ru(b)}) не найдены — API вернул пустой результат. "
                       "Уточните контрагента или измените период: могу поискать за последние 6 месяцев или показать список контрагентов.")
            s.pending = Pending("SEARCH_TRANSACTION", slots, "search_alternative", sc.id, msg)
            sc.clarifications.append({"question": msg, "reason": "пустой результат — предлагаю изменить параметры поиска"})
            return Reply(msg, "answer", sc, quick_replies=alt)
        top = flt[0]
        src = f"{DOCS_EP.format(cid=cid)}, документ {top['id']}"
        amount = to_dec(A(top, "COMMON_COLUMNS_AMOUNT") or 0)
        cur = "BYN" if A(top, "COMMON_COLUMNS_CUSTOMER_CURRENCY_CODE") in (None, "933") else A(top, "COMMON_COLUMNS_CUSTOMER_CURRENCY_CODE")
        exec_dt = A(top, "COMMON_COLUMNS_DATE_EXECUTION")
        if has_name:
            total = sum(to_dec(A(d, "COMMON_COLUMNS_AMOUNT") or 0) for d in flt)
            head = (f"Последний платёж {A(top, 'COMMON_COLUMNS_CONTRAGENT')} — {money(amount, cur)}, "
                    f"{A(top, 'COMMON_COLUMNS_DOC_DATE')}")
            head += f" (исполнен {exec_dt})" if exec_dt else ""
            text = (f"{head}.\nНазначение: «{A(top, 'PAYMENT_PURPOSE')}».\n"
                    f"Счёт списания: {mask(A(top, 'COMMON_COLUMNS_CUSTOMER_ACCOUNT'))}. Статус: {top['status']['name']}.\n"
                    f"Источник: {src}.")
            if len(flt) > 1:
                text += f"\n\nВсего за {label}: {len(flt)} {plural(len(flt), 'платёж', 'платежа', 'платежей')} на {money(total)}."
            if not group:
                text += (f"\n\nВнимание: «{name_disp}» нет в справочнике контрагентов — реквизиты взяты только из истории "
                         f"документов (УНП {A(top, 'COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER')}, "
                         f"счёт {A(top, 'COMMON_COLUMNS_CONTRAGENT_ACCOUNT')}).")
            sc.fact(f"Документ {top['id']}: {money(amount, cur)}, дата {A(top, 'COMMON_COLUMNS_DOC_DATE')}, "
                    f"получатель {A(top, 'COMMON_COLUMNS_CONTRAGENT')}, статус «{top['status']['name']}»", src)
            sc.conclusion = (f"Выбран документ {top['id']} как самый поздний по дате исполнения среди {len(flt)} "
                             f"документов контрагента за {label}")
            quick = [f"Повтори этот платёж", "Почему ты так решил?"]
        else:
            total = sum(to_dec(A(d, "COMMON_COLUMNS_AMOUNT") or 0) for d in flt)
            lines = [f"• {A(d, 'COMMON_COLUMNS_DOC_DATE')} — {A(d, 'COMMON_COLUMNS_CONTRAGENT')}, "
                     f"{money(A(d, 'COMMON_COLUMNS_AMOUNT'))}, {d['status']['name']} (док. {d['id']})" for d in flt[:5]]
            text = (f"За {label} найдено {len(flt)} {plural(len(flt), 'платёж', 'платежа', 'платежей')} на {money(total)}. "
                    f"Последние:\n" + "\n".join(lines) + f"\nИсточник: {DOCS_EP.format(cid=cid)}.")
            sc.fact(f"За {label} {len(flt)} документов на {money(total)}", DOCS_EP.format(cid=cid))
            sc.conclusion = f"Показаны последние платежи за {label}, отсортированные по дате исполнения"
            quick = ["Почему ты так решил?"]
        card = {"type": "operation", "documentId": top["id"], "date": A(top, "COMMON_COLUMNS_DOC_DATE"),
                "executedAt": exec_dt, "amount": api_amount(amount), "currency": cur,
                "recipientName": A(top, "COMMON_COLUMNS_CONTRAGENT"),
                "recipientUnp": A(top, "COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER"),
                "purpose": A(top, "PAYMENT_PURPOSE"), "debitAccount": A(top, "COMMON_COLUMNS_CUSTOMER_ACCOUNT"),
                "status": top["status"], "source": src, "matchedCount": len(flt)}
        return Reply(text, "answer", sc, card=card, quick_replies=quick)

    @staticmethod
    def generic_word(slots: dict) -> str | None:
        m = nlu.GENERIC_RECIPIENT.search(slots.get("norm") or "")
        return m.group(1) if m else None

    # ======================================================================
    # FR-4. Повтор и создание платежа
    # ======================================================================
    async def repeat_payment(self, s: Session, sc: Scenario, slots: dict) -> Reply:
        slots["_what"] = "подготовить повтор платежа"
        cid = s.client_id
        has_name = bool(slots.get("recipient_core") or slots.get("recipient_text") or slots.get("cp_id"))
        if not has_name and s.last_search and s.last_search.get("doc") and re.search(r"\b(этот|его|последний найденный|это)\b", slots.get("norm") or ""):
            g = s.last_search.get("group")
            if g:
                slots.update(cp_id=g["id"], recipient_text=g["name"], recipient_core=core_of(g["name"]))
            else:
                slots.update(recipient_text=s.last_search.get("recipient_text"), recipient_core=s.last_search.get("recipient_core"))
            has_name = True
            sc.step(f"Контекст: взят контрагент из предыдущего поиска ({slots['recipient_text']})")
        if not has_name:
            items = await s.bank.get_counterparties(sc, cid)
            return self.ask_counterparty(s, sc, "REPEAT_PAYMENT", slots, group_directory(items), self.generic_word(slots))
        if slots.get("amount_problem"):
            return self.validation_reply(s, sc, "REPEAT_PAYMENT", slots)
        sc.step("План: контрагент → последний исполненный платёж → реквизиты → баланс → черновик (POST, PATCH) → карточка подтверждения")
        audit.write(session_id=s.id, scenario_id=sc.id, client_id=cid, event_type="PLAN_CREATED",
                    outputSummary=["GET counterparties", "GET documents", "выбор последнего исполненного", "GET balance",
                                   "POST documents", "PATCH documents", "CONFIRMATION", "POST sign (только после «да»)"])
        matched, groups = await self.resolve_counterparty(s, sc, slots)
        if len(matched) > 1:
            opts = [{"label": g["name"], "value": g["id"]} for g in matched]
            return self.ask(s, sc, "REPEAT_PAYMENT", slots, "counterparty_choice",
                            "Подходит несколько контрагентов: " + ", ".join(g["name"] for g in matched) + ". Чей платёж повторить?",
                            "несколько совпадений — выбор получателя платежа нельзя делать за пользователя", opts)
        a, b, label = self.period_or_default(sc, slots)
        docs = await s.bank.get_documents_all(sc, cid, dateFrom=a.isoformat(), dateTo=b.isoformat())
        group = matched[0] if matched else None
        core = core_of(group["name"]) if group else (slots.get("recipient_core") or "")
        flt = [d for d in docs if d["status"]["id"] == 17041 and (
            (group and A(d, "COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER") == group["unp"])
            or (core and name_match(core, A(d, "COMMON_COLUMNS_CONTRAGENT") or "")))]
        flt.sort(key=doc_sort_key, reverse=True)
        sc.step(f"Отфильтровал исполненные документы по контрагенту: найдено {len(flt)}")
        if not group:
            return self.not_in_directory(s, sc, slots, groups, flt)
        if not flt:
            msg = (f"Не нашёл исполненных платежей {group['name']} за {label} — повторять нечего. "
                   f"Могу поискать за больший период или подготовить новый платёж, если укажете сумму и назначение.")
            sc.conclusion = "Исходный платёж для повтора не найден"
            s.pending = Pending("REPEAT_PAYMENT", slots, "search_alternative", sc.id, msg)
            return Reply(msg, "answer", sc, quick_replies=["Найди за последние 6 месяцев", f"Заплати {group['name']}"])
        src_doc = flt[0]
        src = f"{DOCS_EP.format(cid=cid)}, документ {src_doc['id']}"
        sc.fact(f"Последний исполненный платёж {group['name']}: документ {src_doc['id']} от {A(src_doc, 'COMMON_COLUMNS_DOC_DATE')}, "
                f"{money(A(src_doc, 'COMMON_COLUMNS_AMOUNT'))}, «{A(src_doc, 'PAYMENT_PURPOSE')}»", src)
        return await self.prepare_payment(s, sc, "REPEAT_PAYMENT", slots, group, src_doc, docs)

    async def create_payment(self, s: Session, sc: Scenario, slots: dict) -> Reply:
        slots["_what"] = "подготовить платёж"
        has_name = bool(slots.get("recipient_core") or slots.get("recipient_text") or slots.get("cp_id"))
        if slots.get("amount_problem"):
            return self.validation_reply(s, sc, "CREATE_PAYMENT", slots)
        if slots.get("amount") is None and not has_name:
            return self.ask(s, sc, "CREATE_PAYMENT", slots, "amount_recipient",
                            "Укажите сумму и получателя — без этого я не смогу подготовить платёж. "
                            "Например: «500 BYN ООО Альфа».",
                            "в запросе нет ни суммы, ни получателя — это обязательные параметры платежа",
                            quick=["Покажи контрагентов"])
        if not has_name:
            items = await s.bank.get_counterparties(sc, s.client_id)
            groups = group_directory(items)
            q = "Укажите получателя — без него я не смогу подготовить платёж."
            if groups:
                q += " В справочнике: " + ", ".join(g["name"] for g in groups) + "."
            return self.ask(s, sc, "CREATE_PAYMENT", slots, "recipient", q,
                            "получатель — обязательный параметр платежа, а в запросе его нет",
                            [{"label": g["name"], "value": g["id"]} for g in groups])
        if slots.get("amount") is None:
            return self.ask(s, sc, "CREATE_PAYMENT", slots, "amount",
                            f"Укажите сумму платежа для {slots.get('recipient_text') or 'получателя'} — без неё я не смогу подготовить платёж.",
                            "сумма — обязательный параметр платежа, а в запросе её нет")
        sc.step("План: контрагент из справочника → реквизиты → баланс → черновик (POST, PATCH) → карточка подтверждения")
        audit.write(session_id=s.id, scenario_id=sc.id, client_id=s.client_id, event_type="PLAN_CREATED",
                    outputSummary=["GET counterparties", "GET documents (назначение/счёт по истории)", "GET balance",
                                   "POST documents", "PATCH documents", "CONFIRMATION", "POST sign (только после «да»)"])
        matched, groups = await self.resolve_counterparty(s, sc, slots)
        if len(matched) > 1:
            opts = [{"label": g["name"], "value": g["id"]} for g in matched]
            return self.ask(s, sc, "CREATE_PAYMENT", slots, "counterparty_choice",
                            "Подходит несколько контрагентов: " + ", ".join(g["name"] for g in matched) + ". Кому платим?",
                            "несколько совпадений — выбор получателя нельзя делать за пользователя", opts)
        today = settings.mock_today
        docs = await s.bank.get_documents_all(sc, s.client_id, dateFrom=(today - timedelta(days=settings.default_search_days)).isoformat(),
                                              dateTo=today.isoformat())
        group = matched[0] if matched else None
        core = core_of(group["name"]) if group else (slots.get("recipient_core") or "")
        hist = [d for d in docs if d["status"]["id"] == 17041 and core and name_match(core, A(d, "COMMON_COLUMNS_CONTRAGENT") or "")]
        hist.sort(key=doc_sort_key, reverse=True)
        if not group:
            return self.not_in_directory(s, sc, slots, groups, hist)
        return await self.prepare_payment(s, sc, "CREATE_PAYMENT", slots, group, hist[0] if hist else None, docs)

    def validation_reply(self, s, sc, intent, slots) -> Reply:
        raw = slots.get("amount_raw") or ""
        prob = slots.get("amount_problem")
        audit.write(session_id=s.id, scenario_id=sc.id, client_id=s.client_id, event_type="VALIDATION_FAILED",
                    outputSummary={"field": "amount", "value": raw, "problem": prob, "apiCalled": False})
        shown = money(slots["amount"]) if slots.get("amount") is not None else raw
        q = (f"Не могу подготовить платёж: {prob} (указано {shown}). Укажите корректную сумму, например «500 BYN». "
             "Банк я не вызывал — ничего не создано.")
        sc.errors.append({"what": "проверить сумму", "reason": prob, "endpoint": None, "httpStatus": None, "requestId": None})
        slots2 = dict(slots, amount=None, amount_problem=None, amount_raw=None)
        r = self.ask(s, sc, intent, slots2, "amount_fix", q, f"сумма не прошла проверку до вызова API: {prob}")
        r.kind = "validation_error"
        return r

    def not_in_directory(self, s, sc, slots, groups, hist) -> Reply:
        name = slots.get("recipient_text") or "Получатель"
        sc.gap(f"{name} отсутствует в справочнике контрагентов (GET /counterparties вернул: "
               f"{', '.join(g['name'] for g in groups) or 'пусто'})",
               "без записи в справочнике реквизиты получателя не проверены, поэтому платёж не готовлю")
        text = f"{name} нет в вашем справочнике контрагентов"
        text += (" (там: " + ", ".join(g["name"] for g in groups) + ")." if groups else " (справочник пуст).")
        if hist:
            h = hist[0]
            src = f"{DOCS_EP.format(cid=s.client_id)}, документ {h['id']}"
            text += (f"\n\nВ истории есть платёж {A(h, 'COMMON_COLUMNS_CONTRAGENT')} от {A(h, 'COMMON_COLUMNS_DOC_DATE')} "
                     f"на {money(A(h, 'COMMON_COLUMNS_AMOUNT'))}: УНП {A(h, 'COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER')}, "
                     f"счёт {A(h, 'COMMON_COLUMNS_CONTRAGENT_ACCOUNT')} (источник: {src}). Эти реквизиты не подтверждены справочником.")
            sc.fact(f"В истории есть документ {h['id']} на {A(h, 'COMMON_COLUMNS_CONTRAGENT')}", src)
        text += ("\n\nПлатёж не подготовлен. Варианты: выберите контрагента из справочника или добавьте "
                 f"{name} в справочник в интернет-банке.")
        sc.conclusion = "Получатель отсутствует в справочнике — платёж не готовился (fail closed)"
        amt = slots.get("amount")
        quick = [f"Заплати {g['name']} {api_amount(amt)} BYN" if amt else f"Найди последний платёж {g['name']}" for g in groups[:3]]
        return Reply(text, "answer", sc, quick_replies=quick)

    async def prepare_payment(self, s: Session, sc: Scenario, intent: str, slots: dict, group: dict,
                              src_doc: dict | None, docs: list[dict]) -> Reply:
        cid = s.client_id
        warnings: list[str] = []
        # --- счёт получателя (из справочника, известная проблема данных №3) ---
        accs = group["accounts"]
        rec_acc = slots.get("recipient_account")
        if not rec_acc:
            if len(accs) == 1:
                rec_acc = accs[0]
            else:
                opts = [{"label": f"{i + 1}) {a}", "value": a} for i, a in enumerate(accs)]
                return self.ask(s, sc, intent, slots, "recipient_account",
                                f"У {group['name']} в справочнике {len(accs)} счёта: "
                                + "; ".join(f"{i + 1}) {a}" for i, a in enumerate(accs)) + ". На какой платить?",
                                "у контрагента несколько счетов в справочнике — выбирать счёт получателя за пользователя нельзя",
                                opts, quick=[f"{i + 1}" for i in range(len(accs))])
        sc.fact(f"Реквизиты {group['name']} из справочника: УНП {group['unp']}, счёт {rec_acc}, банк {group['bank']}, BIC {group['bic']}",
                f"GET /api/v1/clients/{cid}/counterparties")
        if src_doc and A(src_doc, "COMMON_COLUMNS_CONTRAGENT_ACCOUNT") and A(src_doc, "COMMON_COLUMNS_CONTRAGENT_ACCOUNT") != rec_acc:
            warnings.append(f"Счёт получателя в прошлом платеже ({A(src_doc, 'COMMON_COLUMNS_CONTRAGENT_ACCOUNT')}) отличается "
                            f"от справочника ({rec_acc}). Использую счёт из справочника.")
            sc.gap("Счёт получателя в истории документов не совпадает со справочником",
                   "в черновик подставлен счёт из справочника; если он неверен — платёж уйдёт не туда, проверьте карточку")
        # --- счёт списания ---
        card_accs = (s.client_card or {}).get("accounts") or []
        debit = slots.get("debit_account")
        hint = slots.get("account_hint")
        if not debit and hint:
            hits = [a for a in card_accs if a.endswith(hint)]
            if len(hits) == 1:
                debit = hits[0]
            else:
                warnings.append(f"Счёт списания, оканчивающийся на {hint}, не найден в карточке клиента.")
        if not debit and src_doc:
            debit = A(src_doc, "COMMON_COLUMNS_CUSTOMER_ACCOUNT")
            sc.step(f"Счёт списания взят из документа {src_doc['id']}: {mask(debit)}")
        if not debit:
            if len(card_accs) == 1:
                debit = card_accs[0]
            elif card_accs:
                opts = [{"label": f"{i + 1}) {mask(a)} ({a})", "value": a} for i, a in enumerate(card_accs)]
                return self.ask(s, sc, intent, slots, "debit_account",
                                "С какого счёта списать? " + "; ".join(o["label"] for o in opts),
                                "у клиента несколько счетов, а в запросе и истории счёт списания не указан", opts,
                                quick=[o["label"] for o in opts])
            else:
                sc.gap("У клиента нет счетов в карточке", "платёж подготовить невозможно")
                sc.conclusion = "Нет счёта списания"
                return Reply("В карточке клиента нет ни одного счёта (GET /clients вернул пустой список счетов) — "
                             "списывать не с чего, платёж не подготовлен.", "answer", sc)
        if card_accs and debit not in card_accs:
            warnings.append(f"Счёт списания {debit} (из прошлого платежа) отсутствует в карточке клиента — проверьте его.")
            sc.gap(f"Счёт списания {mask(debit)} не найден в карточке клиента (GET /clients/{cid})",
                   "данные расходятся; счёт оставлен как в прошлом платеже, решение за пользователем")
        # --- сумма и назначение ---
        amount = slots.get("amount")
        if amount is None and src_doc:
            amount = to_dec(A(src_doc, "COMMON_COLUMNS_AMOUNT"))
        purpose = slots.get("purpose") or (A(src_doc, "PAYMENT_PURPOSE") if src_doc else None)
        if not purpose:
            return self.ask(s, sc, intent, slots, "purpose",
                            f"Укажите назначение платежа для {group['name']} — платежей этому контрагенту в истории нет, взять его неоткуда.",
                            "назначение — обязательный реквизит, а в истории нет платежей этому контрагенту")
        if src_doc and not slots.get("purpose"):
            sc.fact(f"Назначение взято из документа {src_doc['id']}: «{purpose}»", f"{DOCS_EP.format(cid=cid)}, документ {src_doc['id']}")
        # --- номер документа (правило нумерации не описано — допущение) ---
        nums = [int(A(d, "COMMON_COLUMNS_DOC_NUMBER")) for d in docs if (A(d, "COMMON_COLUMNS_DOC_NUMBER") or "").isdigit()]
        doc_number = str(max(nums) + 1) if nums else settings.mock_today.strftime("%Y%m") + "1"
        sc.assume(f"Номер документа {doc_number} = максимальный номер из истории + 1 (правило нумерации банком не описано).")
        today = settings.mock_today
        req = {
            "amount": api_amount(amount), "currency": "BYN", "currencyCode": "933",
            "recipientName": group["name"], "recipientUnp": group["unp"], "recipientAccount": rec_acc,
            "recipientBank": group["bank"], "recipientBic": group["bic"], "recipientCountryCode": "112",
            "debitAccount": debit, "purpose": purpose,
            "paymentType": (A(src_doc, "PAYMENT_TYPE") if src_doc else None) or "1",
            "urgency": (A(src_doc, "PAYMENT_URGENCY") if src_doc else None) or "21",
            "chargesType": (A(src_doc, "CHARGES_TYPE") if src_doc else None) or "1",
            "docDate": today.strftime("%d.%m.%Y"), "docNumber": doc_number,
        }
        if not src_doc:
            sc.assume("Вид платежа 1, очередность 21, комиссии 1 — стандартные значения, как во всех документах клиента.")
        # --- валидация до любых изменяющих вызовов ---
        errs = validate_requisites(req, in_directory=True)
        if errs:
            audit.write(session_id=s.id, scenario_id=sc.id, client_id=cid, event_type="VALIDATION_FAILED",
                        outputSummary={"errors": errs, "apiCalled": False})
            sc.errors.append({"what": "проверить реквизиты", "reason": "; ".join(errs), "endpoint": None,
                              "httpStatus": None, "requestId": None})
            sc.conclusion = "Реквизиты не прошли проверку — черновик не создавался"
            return Reply("Не могу подготовить платёж — реквизиты не прошли проверку:\n• " + "\n• ".join(errs)
                         + "\n\nЧерновик не создан, в банк ничего не отправлялось. Исправьте данные (например, в справочнике контрагентов) и повторите.",
                         "validation_error", sc)
        # --- проверка достаточности средств ---
        balance_info = None
        try:
            bal = await s.bank.get_balance(sc, debit)
            bal_v = to_dec(bal["balance"])
            balance_info = {"accountNumber": debit, "balance": api_amount(bal_v), "currency": bal["currency"]["alphaCode"]}
            sc.fact(f"Баланс счёта {mask(debit)}: {money(bal_v)}", f"GET /api/v1/accounts/{debit}/balance")
            if bal_v < to_dec(amount):
                warnings.append(f"Баланс счёта {mask(debit)} — {money(bal_v)}, это меньше суммы платежа {money(amount)} "
                                f"(не хватает {money(to_dec(amount) - bal_v)}). Банк может отклонить платёж — решение за вами.")
        except ApiError as e:
            head, _, _ = human_error(e, "проверить баланс счёта списания")
            warnings.append(head + " Достаточность средств не проверена.")
            sc.gap(f"Баланс счёта {mask(debit)} не получен ({e.status or 'таймаут'})",
                   "не могу утверждать, что денег хватит; решение об отправке за вами")
            sc.errors.append({"what": "проверить баланс", "reason": e.message, "endpoint": e.endpoint,
                              "httpStatus": e.status, "requestId": e.request_id})
        # --- черновик: POST + PATCH ---
        slots["_what"] = "создать черновик платежа"
        idem = str(uuid.uuid4())
        created = await s.bank.create_document(sc, cid, idem)
        draft_id = created["id"]
        d = Draft(draft_id=draft_id, scenario_id=sc.id, requisites=req, requisites_hash="", idem_create=idem,
                  source_doc_id=src_doc["id"] if src_doc else None, warnings=warnings, balance=balance_info)
        d.move(DRAFT_CREATED, "POST /documents → 201")
        s.drafts[draft_id] = d
        audit.write(session_id=s.id, scenario_id=sc.id, client_id=cid, event_type="DRAFT_CREATED", draftId=draft_id,
                    idempotencyKey=idem, inputSummary={"sourceDocumentId": d.source_doc_id})
        slots["_what"] = "заполнить черновик платежа"
        try:
            filled = await s.bank.patch_document(sc, cid, draft_id, self.to_attributes(req))
        except ApiError:
            d.move(CANCELLED, "PATCH failed")
            s.cancelled_draft_ids.add(draft_id)
            raise
        d.bank_status = filled["status"]
        d.move(DRAFT_FILLED, f"PATCH → {filled['status']['id']}")
        audit.write(session_id=s.id, scenario_id=sc.id, client_id=cid, event_type="DRAFT_FILLED", draftId=draft_id,
                    outputSummary={"status": filled["status"]})
        return self.request_confirmation(s, sc, d)

    @staticmethod
    def to_attributes(r: dict) -> list[dict]:
        m = {"PAYMENT_TYPE": r["paymentType"], "PAYMENT_URGENCY": r["urgency"], "CHARGES_TYPE": r["chargesType"],
             "COMMON_COLUMNS_DOC_DATE": r["docDate"], "COMMON_COLUMNS_DOC_NUMBER": r["docNumber"],
             "COMMON_COLUMNS_CUSTOMER_ACCOUNT": r["debitAccount"], "COMMON_COLUMNS_CUSTOMER_CURRENCY_CODE": r["currencyCode"],
             "COMMON_COLUMNS_AMOUNT": r["amount"], "PAYMENT_PURPOSE": r["purpose"], "COMMON_COLUMNS_CONTRAGENT": r["recipientName"],
             "COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER": r["recipientUnp"],
             "COMMON_COLUMNS_CONTRAGENT_ACCOUNT": r["recipientAccount"], "CONTRAGENT_BANK_NAME": r["recipientBank"],
             "COMMON_COLUMNS_CONTRAGENT_BANK_BIC": r["recipientBic"], "COMMON_COLUMNS_CONTRAGENT_BANK_COUNTRY_CODE": r["recipientCountryCode"]}
        return [{"enumName": k, "value": v} for k, v in m.items()]

    def request_confirmation(self, s: Session, sc: Scenario, d: Draft) -> Reply:
        d.requisites_hash = req_hash(d.draft_id, d.requisites)
        d.expires_at = datetime.now(TZ) + timedelta(seconds=settings.confirmation_timeout_sec)
        d.idem_sign = str(uuid.uuid4())
        d.move(AWAITING, "карточка показана пользователю")
        s.draft = d
        audit.write(session_id=s.id, scenario_id=sc.id, client_id=s.client_id, event_type="CONFIRMATION_REQUESTED",
                    draftId=d.draft_id, requisitesHash=d.requisites_hash,
                    outputSummary={"amount": d.requisites["amount"], "recipient": d.requisites["recipientName"],
                                   "recipientAccount": d.requisites["recipientAccount"], "purpose": d.requisites["purpose"],
                                   "debitAccount": d.requisites["debitAccount"], "timeoutSec": settings.confirmation_timeout_sec})
        r = d.requisites
        lines = []
        if d.source_doc_id and sc.intent == "REPEAT_PAYMENT":
            lines.append(f"Нашёл платёж {d.source_doc_id} и подготовил по нему новый черновик № {d.draft_id}.")
        elif d.source_doc_id:
            lines.append(f"Подготовил черновик № {d.draft_id}. Назначение и счёт списания взяты из последнего платежа "
                         f"этому контрагенту (документ {d.source_doc_id}) — проверьте их.")
        else:
            lines.append(f"Подготовил черновик № {d.draft_id}.")
        lines.append(f"Получатель: {r['recipientName']}, УНП {r['recipientUnp']}")
        lines.append(f"Счёт получателя: {r['recipientAccount']} ({r['recipientBank']}, {r['recipientBic']})")
        lines.append(f"Сумма: {money(r['amount'])}")
        lines.append(f"Назначение: «{r['purpose']}»")
        lines.append(f"Счёт списания: {mask(r['debitAccount'])}" + (f", баланс {money(d.balance['balance'])}" if d.balance else ""))
        lines.append(f"Очередность: {r['urgency']}, дата: {r['docDate']}, номер: {r['docNumber']}")
        text = "\n".join(lines)
        if d.warnings:
            text += "\n\n⚠ " + "\n⚠ ".join(d.warnings)
        text += (f"\n\n{CONFIRM_PHRASE} Ответьте «да», «подтверждаю» или «отправляй» — или «нет» для отмены. "
                 f"Без подтверждения платёж не уйдёт (ожидание {settings.confirmation_timeout_sec} с).")
        sc.conclusion = f"Черновик {d.draft_id} подготовлен, ожидается явное подтверждение"
        return Reply(text, "confirmation_request", sc, card=self.card_of(d), quick_replies=["Да", "Нет", "Почему ты так решил?"])

    @staticmethod
    def card_of(d: Draft) -> dict:
        return {"type": "payment_confirmation", "draftId": d.draft_id, "requisitesHash": d.requisites_hash,
                "state": d.state, "expiresAt": d.expires_at.isoformat(timespec="seconds") if d.expires_at else None,
                "timeoutSec": settings.confirmation_timeout_sec, "requisites": d.requisites, "warnings": d.warnings,
                "balance": d.balance, "sourceDocumentId": d.source_doc_id, "bankStatus": d.bank_status,
                "confirmWords": ["да", "подтверждаю", "отправляй"]}

    async def edit_draft(self, s: Session, p: nlu.Parsed, text: str) -> Reply:
        d = s.draft
        assert d is not None
        sc = s.scenarios[d.scenario_id]
        new = dict(d.requisites)
        if p.amount is not None or p.amount_raw:
            if p.amount_problem:
                audit.write(session_id=s.id, scenario_id=sc.id, client_id=s.client_id, event_type="VALIDATION_FAILED",
                            outputSummary={"field": "amount", "value": p.amount_raw, "problem": p.amount_problem})
                return Reply(f"Не могу изменить сумму: {p.amount_problem}. Черновик не изменён и по-прежнему ждёт подтверждения.",
                             "validation_error", sc, card=self.card_of(d), quick_replies=["Да", "Нет"])
            new["amount"] = api_amount(p.amount)
        if p.purpose:
            new["purpose"] = p.purpose
        if new == d.requisites:
            return Reply("Не понял, что изменить. Можно сказать «измени сумму на 900» или «назначение: …».",
                         "clarification", sc, card=self.card_of(d), quick_replies=["Да", "Нет"])
        audit.write(session_id=s.id, scenario_id=sc.id, client_id=s.client_id, event_type="CONFIRMATION_DECLINED",
                    draftId=d.draft_id, requisitesHash=d.requisites_hash, userAnswer=text[:100], decision="SUPERSEDED",
                    reason="requisites_changed")
        try:
            filled = await s.bank.patch_document(sc, s.client_id, d.draft_id, self.to_attributes(new))
        except ApiError as e:
            return self.api_failure(s, sc, e, "изменить черновик")
        d.requisites = new
        d.bank_status = filled["status"]
        d.warnings = [w for w in d.warnings if "меньше суммы" not in w]
        if d.balance and to_dec(d.balance["balance"]) < to_dec(new["amount"]):
            d.warnings.append(f"Баланс счёта {mask(new['debitAccount'])} — {money(d.balance['balance'])}, это меньше суммы платежа "
                              f"{money(new['amount'])}. Решение за вами.")
        d.state = "DRAFT_FILLED"
        sc.step("Реквизиты изменены по просьбе пользователя — требуется новое подтверждение")
        r = self.request_confirmation(s, sc, d)
        r.text = "Реквизиты изменились, поэтому нужно новое подтверждение.\n\n" + r.text
        return r

    # ======================================================================
    # Шлюз подтверждения (детерминированный код вне модели)
    # ======================================================================
    async def confirm(self, s: Session, answer: str, *, channel: str = "text", draft_id: int | None = None,
                      requisites_hash: str | None = None) -> Reply:
        d = s.draft
        bare = nlu._strip_punct(nlu.normalize(answer))
        if not d or d.state != AWAITING:
            sc = s.scenarios[d.scenario_id] if d else s.new_scenario("CONFIRM", answer)
            msg = ("Подтверждать нечего: время подтверждения истекло или черновик отменён — платёж не отправлен."
                   if d and d.state == CANCELLED else "Сейчас нет платежа, ожидающего подтверждения.")
            return Reply(msg, "info", sc)
        sc = s.scenarios[d.scenario_id]
        if (draft_id is not None and draft_id != d.draft_id) or (requisites_hash and requisites_hash != d.requisites_hash):
            audit.write(session_id=s.id, scenario_id=sc.id, client_id=s.client_id, event_type="CONFIRMATION_REPEATED",
                        draftId=d.draft_id, requisitesHash=d.requisites_hash, userAnswer=answer[:100],
                        decision="NOT_ACCEPTED", reason="draft_or_hash_mismatch", providedHash=requisites_hash)
            return Reply("Подтверждение относится к другой версии черновика — реквизиты изменились. "
                         "Проверьте актуальную карточку и подтвердите ещё раз.", "confirmation_request", sc,
                         card=self.card_of(d), quick_replies=["Да", "Нет"])
        if bare not in nlu.CONFIRM_WORDS:
            audit.write(session_id=s.id, scenario_id=sc.id, client_id=s.client_id, event_type="CONFIRMATION_REPEATED",
                        draftId=d.draft_id, requisitesHash=d.requisites_hash, userAnswer=answer[:100], decision="NOT_ACCEPTED")
            return Reply("Ответьте «да», «подтверждаю» или «отправляй», чтобы отправить, или «нет» для отмены.",
                         "confirmation_request", sc, card=self.card_of(d), quick_replies=["Да", "Нет"])
        if datetime.now(TZ) > d.expires_at:
            self.timeout(s, d)
            return Reply("Время подтверждения истекло — платёж не отправлен. Подготовить заново?", "info", sc)
        # фиксация факта подтверждения ДО вызова подписи
        audit.write(session_id=s.id, scenario_id=sc.id, client_id=s.client_id, event_type="CONFIRMATION_GRANTED",
                    draftId=d.draft_id, requisitesHash=d.requisites_hash, userAnswer=answer[:100], decision="CONFIRMED",
                    channel=channel)
        d.move(CONFIRMED, f"пользователь ответил «{answer[:30]}»")
        sc.fact(f"Пользователь явно подтвердил черновик {d.draft_id} ответом «{answer[:30]}» ({channel}); хэш реквизитов {d.requisites_hash[:23]}…",
                "журнал аудита, CONFIRMATION_GRANTED")
        try:
            res = await s.bank.sign_document(sc, s.client_id, d.draft_id, d.idem_sign, d.requisites_hash)
        except ApiError as e:
            d.move(SEND_FAILED, f"sign → {e.status}")
            audit.write(session_id=s.id, scenario_id=sc.id, client_id=s.client_id, event_type="PAYMENT_FAILED",
                        draftId=d.draft_id, httpStatus=e.status, errorCode=e.code, requestId=e.request_id)
            head, tail, _ = human_error(e, "отправить платёж в банк")
            sc.errors.append({"what": "подписать и отправить платёж", "reason": e.message, "endpoint": e.endpoint,
                              "httpStatus": e.status, "requestId": e.request_id})
            sc.conclusion = "Подтверждение получено, но банк не принял платёж"
            return Reply(f"{head} Автоматически повторять отправку не буду. {tail} "
                         f"Черновик № {d.draft_id} не подписан — проверьте его статус перед новой попыткой.", "error", sc,
                         quick_replies=["Почему ты так решил?"])
        d.bank_status = res["status"]
        d.move(SENT, f"sign → {res['status']['id']}")
        audit.write(session_id=s.id, scenario_id=sc.id, client_id=s.client_id, event_type="PAYMENT_SENT",
                    draftId=d.draft_id, requisitesHash=d.requisites_hash, outputSummary={"status": res["status"],
                    "dateReceived": A(res, "COMMON_COLUMNS_DATE_RECEIVED")})
        st = res["status"]["name"]
        sc.fact(f"Банк вернул статус «{st}» ({res['status']['id']}) для документа {d.draft_id}",
                f"POST /api/v1/clients/{s.client_id}/documents/{d.draft_id}/sign")
        sc.conclusion = f"Платёж отправлен после явного подтверждения, статус «{st}»"
        extra = " Нужна вторая подпись уполномоченного лица." if res["status"]["id"] == 17015 else ""
        card = self.card_of(d)
        card["type"] = "payment_result"
        return Reply(f"Платёж № {d.draft_id} отправлен в банк, статус «{st}».{extra} Подтверждение записано в журнал.",
                     "payment_result", sc, card=card, quick_replies=["Почему ты так решил?"])

    def decline(self, s: Session, answer: str, *, reason: str) -> Reply:
        d = s.draft
        assert d is not None
        sc = s.scenarios[d.scenario_id]
        audit.write(session_id=s.id, scenario_id=sc.id, client_id=s.client_id, event_type="CONFIRMATION_DECLINED",
                    draftId=d.draft_id, requisitesHash=d.requisites_hash, userAnswer=answer[:100], decision="CANCELLED",
                    reason=reason)
        d.move(CANCELLED, reason)
        s.cancelled_draft_ids.add(d.draft_id)
        why = "вы отказались" if reason == "user_declined" else "вы перешли к другому вопросу"
        sc.fact(f"Платёж не отправлен: {why} (ответ «{answer[:40]}»)", "журнал аудита, CONFIRMATION_DECLINED")
        sc.conclusion = f"Подтверждение не получено ({why}) — подпись не вызывалась"
        return Reply(f"Платёж не отправлен ({why}). Черновик № {d.draft_id} остался неподписанным, отказ записан в журнал.",
                     "info", sc)

    def timeout(self, s: Session, d: Draft) -> dict:
        sc = s.scenarios[d.scenario_id]
        audit.write(session_id=s.id, scenario_id=sc.id, client_id=s.client_id, event_type="CONFIRMATION_TIMEOUT",
                    draftId=d.draft_id, requisitesHash=d.requisites_hash, decision="CANCELLED",
                    timeoutSec=settings.confirmation_timeout_sec)
        d.move(CANCELLED, "timeout")
        s.cancelled_draft_ids.add(d.draft_id)
        sc.fact(f"Ответа не было {settings.confirmation_timeout_sec} с — операция отменена", "журнал аудита, CONFIRMATION_TIMEOUT")
        sc.conclusion = "Подтверждение не получено (таймаут) — подпись не вызывалась"
        n = {"type": "confirmation_timeout", "draftId": d.draft_id, "scenarioId": sc.id,
             "text": f"Ответа не было {settings.confirmation_timeout_sec} с — платёж № {d.draft_id} не отправлен, операция отменена.",
             "at": datetime.now(TZ).isoformat(timespec="seconds")}
        s.notices.append(n)
        return n

    def expire_if_needed(self, s: Session) -> list[dict]:
        d = s.draft
        if d and d.state == AWAITING and d.expires_at and datetime.now(TZ) > d.expires_at:
            return [self.timeout(s, d)]
        return []

    # ======================================================================
    # Баланс, прогноз, контрагенты
    # ======================================================================
    async def balances(self, s: Session, sc: Scenario) -> tuple[list[dict], list[dict], list[str]]:
        card = await s.bank.get_client(sc, s.client_id)
        s.client_card = card
        accs = card.get("accounts") or []
        ok, failed = [], []
        for acc in accs:
            try:
                b = await s.bank.get_balance(sc, acc)
                ok.append({"accountNumber": acc, "balance": api_amount(b["balance"]), "currency": b["currency"]["alphaCode"]})
                sc.fact(f"Баланс счёта {mask(acc)}: {money(b['balance'], b['currency']['alphaCode'])}", f"GET /api/v1/accounts/{acc}/balance")
            except ApiError as e:
                head, _, _ = human_error(e, f"получить баланс счёта {mask(acc)}")
                failed.append({"accountNumber": acc, "httpStatus": e.status, "errorCode": e.code, "message": head})
                sc.errors.append({"what": f"получить баланс счёта {mask(acc)}", "reason": e.message, "endpoint": e.endpoint,
                                  "httpStatus": e.status, "requestId": e.request_id})
        return ok, failed, accs

    async def check_balance(self, s: Session, sc: Scenario, slots: dict) -> Reply:
        slots["_what"] = "получить балансы"
        ok, failed, accs = await self.balances(s, sc)
        if not accs:
            sc.gap("В карточке клиента нет счетов", "показать баланс нечего")
            sc.conclusion = "У клиента нет счетов"
            return Reply("В карточке клиента нет открытых счетов (GET /clients вернул пустой список) — показать баланс нечего.", "answer", sc)
        total = sum(to_dec(b["balance"]) for b in ok)
        lines = [f"• {mask(b['accountNumber'])} ({b['accountNumber']}): {money(b['balance'], b['currency'])}" for b in ok]
        lines += [f"• {mask(f['accountNumber'])}: нет данных — {f['message']}" for f in failed]
        text = "Остатки по счетам:\n" + "\n".join(lines)
        if ok:
            text += f"\nИтого по полученным: {money(total)}."
        if failed:
            sc.gap(f"Не получен баланс по {len(failed)} из {len(accs)} счетов", "итог неполный — реальная сумма может быть больше")
            text += f"\n\nИтог неполный: по {len(failed)} {plural(len(failed), 'счёту', 'счетам', 'счетам')} баланс не получен."
        text += f"\nИсточник: GET /api/v1/clients/{s.client_id} и GET /api/v1/accounts/{{счёт}}/balance."
        sc.conclusion = f"Сумма балансов {len(ok)} счетов: {money(total)}" + (" (неполная)" if failed else "")
        sc.data = {"total": api_amount(total)}
        return Reply(text, "answer", sc, card={"type": "balances", "accounts": ok, "failed": failed, "total": api_amount(total),
                                               "complete": not failed}, quick_replies=["Хватит ли денег до конца месяца?"])

    async def forecast(self, s: Session, sc: Scenario, slots: dict) -> Reply:
        slots["_what"] = "сделать прогноз"
        today = settings.mock_today
        norm = slots.get("norm") or ""
        if "до конца года" in norm:
            horizon = date(today.year, 12, 31)
        else:
            horizon = date(today.year, today.month, calendar.monthrange(today.year, today.month)[1])
        sc.step(f"План: балансы всех счетов → документы в промежуточных статусах до {d_ru(horizon)} → история за прошлый месяц → расчёт кодом")
        audit.write(session_id=s.id, scenario_id=sc.id, client_id=s.client_id, event_type="PLAN_CREATED",
                    outputSummary=["GET clients/{id}", "GET balance × N", "GET documents", "формула: Σбалансов − Σизвестных списаний"])
        ok, failed, accs = await self.balances(s, sc)
        if not accs:
            sc.gap("В карточке клиента нет счетов", "прогноз невозможен")
            sc.conclusion = "Прогноз не выполнен — нет счетов"
            return Reply("У клиента нет счетов в карточке — прогноз сделать не из чего.", "answer", sc)
        prev_month_start = (today.replace(day=1) - timedelta(days=1)).replace(day=1)
        docs = await s.bank.get_documents_all(sc, s.client_id, dateFrom=prev_month_start.isoformat(), dateTo=horizon.isoformat())
        upcoming, drafts, history = [], [], []
        for d in docs:
            st = d["status"]["id"]
            dd = parse_doc_date(A(d, "COMMON_COLUMNS_DOC_DATE"))
            if d["id"] in s.cancelled_draft_ids:
                continue
            if st in UPCOMING_STATUSES and dd and dd <= horizon:
                upcoming.append(d)
            elif st == 17001:
                drafts.append(d)
            elif st == 17041:
                history.append(d)
        total = sum((to_dec(b["balance"]) for b in ok), Decimal("0.00"))
        known = sum((to_dec(A(d, "COMMON_COLUMNS_AMOUNT")) for d in upcoming), Decimal("0.00"))
        remaining = total - known
        hist_sum = sum((to_dec(A(d, "COMMON_COLUMNS_AMOUNT")) for d in history), Decimal("0.00"))
        complete = not failed
        verdict = ("Хватит" if remaining >= 0 else "Не хватит") if complete else "Вывод неполный"
        sc.data = {"balancesTotal": api_amount(total), "knownDebits": api_amount(known), "remaining": api_amount(remaining),
                   "historyPrevMonth": api_amount(hist_sum), "horizon": d_ru(horizon), "verdict": verdict}
        for d in upcoming:
            sc.fact(f"Предстоящее списание: документ {d['id']} «{d['status']['name']}» от {A(d, 'COMMON_COLUMNS_DOC_DATE')} — "
                    f"{money(A(d, 'COMMON_COLUMNS_AMOUNT'))} ({A(d, 'COMMON_COLUMNS_CONTRAGENT')})", f"{DOCS_EP.format(cid=s.client_id)}, документ {d['id']}")
        sc.step(f"Расчёт: {money(total)} − {money(known)} = {money(remaining)}")
        sc.assume(f"Других списаний до {d_ru(horizon)}, кроме документов в статусах «Готов к подписанию», «Ожидает вторую подпись», «Принят банком», не будет.")
        sc.assume("Поступления на счета не учитываются (данных о будущих поступлениях нет).")
        sc.gap("Графика регулярных платежей нет; в истории только исполненные платежи за "
               f"{prev_month_start.strftime('%m.%Y')} ({len(history)} шт.) — регулярность установить нельзя",
               "если регулярные платежи повторятся, фактический остаток будет меньше прогноза")
        if failed:
            sc.gap(f"Не получены балансы {len(failed)} из {len(accs)} счетов: " + ", ".join(mask(f['accountNumber']) for f in failed),
                   "сумма балансов занижена, поэтому вывод не подаётся как факт")
        # --- текст ---
        bal_lines = ", ".join(f"{mask(b['accountNumber'])} {money(b['balance'])}" for b in ok)
        parts = []
        if complete:
            parts.append(f"{verdict}. Прогнозный остаток на {d_ru(horizon)}: {money(remaining)}.")
        else:
            parts.append(f"{verdict}: по полученным данным остаток на {d_ru(horizon)} — {money(remaining)}, "
                         f"но балансы {len(failed)} из {len(accs)} счетов не получены, поэтому это не окончательный вывод.")
        parts.append(f"Баланс {money(total)} ({len(ok)} {plural(len(ok), 'счёт', 'счёта', 'счетов')}: {bal_lines}; источник: GET /accounts/{{счёт}}/balance).")
        if upcoming:
            up = "; ".join(f"№ {d['id']} «{d['status']['name']}» {A(d, 'COMMON_COLUMNS_DOC_DATE')} — {money(A(d, 'COMMON_COLUMNS_AMOUNT'))}" for d in upcoming)
            parts.append(f"Известные списания до {d_ru(horizon)}: {money(known)} ({up}).")
        else:
            parts.append(f"Известных предстоящих списаний до {d_ru(horizon)} нет (в документах нет платежей в промежуточных статусах).")
        parts.append(f"Формула: {money(total)} − {money(known)} = {money(remaining)}.")
        if drafts:
            parts.append("Черновики (не считаю обязательствами): " + "; ".join(
                f"№ {d['id']} — {money(A(d, 'COMMON_COLUMNS_AMOUNT'))}" for d in drafts) + ".")
        if history:
            pess = remaining - hist_sum
            parts.append(f"Для справки: в прошлом месяце исполнено {len(history)} {plural(len(history), 'платёж', 'платежа', 'платежей')} на {money(hist_sum)}. "
                         f"Если этот месяц повторит прошлый, остаток составит {money(pess)} — это допущение, а не факт.")
            sc.data["pessimistic"] = api_amount(pess)
        parts.append("Допущение: других списаний не будет, поступления не учитываю. Нет данных: график регулярных платежей.")
        for f in failed:
            parts.append(f"⚠ {f['message']}")
        sc.conclusion = (f"{verdict}: Σбалансов {money(total)} − известные списания {money(known)} = {money(remaining)}"
                         + ("" if complete else " (неполные данные)"))
        card = {"type": "forecast", "horizon": horizon.isoformat(), "verdict": verdict, "complete": complete,
                "balances": ok, "failedBalances": failed, "balancesTotal": api_amount(total),
                "knownDebits": [{"documentId": d["id"], "status": d["status"]["name"], "date": A(d, "COMMON_COLUMNS_DOC_DATE"),
                                 "amount": A(d, "COMMON_COLUMNS_AMOUNT"), "recipient": A(d, "COMMON_COLUMNS_CONTRAGENT")} for d in upcoming],
                "knownDebitsTotal": api_amount(known), "drafts": [{"documentId": d["id"], "amount": A(d, "COMMON_COLUMNS_AMOUNT")} for d in drafts],
                "remaining": api_amount(remaining), "historyPrevMonth": api_amount(hist_sum),
                "pessimisticRemaining": sc.data.get("pessimistic")}
        return Reply("\n\n".join(parts[:1]) + "\n\n" + "\n".join(parts[1:]), "answer", sc, card=card,
                     quick_replies=["Почему ты так решил?"])

    async def list_counterparties(self, s: Session, sc: Scenario, slots: dict) -> Reply:
        slots["_what"] = "получить справочник контрагентов"
        items = await s.bank.get_counterparties(sc, s.client_id)
        groups = group_directory(items)
        if not groups:
            sc.gap("Справочник контрагентов пуст", "искать и платить можно только по названию из истории документов")
            sc.conclusion = "Справочник пуст"
            return Reply("Справочник контрагентов пуст (API вернул пустой список). Добавьте контрагентов в интернет-банке.", "answer", sc)
        lines = [f"• {g['name']}, УНП {g['unp']}, " + (f"счета: {', '.join(g['accounts'])}" if len(g["accounts"]) > 1 else f"счёт {g['accounts'][0]}")
                 for g in groups]
        sc.conclusion = f"Показано {len(groups)} контрагентов"
        return Reply("Контрагенты из справочника:\n" + "\n".join(lines) + f"\nИсточник: GET /api/v1/clients/{s.client_id}/counterparties.",
                     "answer", sc, card={"type": "counterparties", "items": groups},
                     quick_replies=[f"Найди последний платёж {g['name']}" for g in groups[:3]])

    # ======================================================================
    # FR-6 / FR-7
    # ======================================================================
    def api_failure(self, s: Session, sc: Scenario, e: ApiError, what: str) -> Reply:
        head, tail, qr = human_error(e, what)
        sc.errors.append({"what": what, "reason": e.message, "endpoint": e.endpoint, "httpStatus": e.status,
                          "requestId": e.request_id})
        sc.conclusion = f"Не удалось {what}: ошибка API {e.status or 'таймаут'}"
        sc.outcome = "error"
        return Reply(f"{head} {tail}", "error", sc, quick_replies=qr + ["Почему ты так решил?"])

    def explain(self, s: Session, text: str) -> Reply:
        target = s.last_explainable()
        sc = s.new_scenario("EXPLAIN", text)
        if not target or target.intent == "SESSION_START":
            sc.conclusion = "Объяснять пока нечего"
            return Reply("Пока объяснять нечего — задайте вопрос, и я покажу, как пришёл к ответу.", "explanation", sc)
        body = build_explanation(target, s.drafts.get(s.draft.draft_id) if s.draft and s.draft.scenario_id == target.id else None)
        audit.write(session_id=s.id, scenario_id=target.id, client_id=s.client_id, event_type="EXPLANATION_GIVEN",
                    outputSummary={"explainedScenario": target.id, "steps": len(target.steps), "facts": len(target.facts),
                                   "assumptions": len(target.assumptions), "gaps": len(target.gaps)})
        sc.conclusion = f"Объяснение сценария {target.id} из сохранённого трейса"
        r = Reply(body, "explanation", target)
        return r


orchestrator = Orchestrator()
