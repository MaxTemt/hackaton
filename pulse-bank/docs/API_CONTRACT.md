# Контракт API агента (для команды фронтенда)

База: `http://<host>:8000`. Формат — JSON, UTF-8. CORS открыт (`CORS_ORIGINS`).
TypeScript-типы: `mobile/src/api/agentTypes.ts`, готовый клиент: `mobile/src/api/agentClient.ts`,
преобразование ответов для экранов: `mobile/src/agent/backendAdapter.ts`.

**Ключ доступа.** Если в `backend/.env` задан `AGENT_API_KEY` (его генерирует `start_backend.bat`), все запросы
к `/agent/*` и `/mock/*`, кроме `/agent/health`, должны нести заголовок `X-API-Key: <ключ>`, иначе 401.
Мобильное приложение берёт ключ из `mobile/.env` (`EXPO_PUBLIC_API_KEY`).

## Эндпоинты

| Метод | Путь | Назначение |
|---|---|---|
| GET | `/agent/health` | статус, «сегодня» mock-часов, подключённые STT/LLM, таймаут подтверждения |
| GET | `/agent/clients` | список тестовых клиентов `[{id, name, type, accounts}]` (имитация входа) |
| POST | `/agent/sessions` | `{clientId}` → `{sessionId, clientId, client, reply}` — приветствие в `reply` |
| GET | `/agent/sessions/{sid}` | состояние сессии (state, активный черновик) |
| POST | `/agent/sessions/{sid}/messages` | `{text, channel: "text"\|"voice"}` → `AgentReply` |
| POST | `/agent/sessions/{sid}/voice` | multipart: `file` (аудио), `language=ru` → `AgentReply` с `transcript` |
| POST | `/agent/stt` | multipart: `file`, `language=ru` → `{text, confidence, provider, durationMs}`. Только распознавание: приложение вставляет текст в поле ввода, человек проверяет и отправляет. 502 — STT-сервис недоступен или неверный ключ |
| GET | `/agent/sessions/{sid}/overview` | данные экранов из API банка: `{client, accounts[{number, balance}], counterparties[], documents[], gaps[], today}`. Частичный сбой не роняет ответ: недоступное перечислено в `gaps` |
| POST | `/agent/sessions/{sid}/confirmation` | кнопки карточки: `{draftId, requisitesHash, answer: "да"\|"нет"}` → `AgentReply` |
| GET | `/agent/sessions/{sid}/events?after=N` | асинхронные уведомления `{events: Notice[], next}` (таймаут подтверждения) |
| GET | `/agent/sessions/{sid}/scenarios/{scenarioId}` | полная трасса сценария (шаги, вызовы API) |
| GET | `/agent/audit?sessionId=&scenarioId=&eventType=` | записи журнала аудита |
| POST/DELETE | `/mock/faults`, POST `/mock/reset` | демо: сбои mock API и сброс данных |

Ошибки HTTP самого агента: 404 «Сессия не найдена», 422 — невалидное тело. Ошибки банка (500, 403, таймаут)
приходят как обычный `AgentReply` с `kind: "error"` и человеческим текстом.

