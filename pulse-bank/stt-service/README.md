# stt-service — распознавание речи (Faster-Whisper)

Часть проекта ПУЛЬС Бизнес. Превращает голосовую запись в текст на этом компьютере, без облачных сервисов.
К сервису обращается только `backend`; телефон напрямую с ним не общается.

```
телефон → backend :8000 (POST /agent/stt) → stt-service 127.0.0.1:9000 (POST /transcribe) → текст
```

## Запуск (Windows)
Обычно отдельно запускать не нужно: корневой `start_all.bat` запускает всё.
Отдельно: дважды щёлкните `start_server.bat`. Он:
1. создаёт виртуальное окружение `venv` и ставит зависимости;
2. создаёт `.env` с новым ключом `STT_API_KEY` (на экран не выводится);
3. запускает сервер на `http://127.0.0.1:9000`.

Первый запуск долгий: скачивается модель Whisper `small` (~500 МБ). Готово, когда видно `Application startup complete`.
Ключ из `.env` бэкенд копирует себе сам (`backend/scripts/init_env.py`) — вводить его никуда не нужно.

## Структура
```
stt-service/
├── app/
│   ├── config.py        # настройки из .env
│   ├── transcriber.py   # Faster-Whisper: загрузка модели, распознавание, confidence
│   └── main.py          # FastAPI: /transcribe, /health, проверка ключа, лимиты
├── scripts/
│   ├── init_env.py      # создаёт .env с ключом
│   └── check_api.py     # проверка API на своём аудиофайле
├── tests/test_api.py    # 10 тестов
├── start_server.bat     # запуск на Windows
├── check_api.bat        # проверка: check_api.bat путь\к\файлу.m4a
├── requirements.txt, requirements-dev.txt, .env.example
```

## API

### `POST /transcribe`
Заголовок `X-API-Key: <STT_API_KEY>`, тело `multipart/form-data`: поле `file` (m4a, mp3, wav, ogg, webm, aac).

Ответ 200:
```json
{
  "text": "Покажи баланс расчётного счёта",
  "language": "ru",
  "language_probability": 1.0,
  "duration_seconds": 2.4,
  "durationMs": 2400,
  "confidence": 0.82
}
```
`confidence` — 0…1 (exp от среднего `avg_logprob` Whisper). Бэкенд использует его как порог `STT_MIN_CONFIDENCE`.

Ошибки: `401` — нет или неверный ключ; `400` — неподдерживаемый или битый файл; `413` — файл больше
`STT_MAX_FILE_SIZE_MB` или запись длиннее `STT_MAX_AUDIO_SECONDS`; `422` — речь не обнаружена.

### `GET /health`
Без ключа. `{"status": "healthy", "model_loaded": true}`.

## Настройки (`.env`)

| Переменная | По умолчанию | Описание |
|---|---|---|
| `STT_API_KEY` | создаётся автоматически | Ключ доступа к API |
| `STT_MODEL_SIZE` | `small` | `tiny`, `base`, `small`, `medium`, `large-v3`. Больше — точнее, но медленнее |
| `STT_DEVICE` | `cpu` | `cuda` при наличии видеокарты NVIDIA |
| `STT_COMPUTE_TYPE` | `int8` | `float16` для `cuda` |
| `STT_LANGUAGE` | `ru` | Язык распознавания |
| `STT_MAX_FILE_SIZE_MB` | `20` | Максимальный размер файла |
| `STT_MAX_AUDIO_SECONDS` | `60` | Максимальная длина аудио |
| `STT_MAX_CONCURRENT` | `1` | Сколько записей распознаётся одновременно |
| `STT_CORS_ORIGINS` | пусто | Только для браузерных клиентов, через запятую |

После изменения `.env` перезапустите сервер. Если поменяли `STT_API_KEY` — перезапустите и `backend/start_backend.bat`
(он скопирует новый ключ).

## Проверка на своём файле
```
check_api.bat C:\путь\к\запись.m4a
```

## Тесты
```
venv\Scripts\python.exe -m pip install -r requirements-dev.txt
venv\Scripts\python.exe -m pytest
```

## Частые проблемы

| Проблема | Решение |
|---|---|
| `python` не найден | Установите Python 3.10+ и отметьте «Add Python to PATH» |
| Сервер не стартует: `STT_API_KEY is not set` | Запустите `start_server.bat` — он создаст `.env` |
| Порт 9000 занят | Закройте старое окно сервера (например, прежнюю версию из `D:\speech-to-text`) |
| Первый запуск очень долгий | Скачивается модель Whisper, это один раз |
| Распознавание медленное | Поставьте `STT_MODEL_SIZE=base` в `.env` |
| `TypeError: open() got an unexpected keyword argument 'metadata_errors'` | Неверная версия `av`: нужна `av==17.1.0` из `requirements.txt` |

## Безопасность
- Сервер слушает только `127.0.0.1` — из сети и из интернета он недоступен.
- `.env` и ключ не публикуйте (`.env` уже в `.gitignore`).
- Аудио хранится во временном файле только на время распознавания и сразу удаляется.
