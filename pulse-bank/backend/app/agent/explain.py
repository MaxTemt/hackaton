"""FR-7. Объяснение строится из сохранённого трейса, а не придумывается заново.

Порядок: что получил → какие шаги выполнил → на каком основании вывод → допущения → пробелы → уточнения/ошибки.
"""
from __future__ import annotations

from .formatting import money
from .trace import Scenario

INTENT_RU = {
    "SEARCH_TRANSACTION": "поиск операции", "REPEAT_PAYMENT": "повтор платежа", "CREATE_PAYMENT": "подготовка платежа",
    "CHECK_BALANCE": "проверка баланса", "FORECAST_BALANCE": "прогноз остатка", "LIST_COUNTERPARTIES": "справочник контрагентов",
    "OUT_OF_SCOPE": "запрос вне компетенции", "ACCESS_DENIED": "запрос по другому клиенту",
}


def build_explanation(sc: Scenario, draft=None) -> str:
    out: list[str] = [f"Как я пришёл к ответу на «{sc.userText}» ({INTENT_RU.get(sc.intent, sc.intent)}, сценарий {sc.id}):"]
    if sc.facts:
        out.append("\nЧто получил (факты из API):")
        for f in sc.facts:
            out.append(f"• {f['text']}" + (f" — источник: {f['source']}" if f.get("source") else ""))
    if sc.steps:
        out.append("\nКакие шаги выполнил:")
        for s in sc.steps:
            line = f"{s.n}. {s.action}"
            if s.endpoint:
                line += f" — {s.endpoint} → {s.httpStatus or 'нет ответа'}"
                if s.result:
                    line += f", {s.result}"
            out.append(line)
    if sc.clarifications:
        out.append("\nПочему задавал уточняющий вопрос:")
        for c in sc.clarifications:
            out.append(f"• «{c['question']}» — потому что {c['reason']}.")
    if sc.errors:
        out.append("\nЧто пошло не так:")
        for e in sc.errors:
            src = f" ({e['endpoint']} → {e['httpStatus'] or 'нет ответа'}, requestId {e['requestId']})" if e.get("endpoint") else " (проверка до вызова API)"
            out.append(f"• Не удалось {e['what']}: {e['reason']}{src}.")
    if sc.conclusion:
        out.append(f"\nНа каком основании вывод: {sc.conclusion}.")
    if sc.data.get("verdict"):
        d = sc.data
        out.append(f"Расчёт: баланс {money(d['balancesTotal'])} − известные списания {money(d['knownDebits'])} = {money(d['remaining'])} "
                   f"на {d['horizon']}." + (f" Сценарий «как в прошлом месяце»: {money(d['pessimistic'])} (допущение)." if d.get("pessimistic") else ""))
    if sc.assumptions:
        out.append("\nДопущения (могут оказаться неверными):")
        out += [f"• {a}" for a in sc.assumptions]
    if sc.gaps:
        out.append("\nПробелы в данных и как они повлияли:")
        out += [f"• {g['text']} → {g['impact']}" for g in sc.gaps]
    if draft is not None:
        out.append(f"\nСостояние платежа: {draft.state}. История: " + " → ".join(h["to"] for h in draft.history) + ".")
    if not (sc.assumptions or sc.gaps):
        out.append("\nДопущений и пробелов не было: всё взято из ответов API.")
    return "\n".join(out)