## AgentReply
```jsonc
{
  "sessionId": "s-3ad76b4d",
  "scenarioId": "sc-…",            // ссылка на трассу; null для служебных ответов
  "intent": "REPEAT_PAYMENT",       // SEARCH_TRANSACTION | CHECK_BALANCE | LIST_COUNTERPARTIES | REPEAT_PAYMENT |
                                    // CREATE_PAYMENT | EDIT_DRAFT | FORECAST_BALANCE | EXPLAIN | CONFIRM | DECLINE | HELP | OUT_OF_SCOPE
  "kind": "confirmation_request",   // answer | clarification | confirmation_request | payment_result |
                                    // error | validation_error | explanation | info
  "state": "AWAITING_CONFIRMATION", // IDLE | AWAITING_CLARIFICATION | AWAITING_CONFIRMATION
  "text": "Черновик платежа подготовлен. Подтвердите отправку…",
  "speechText": "короткая версия для озвучивания",
  "card": { … } | null,             // см. ниже
  "quickReplies": ["Да", "Нет"],    // подсказки-чипы; при нажатии отправлять как обычное сообщение
  "sources":  [{ "step": 1, "action": "…", "endpoint": "GET /clients/{id}/documents", "httpStatus": 200, "requestId": "…", "result": "…", "ok": true }],
  "facts":    [{ "text": "…", "source": "GET …" }],
  "assumptions": ["Период поиска не указан — взяты последние 90 дней"],
  "gaps":     [{ "text": "Баланс счёта …0011 недоступен", "impact": "вывод неполный" }],
  "notices":  [Notice],             // уведомления, случившиеся между запросами (например, таймаут)
  "transcript": { "text": "…", "confidence": 0.93, "provider": "http" } | null   // только для /voice
}
```

## Карточки (`card.type`)
| type | Когда | Ключевые поля |
|---|---|---|
| `operation` | найдена операция | documentId, date, executedAt, amount, currency, recipientName, recipientUnp, purpose, debitAccount, status{id,name,statusColor}, source, matchedCount |
| `balances` | баланс | accounts[{accountNumber, balance, currency}], failed[{accountNumber, httpStatus, errorCode, message}], total, complete |
| `counterparties` | справочник | items[{id, name, unp, bank, bic, accounts[]}] |
| `forecast` | прогноз | horizon, verdict («Хватит» / «Не хватит» / «Вывод неполный»), complete, balances, failedBalances, balancesTotal, knownDebits[], knownDebitsTotal, drafts[], remaining, historyPrevMonth, pessimisticRemaining |
| `payment_confirmation` | черновик ждёт подтверждения | draftId, **requisitesHash**, state, expiresAt, timeoutSec, requisites{…}, warnings[], balance, sourceDocumentId, bankStatus, confirmWords |
| `payment_result` | платёж отправлен | те же поля + bankStatus{id,name} (17020 «Принят банком» / 17015 «Ожидает второй подписи») |

Суммы — строки с двумя знаками (`"6750.80"`), чтобы не терять копейки. Форматирование — на клиенте.

## Поток подтверждения платежа
```
пользователь: «Повтори последний платёж ООО Гамма»
  ← kind=confirmation_request, state=AWAITING_CONFIRMATION, card.type=payment_confirmation (draftId, requisitesHash, expiresAt)
пользователь: кнопка «Да»  → POST /confirmation {draftId, requisitesHash, answer:"да"}
           или текст «да» → POST /messages {text:"да"}
           или голос «да»  → POST /voice
  ← kind=payment_result, state=IDLE, card.type=payment_result
```
Правила, которые фронт должен соблюдать:
1. Кнопку «Да» показывать **только** на карточке, у которой `draftId` совпадает с последним `payment_confirmation`
   и `state == AWAITING_CONFIRMATION`. Старые карточки делать неактивными.
2. Всегда передавать `requisitesHash` из карточки. Если реквизиты изменились (правка суммы и т.п.), сервер
   вернёт отказ и попросит подтвердить новый черновик.
3. «ок», «давай», 👍 — не подтверждение; сервер переспросит. Не подставляйте «да» за пользователя.
4. Пока `state == AWAITING_CONFIRMATION`, опрашивайте `GET /events?after=<next>` раз в 2–3 с.
   Событие `confirmation_timeout` → черновик отменён, кнопки нужно погасить.
   Таймер обратного отсчёта можно рисовать по `expiresAt`, но решение о таймауте принимает сервер.
5. Любое сообщение на другую тему во время ожидания отменяет черновик (сервер сообщит об этом в тексте).

## Notice
```json
{ "type": "confirmation_timeout", "draftId": 20095305, "scenarioId": "sc-…", "text": "Время подтверждения истекло…", "at": "2026-12-01T13:30:00+03:00" }
```
