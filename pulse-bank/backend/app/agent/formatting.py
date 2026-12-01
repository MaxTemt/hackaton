"""Форматирование сумм, дат и счетов для ответа пользователю (п. 7.3 / 9.4 ТЗ)."""
from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal, ROUND_HALF_UP

CURRENCY = {"933": "BYN", "840": "USD", "978": "EUR", "643": "RUB"}
MONTHS_GEN = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа",
              "сентября", "октября", "ноября", "декабря"]


def to_dec(v) -> Decimal:
    return Decimal(str(v)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def money(v, currency: str = "BYN") -> str:
    d = to_dec(v)
    sign = "−" if d < 0 else ""
    d = abs(d)
    whole, frac = f"{d:.2f}".split(".")
    groups = []
    while whole:
        groups.insert(0, whole[-3:])
        whole = whole[:-3]
    return f"{sign}{' '.join(groups)},{frac} {currency}".strip()


def api_amount(v) -> str:
    return f"{to_dec(v):.2f}"


def mask(acc: str | None) -> str:
    if not acc:
        return "—"
    return f"…{acc[-4:]}"


def d_ru(d: date | datetime | None) -> str:
    return d.strftime("%d.%m.%Y") if d else "—"


def parse_doc_date(s: str | None) -> date | None:
    if not s:
        return None
    try:
        return datetime.strptime(s.strip()[:10], "%d.%m.%Y").date()
    except ValueError:
        return None


def parse_doc_dt(s: str | None) -> datetime | None:
    if not s:
        return None
    for fmt in ("%d.%m.%Y %H:%M:%S", "%d.%m.%Y"):
        try:
            return datetime.strptime(s.strip(), fmt)
        except ValueError:
            continue
    return None


def plural(n: int, one: str, few: str, many: str) -> str:
    n = abs(n)
    if n % 10 == 1 and n % 100 != 11:
        return one
    if 2 <= n % 10 <= 4 and not 12 <= n % 100 <= 14:
        return few
    return many
