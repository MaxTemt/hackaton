"""Детерминированный валидатор реквизитов (вне языковой модели)."""
from __future__ import annotations

import re
from decimal import Decimal, InvalidOperation

IBAN_RE = re.compile(r"^BY\d{2}[A-Z0-9]{24}$")


def iban_format_ok(iban: str | None) -> bool:
    return bool(iban) and len(iban) == 28 and bool(IBAN_RE.match(iban))


def iban_checksum_ok(iban: str | None) -> bool:
    if not iban_format_ok(iban):
        return False
    s = iban[4:] + iban[:4]
    num = "".join(str(int(c, 36)) for c in s)
    return int(num) % 97 == 1


def unp_ok(unp: str | None) -> bool:
    return bool(unp) and bool(re.fullmatch(r"\d{9}", unp))


def amount_problem(raw) -> str | None:
    """Возвращает текст проблемы с суммой или None, если сумма корректна."""
    if raw is None or raw == "":
        return "сумма не указана"
    try:
        d = Decimal(str(raw))
    except (InvalidOperation, ValueError):
        return "сумма не является числом"
    if d.is_nan() or d.is_infinite():
        return "сумма не является числом"
    if d <= 0:
        return "сумма должна быть больше нуля"
    if d.as_tuple().exponent < -2:
        return "у суммы больше двух знаков после запятой"
    if d > Decimal("999999999.99"):
        return "сумма слишком большая"
    return None


def validate_requisites(r: dict, *, in_directory: bool) -> list[str]:
    """Проверки перед показом карточки (FR-4). Возвращает список понятных пользователю ошибок."""
    errors: list[str] = []
    p = amount_problem(r.get("amount"))
    if p:
        errors.append(f"Сумма: {p}.")
    if not r.get("recipientName"):
        errors.append("Не указан получатель.")
    if not in_directory:
        errors.append("Получатель отсутствует в справочнике контрагентов.")
    if not unp_ok(r.get("recipientUnp")):
        errors.append(f"УНП получателя «{r.get('recipientUnp') or '—'}» должен состоять из 9 цифр.")
    acc = r.get("recipientAccount")
    if not iban_format_ok(acc):
        errors.append(f"Счёт получателя «{acc or '—'}» не похож на IBAN (28 символов, начинается с BY).")
    elif not iban_checksum_ok(acc):
        errors.append(f"У счёта получателя {acc} не сходится контрольная сумма IBAN — возможна опечатка в справочнике.")
    if not (r.get("purpose") or "").strip():
        errors.append("Не указано назначение платежа.")
    if not iban_format_ok(r.get("debitAccount")):
        errors.append("Не определён счёт списания.")
    return errors
