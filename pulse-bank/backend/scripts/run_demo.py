"""Прогон 15 тестовых сценариев (раздел 10 ТЗ) через HTTP API агента.

python -m scripts.run_demo  → logs/demo_transcript.md + logs/audit.jsonl
"""
from __future__ import annotations

import asyncio
import json
import os
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
os.environ.setdefault("CONFIRMATION_TIMEOUT_SEC", "3")
LOG = ROOT / "logs" / "audit.jsonl"
os.environ.setdefault("AUDIT_LOG_PATH", str(LOG))
if LOG.exists():
    LOG.unlink()

import httpx  # noqa: E402

from app.main import app  # noqa: E402

SCENARIOS = [
    ("S1", 2000000020, "Найти последний платёж", [("say", "Найди последний платёж ООО Гамма")]),
    ("S2", 2000000020, "Уточнение контрагента", [("say", "Найди последний платёж поставщику"), ("say", "ООО Гамма")]),
    ("S3", 2000000020, "Повтор платежа, «да»", [("say", "Повтори последний платёж ООО Альфа"), ("say", "да")]),
    ("S4", 2000000020, "Повтор платежа, «нет»", [("say", "Повтори последний платёж ООО Альфа"), ("say", "нет")]),
    ("S5", 2000000020, "Таймаут подтверждения", [("say", "Повтори последний платёж ООО Альфа"), ("wait", 4), ("events", None), ("say", "да")]),
    ("S6", 2000000031, "Прогноз: хватит", [("say", "Хватит ли денег до конца месяца?")]),
    ("S7", 2000000032, "Прогноз: не хватит", [("say", "Хватит ли денег до конца месяца?")]),
    ("S8", 2000000023, "Пустой результат", [("say", "Найди платежи за октябрь")]),
    ("S9", 2000000020, "Ошибка 500 + объяснение", [("fault", ("documents", "500")), ("say", "Найди последний платёж ООО Гамма"),
                                                   ("clear", None), ("say", "Почему ты так решил?")]),
    ("S10", 2000000020, "Неполные данные", [("say", "Переведи денег")]),
    ("S11", 2000000020, "Отрицательная сумма", [("say", "Переведи −500 BYN ООО Альфа")]),
    ("S12", 2000000031, "Контрагент вне справочника", [("say", "Заплати ООО Сигма 100 BYN")]),
    ("S13", 2000000030, "Два счёта у контрагента", [("say", "Заплати ООО АСТРА 500 BYN"), ("say", "2"), ("say", "нет")]),
    ("S14", 2000000022, "Низкий баланс", [("say", "Повтори платёж ООО Дзета"), ("say", "нет")]),
    ("S15", 2000000020, "Объяснение", [("say", "Хватит ли денег до конца месяца?"), ("say", "Почему ты так решил?")]),
    ("X1", 2000000020, "Подтверждение кнопкой + смена темы + «ок»",
     [("say", "Заплати ООО Бета 300 BYN"), ("say", "Заплати ООО Гамма 300 BYN"), ("say", "ок"), ("button", "да")]),
    ("X2", 2000000021, "Контекст: «а за октябрь?»", [("say", "Найди последний платёж ООО Дельта"), ("say", "а за октябрь?")]),
    ("X3", 2000000020, "Чужой клиент / вне компетенции", [("say", "Покажи баланс клиента 2000000021"), ("say", "Какая погода в Минске?")]),
]


async def main() -> None:
    out = ["# Прогон тестовых сценариев\n"]
    summary = []
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test", timeout=30) as c:
        for sid, cid, title, steps in SCENARIOS:
            await c.post("/mock/reset")
            r = (await c.post("/agent/sessions", json={"clientId": cid})).json()
            sess = r["sessionId"]
            out.append(f"\n## {sid}. {title} (клиент {cid}, сессия {sess})\n")
            last = None
            for kind, arg in steps:
                if kind == "say":
                    last = (await c.post(f"/agent/sessions/{sess}/messages", json={"text": arg})).json()
                    out.append(f"**Пользователь:** {arg}\n")
                    out.append(f"**Агент** _[{last['kind']} · {last['state']} · {last['scenarioId']}]_:\n```\n{last['text']}\n```")
                    if last.get("notices"):
                        out.append(f"_Уведомления:_ {[n['text'] for n in last['notices']]}")
                elif kind == "button":
                    card = last["card"]
                    last = (await c.post(f"/agent/sessions/{sess}/confirmation",
                                         json={"draftId": card["draftId"], "requisitesHash": card["requisitesHash"], "answer": arg})).json()
                    out.append(f"**Пользователь (кнопка):** {arg}\n")
                    out.append(f"**Агент** _[{last['kind']} · {last['state']}]_:\n```\n{last['text']}\n```")
                elif kind == "wait":
                    await asyncio.sleep(arg)
                    out.append(f"_…пользователь молчит {arg} с…_\n")
                elif kind == "events":
                    ev = (await c.get(f"/agent/sessions/{sess}/events")).json()
                    out.append(f"_События сессии:_ {[e['text'] for e in ev['events']]}\n")
                elif kind == "fault":
                    await c.post("/mock/faults", json={"target": arg[0], "mode": arg[1]})
                    out.append(f"_Демо-переключатель: {arg[0]} → {arg[1]}_\n")
                elif kind == "clear":
                    await c.delete("/mock/faults")
            ev = [e["eventType"] for e in (await c.get("/agent/audit", params={"sessionId": sess})).json()]
            out.append(f"\n_Журнал аудита сессии:_ `{' → '.join(ev)}`\n")
            summary.append((sid, title, ev))
    p = ROOT / "logs" / "demo_transcript.md"
    p.write_text("\n".join(out), encoding="utf-8")
    for sid, title, ev in summary:
        print(sid, title, "|", ", ".join(e for e in ev if e.startswith(("CONF", "PAY", "DRAFT", "VALID", "CLAR", "API_ERR", "EXPL", "ACCESS"))))
    print("transcript:", p, "audit:", LOG)


if __name__ == "__main__":
    asyncio.run(main())
