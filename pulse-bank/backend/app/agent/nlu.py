"""Распознавание намерения и параметров. Детерминированные правила на русском языке.

Языковая модель не нужна для базовой работы (данные не покидают контур).
Опционально (LLM_PROVIDER=ollama) локальная модель используется как fallback для
неопознанных реплик — см. llm.py.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
import calendar

CONFIRM_WORDS = {"да", "подтверждаю", "отправляй", "да подтверждаю", "да отправляй", "да, подтверждаю", "да, отправляй"}
DECLINE_WORDS = {"нет", "не", "отмена", "отменить", "отмени", "не надо", "не отправляй", "стоп", "нет не надо",
                 "нет, не надо", "не подтверждаю", "отказ", "отказываюсь"}
AMBIGUOUS_ACK = {"ок", "окей", "ok", "okay", "ага", "угу", "наверное", "можно", "давай", "хорошо", "ладно", "пожалуй",
                 "наверно", "вроде да", "может быть", "+", "👍", "👌", "✅", "го", "лады", "конечно", "yes", "y", "да?"}

LEGAL_FORMS = r"(?:ооо|оао|зао|одо|чуп|чтуп|уп|руп|ип|ао|пао)"
GENERIC_RECIPIENT = re.compile(r"\b(поставщик\w*|контрагент\w*|получател\w*|партн[её]р\w*|ему|ей|им|туда|подрядчик\w*|исполнител\w*)\b")

MONTHS = {
    1: ("январ",), 2: ("феврал",), 3: ("март",), 4: ("апрел",), 5: ("ма[йяе]",), 6: ("июн",), 7: ("июл",),
    8: ("август",), 9: ("сентябр",), 10: ("октябр",), 11: ("ноябр",), 12: ("декабр",),
}


@dataclass
class Parsed:
    raw: str
    norm: str
    intent: str | None = None
    amount: Decimal | None = None
    amount_raw: str | None = None
    amount_problem: str | None = None
    recipient_text: str | None = None      # «ООО Гамма», «ООО», «Гамма»
    recipient_core: str | None = None      # «гамма»
    generic_recipient: bool = False
    period: tuple[date, date, str] | None = None
    account_hint: str | None = None        # последние 4 цифры счёта списания
    choice: str | None = None              # ответ на вопрос выбора: «1», «2», «…0000»
    purpose: str | None = None
    other_client_id: int | None = None
    flags: dict = field(default_factory=dict)


def normalize(text: str) -> str:
    t = text.strip().lower().replace("ё", "е")
    t = re.sub(r"[«»\"“”]", "", t)
    t = re.sub(r"\s+", " ", t)
    return t


def _strip_punct(t: str) -> str:
    return re.sub(r"[\s.!,;:)(]+$", "", re.sub(r"^[\s.!,;:)(]+", "", t))


def parse_amount(norm: str, *, loose: bool) -> tuple[Decimal | None, str | None, str | None]:
    """(сумма, исходный текст, проблема). loose=True разрешает число без валюты."""
    # без даты dd.mm(.yyyy), без 9+ значных чисел (УНП/счета)
    num = r"(?P<sign>[-−–]|минус\s*)?\s*(?P<num>\d{1,3}(?:[ \u00a0]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)"
    cur = r"\s*(?P<cur>byn|бел\.?\s*руб\w*|белорусских рубл\w*|руб\w*|р\.(?!\w)|р(?=\s|$)|br)"
    m = re.search(num + cur, norm)
    if not m:
        m = re.search(r"сумм\w*\s*(?:на|в|=|:)?\s*" + num, norm)
    if not m and loose:
        for mm in re.finditer(num, norm):
            s, e = mm.span("num")
            token = mm.group("num")
            before, after = norm[max(0, s - 1):s], norm[e:e + 1]
            if re.fullmatch(r"\d{9,}", token.replace(" ", "")):
                continue
            if before in (".", "…", "№") or after in (".",) and re.match(r"\.\d", norm[e:e + 2] or ""):
                continue
            if re.search(r"(сч[её]т\w*|№|номер|договор\w*|документ\w*)\s*$", norm[:mm.start()]):
                continue
            m = mm
            break
    if not m:
        if re.search(r"\b(много|немного|сколько-нибудь|сколько нибудь|денег|деньги)\b", norm) and not re.search(r"\d", norm):
            return None, None, None
        return None, None, None
    raw = (m.group("sign") or "") + m.group("num")
    val = m.group("num").replace(" ", "").replace("\u00a0", "").replace(",", ".")
    try:
        d = Decimal(val)
    except InvalidOperation:
        return None, raw, "сумма не является числом"
    if m.group("sign"):
        d = -d
    if d <= 0:
        return d, raw, "сумма должна быть больше нуля"
    if d.as_tuple().exponent < -2:
        return d, raw, "у суммы больше двух знаков после запятой"
    return d, raw, None


def parse_period(norm: str, today: date) -> tuple[date, date, str] | None:
    m = re.search(r"с\s*(\d{2})\.(\d{2})\.(\d{4})\s*(?:по|до|-)\s*(\d{2})\.(\d{2})\.(\d{4})", norm)
    if m:
        a = date(int(m[3]), int(m[2]), int(m[1]))
        b = date(int(m[6]), int(m[5]), int(m[4]))
        return a, b, f"{a:%d.%m.%Y}–{b:%d.%m.%Y}"
    for mon, stems in MONTHS.items():
        if re.search(r"\b(?:за|в|во)\s+" + stems[0] + r"\w*", norm) or re.search(r"\b" + stems[0] + r"\w*\s+\d{4}", norm):
            ym = re.search(stems[0] + r"\w*\s+(\d{4})", norm)
            year = int(ym[1]) if ym else (today.year if mon <= today.month else today.year - 1)
            a = date(year, mon, 1)
            b = date(year, mon, calendar.monthrange(year, mon)[1])
            names = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"]
            return a, b, f"{names[mon - 1]} {year}"
    if re.search(r"за (последн\w+ )?(месяц|30 дней)", norm):
        return today - timedelta(days=30), today, "последние 30 дней"
    if re.search(r"за (последн\w+ )?(неделю|7 дней)", norm):
        return today - timedelta(days=7), today, "последние 7 дней"
    m = re.search(r"за (последн\w+ )?(\d+) (месяц|месяца|месяцев)", norm)
    if m:
        n = int(m[2])
        return today - timedelta(days=30 * n), today, f"последние {n} мес."
    if re.search(r"за (последн\w+ )?(три|3) месяц", norm) or "за квартал" in norm:
        return today - timedelta(days=90), today, "последние 3 месяца"
    if re.search(r"за (последн\w+ )?(полгода|6 месяцев)", norm):
        return today - timedelta(days=182), today, "последние 6 месяцев"
    if re.search(r"за (этот|текущий) месяц", norm):
        return today.replace(day=1), today, "текущий месяц"
    if re.search(r"за (прошлый|предыдущий) месяц", norm):
        last = today.replace(day=1) - timedelta(days=1)
        return last.replace(day=1), last, "прошлый месяц"
    if re.search(r"за (весь период|все время|всё время|год)", norm):
        return today - timedelta(days=365), today, "последний год"
    return None


def parse_recipient(raw: str, norm: str) -> tuple[str | None, str | None, bool]:
    m = re.search(r"\b(" + LEGAL_FORMS + r")\s+[\"«']?([a-zа-я0-9][\w\-]*)", norm)
    generic = bool(GENERIC_RECIPIENT.search(norm))
    if m:
        form, core = m.group(1), m.group(2)
        stop = {"на", "за", "по", "с", "со", "в", "сумму", "сумма", "byn", "руб", "рублей"}
        if core in stop or re.fullmatch(r"\d+([.,]\d+)?", core):
            return form.upper(), None, generic
        # оригинальное написание
        om = re.search(r"(?i)\b(" + LEGAL_FORMS + r")\s+[\"«']?([\w\-]+)", raw.replace("ё", "е").replace("Ё", "Е"))
        disp = f"{form.upper()} {om.group(2) if om else core.capitalize()}"
        return disp, core, generic
    m2 = re.search(r"\b(" + LEGAL_FORMS + r")\b", norm)
    if m2 and not re.search(r"\bип\b", norm[:2]):
        return m2.group(1).upper(), None, generic
    return None, None, generic


def parse(text: str, today: date) -> Parsed:
    norm = normalize(text)
    bare = _strip_punct(norm)
    p = Parsed(raw=text, norm=norm)

    # другой клиент
    m = re.search(r"\b(20000000\d\d)\b", norm)
    if m:
        p.other_client_id = int(m.group(1))

    # подтверждение / отказ — только закрытые списки
    if bare in CONFIRM_WORDS:
        p.intent = "CONFIRM"
        return p
    if bare in DECLINE_WORDS or re.fullmatch(r"нет[, ]+(не надо|не отправляй|отмен\w*|спасибо)", bare):
        p.intent = "DECLINE"
        return p
    if bare in AMBIGUOUS_ACK or (bare and not re.search(r"[a-zа-я0-9]", bare)):
        p.intent = "AMBIGUOUS_ACK"
        return p

    # параметры
    p.recipient_text, p.recipient_core, p.generic_recipient = parse_recipient(text, norm)
    p.period = parse_period(norm, today)
    am = re.search(r"(?:со?|с)\s+сч[её]т\w*\s*(?:№\s*)?(?:\.\.\.|…)?\s*(?:by\w*?)?(\d{4})\b", norm)
    if am:
        p.account_hint = am.group(1)
    pm = re.search(r"назначени\w*\s*[:\-—]?\s*(.+)$", text, flags=re.I)
    if pm:
        p.purpose = pm.group(1).strip().strip("«»\"")
    cm = re.fullmatch(r"(?:на\s+)?(?:сч[её]т\s*)?(?:№\s*)?(?:\.\.\.|…)?\s*(\d{4}|\d)\s*(?:-?й)?", bare) \
        or re.fullmatch(r"(первый|второй|третий|четв[её]ртый)( сч[её]т| вариант)?", bare)
    if cm:
        words = {"первый": "1", "второй": "2", "третий": "3", "четвертый": "4", "четвёртый": "4"}
        p.choice = words.get(cm.group(1), cm.group(1))

    # намерение
    if re.search(r"\bпочему\b|объясни|на каком основании|как ты (это )?(решил|посчитал|понял|определил)|откуда (ты )?(взял|данные|цифры)", norm):
        p.intent = "EXPLAIN"
    elif re.search(r"\bхватит\b|хватает|хватит ли|прогноз|до конца (месяца|года|недели)|достаточно ли|уйду ли в минус|не уйду в минус", norm):
        p.intent = "FORECAST_BALANCE"
    elif re.search(r"(измени|поменяй|исправь|замени|сделай)\s+(сумм|назначени)|^сумм\w*\s+\d|^назначени", norm):
        p.intent = "EDIT_DRAFT"
    elif re.search(r"\bповтор\w*", norm):
        p.intent = "REPEAT_PAYMENT"
    elif re.search(r"\b(переведи|перевести|перевод\w*|заплати|заплатить|оплати|оплатить|перечисли\w*|отправь\w*|скинь|кинь|создай плат\w*|сделай плат\w*|подготовь плат\w*|новый плат\w*)\b", norm) \
            and not re.search(r"\bнайди\b|\bпокажи\b", norm):
        p.intent = "CREATE_PAYMENT"
    elif re.search(r"баланс|остат(ок|ки|ке|ка)|сколько (у меня )?(денег|на сч[её]т)|сколько у меня|сколько средств", norm):
        p.intent = "CHECK_BALANCE"
    elif re.search(r"контрагент|справочник", norm) and not re.search(r"плат[её]ж|операци|найди", norm):
        p.intent = "LIST_COUNTERPARTIES"
    elif re.search(r"\b(найди|найти|поиск|ищи|покажи|когда|последн\w*|плат[её]ж\w*|платил\w*|операци\w*|транзакц\w*|выписк\w*|списани\w*)\b", norm):
        p.intent = "SEARCH_TRANSACTION"

    amount_loose = p.intent in ("CREATE_PAYMENT", "REPEAT_PAYMENT", "EDIT_DRAFT")
    p.amount, p.amount_raw, p.amount_problem = parse_amount(norm, loose=amount_loose)
    if p.intent is None and (p.amount is not None or p.amount_raw):
        p.flags["bare_amount"] = True
    if re.search(r"\b(привет|здравствуй\w*|добрый (день|вечер|утро)|что ты умеешь|помощь|help)\b", norm) and p.intent is None:
        p.intent = "HELP"
    return p
