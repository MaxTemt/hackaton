# Интеграция голосового модуля

Голос — это **ещё один канал ввода** того же агента. Логика, проверки и подтверждение платежа одинаковы для
текста и голоса. Аудио и текст не уходят в публичные облачные сервисы (требование ТЗ: модель в защищённом контуре).

```
Expo (expo-audio, m4a/webm) ──POST /agent/sessions/{sid}/voice──▶ backend
     backend: STT-провайдер ──▶ текст + confidence
              confidence < STT_MIN_CONFIDENCE (0.6) или пусто → «Не расслышал…» (kind=clarification)
              иначе → тот же конвейер, что POST /messages (channel=voice)
     ◀── AgentReply { text, speechText, card, transcript{text, confidence, provider} }
Expo: показывает transcript как реплику пользователя, text/card — как ответ, speechText — озвучивает (TTS)
```

## Вариант 1 — свой STT-сервис по HTTP (рекомендуется для параллельной разработки)
Команда голоса поднимает сервис с одним эндпоинтом:
```
POST {STT_HTTP_URL}            multipart/form-data: file=<аудио>, language=ru
200 → { "text": "Хватит ли денег до конца месяца?", "confidence": 0.93, "durationMs": 1850 }
```
- `confidence` — 0…1, либо `null`, если модель не умеет (тогда порог не применяется).
- Любая ошибка/таймаут (30 с) → пользователь увидит «Сервис распознавания речи недоступен…».

Запуск бэкенда:
```bash
STT_PROVIDER=http STT_HTTP_URL=http://127.0.0.1:9000/stt uvicorn app.main:app --port 8000
```
Пока настоящей модели нет — заглушка с тем же контрактом:
```bash
FAKE_STT_TEXT="Какой у меня баланс?" uvicorn scripts.fake_stt_server:app --port 9000
```
(Проверено: голосовой запрос через заглушку → прогноз «Не хватит, −1 295,00 BYN» для клиента 2000000032,
событие `VOICE_TRANSCRIBED` в журнале аудита.)

## Вариант 2 — локальный faster-whisper в процессе бэкенда
```bash
pip install -r requirements-voice.txt
STT_PROVIDER=faster_whisper WHISPER_MODEL=small uvicorn app.main:app --port 8000
```
CPU, int8. `confidence` = exp(среднего avg_logprob сегментов).

## Вариант 3 — свой класс
Реализуйте `STTProvider.transcribe(audio: bytes, mime: str, language) -> STTResult` в `backend/app/voice/stt.py`
и зарегистрируйте в `get_provider()`.

## Голос и подтверждение платежа
- «да», «подтверждаю», «отправляй» голосом подтверждают так же, как текстом; «ок», «давай», «наверное» —
  переспрос. Неуверенное распознавание (< 0.6) никогда не подтверждает платёж — агент переспросит.
- Если STT ошибся в сумме/получателе, это видно на карточке до подтверждения: карточка обязательна и на голосе.
- В журнале аудита канал подтверждения записывается (`voice` / `text` / `button`).

## TTS
Поле `speechText` — первая содержательная фраза без масок счетов и технических ссылок («BYN» → «белорусских
рублей»). Озвучивать на устройстве (например, `expo-speech`) или своим TTS в контуре. Полный `text` и карточку
показывать на экране всегда.

## Формат записи в Expo
`RecordingPresets.HIGH_QUALITY` → AAC `.m4a` (iOS/Android), `webm/opus` в браузере. Если вашей модели нужен WAV
16 кГц — конвертируйте в STT-сервисе (ffmpeg), клиент не меняется.
