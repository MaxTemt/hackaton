# Интеграция голосового модуля

Голос — это **ещё один канал ввода** того же агента. Логика, проверки и подтверждение платежа одинаковы для
текста и голоса. Аудио и текст не уходят в публичные облачные сервисы (требование ТЗ: модель в защищённом контуре):
распознавание выполняет `stt-service` (Faster-Whisper) на том же компьютере, что и бэкенд.

```
Телефон (mobile, expo-audio, m4a)
   │  POST /agent/stt  (X-API-Key агента)              ← основной путь в приложении
   ▼
backend :8000  ── POST /transcribe (X-API-Key STT) ──▶ stt-service :9000 (127.0.0.1, Faster-Whisper small)
   ◀── {text, confidence, durationMs}
   │
   ▼
Телефон: текст попадает в поле ввода → человек проверяет → обычное сообщение POST /messages
```

Есть и второй путь — `POST /agent/sessions/{sid}/voice`: распознавание и сразу ответ агента
(`AgentReply.transcript`). Там действует порог `STT_MIN_CONFIDENCE`: неуверенное «да» не подтверждает платёж.

Почему так:
- ключ STT-сервиса хранится только в `backend/.env`, в приложение он не попадает;
- `stt-service` слушает только `127.0.0.1`, из сети и из интернета он недоступен;
- в интернет (туннель) или в Wi-Fi открывается один адрес — бэкенд.

## Вариант 1 — stt-service по HTTP (используется по умолчанию)
```
POST {STT_HTTP_URL}            multipart/form-data: file=<аудио с расширением>, language=ru
                               заголовок X-API-Key: {STT_HTTP_API_KEY}
200 → { "text": "Хватит ли денег до конца месяца?", "confidence": 0.81, "durationMs": 1850, ... }
422 → речь не обнаружена (бэкенд считает это пустым результатом и переспрашивает)
```
- `confidence` — 0…1 (exp от среднего avg_logprob Whisper), либо `null` — тогда порог не применяется.
- Настройки в `backend/.env`: `STT_PROVIDER=http`, `STT_HTTP_URL=http://127.0.0.1:9000/transcribe`,
  `STT_HTTP_API_KEY` (копируется из `stt-service/.env` скриптом `backend/scripts/init_env.py`), `STT_TIMEOUT_SEC=60`.
- Ошибки: недоступен → «Сервис распознавания речи недоступен…»; 401 → подсказка проверить `STT_HTTP_API_KEY`;
  400 → неподдерживаемый формат; 413 → слишком длинная запись.

Заглушка с тем же контрактом (без модели):
```bash
FAKE_STT_TEXT="Какой у меня баланс?" uvicorn scripts.fake_stt_server:app --port 9000
```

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
  переспрос. Неуверенное распознавание (ниже `STT_MIN_CONFIDENCE`, в `.env.example` 0.5) никогда не подтверждает платёж — агент переспросит.
- Если STT ошибся в сумме/получателе, это видно на карточке до подтверждения: карточка обязательна и на голосе.
- В журнале аудита канал подтверждения записывается (`voice` / `text` / `button`).

## TTS
Поле `speechText` — первая содержательная фраза без масок счетов и технических ссылок («BYN» → «белорусских
рублей»). Озвучивать на устройстве (например, `expo-speech`) или своим TTS в контуре. Полный `text` и карточку
показывать на экране всегда.

## Формат записи в Expo
`RecordingPresets.HIGH_QUALITY` → AAC `.m4a` (iOS/Android), `webm/opus` в браузере. stt-service принимает m4a, mp3, wav, ogg, webm
и aac и декодирует их сам (библиотека av), ffmpeg ставить не нужно. Запись в приложении —
`mobile/src/hooks/useVoiceRecorder.ts`, отправка — `mobile/src/api/stt.ts`.
