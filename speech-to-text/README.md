# Speech-to-Text API

Сервис распознавания русской речи для банковского AI-ассистента.
Принимает аудиофайл и возвращает текст. Работает локально на **FastAPI + Faster-Whisper**:
аудио не отправляется во внешние сервисы распознавания.

## Структура

```
speech-to-text/
├── app/
│   ├── config.py        # настройки (читаются из .env)
│   ├── transcriber.py   # распознавание речи (Faster-Whisper)
│   └── main.py          # HTTP API, проверка ключа, лимиты
├── scripts/
│   ├── init_env.py      # создаёт .env с API-ключом
│   └── check_api.py     # проверка работающего API
├── tests/test_api.py    # автотесты (без загрузки модели)
├── start_server.bat     # запуск сервера одной кнопкой
├── start_tunnel.bat     # публичный HTTPS-адрес через Cloudflare
├── check_api.bat        # быстрая проверка API
├── requirements.txt
└── .env.example
```

## Быстрый старт (Windows)

Нужен Python 3.10 или новее.

1. **Запустите сервер:** дважды щёлкните `start_server.bat`.
   При первом запуске скрипт создаст `venv`, установит библиотеки, создаст файл `.env`
   и покажет **API-ключ**. Сохраните ключ. Его же можно посмотреть в файле `.env`.
   Дождитесь строки `Application startup complete.`
2. **Откройте доступ из интернета:** положите `cloudflared.exe` в папку проекта или в «Загрузки»,
   затем запустите `start_tunnel.bat`. В выводе появится адрес вида
   `https://xxxx.trycloudflare.com`. Это публичный адрес API.
3. **Проверьте:** откройте PowerShell в папке проекта и выполните
   ```
   .\check_api.bat C:\путь\к\test.m4a https://xxxx.trycloudflare.com
   ```
   Ожидается `ALL CHECKS PASSED`.

Оба окна (сервер и туннель) должны оставаться открытыми, ноутбук — включённым.
Адрес `trycloudflare.com` меняется при каждом перезапуске туннеля.

## API для мобильного приложения

### `POST /transcribe`

| Что | Значение |
|---|---|
| Заголовок | `X-API-Key: <ключ>` |
| Тело | `multipart/form-data`, поле `file` |
| Форматы | m4a, wav, mp3, webm, ogg, aac |
| Лимиты | до 20 МБ и до 60 секунд аудио |

Успешный ответ `200`:
```json
{
  "text": "Переведи пять тысяч рублей на другой счёт.",
  "language": "ru",
  "language_probability": 1.0,
  "duration_seconds": 3.65
}
```

Ошибки (поле `detail` с описанием):

| Код | Причина |
|---|---|
| 400 | Неподдерживаемый формат или пустой файл |
| 401 | Нет ключа или ключ неверный |
| 413 | Файл больше 20 МБ или аудио длиннее 60 секунд |
| 422 | В записи не найдена речь |
| 500 | Ошибка распознавания |

### `GET /health`

Без ключа. Возвращает `{"status": "healthy", "model_loaded": true}`.

### Пример для React Native (Expo)

```ts
const API_URL = "https://xxxx.trycloudflare.com";
const API_KEY = "ключ_из_.env";

export async function transcribe(uri: string): Promise<string> {
  const form = new FormData();
  form.append("file", { uri, name: "recording.m4a", type: "audio/mp4" } as any);

  const res = await fetch(`${API_URL}/transcribe`, {
    method: "POST",
    headers: { "X-API-Key": API_KEY }, // Content-Type не указывать вручную
    body: form,
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail ?? `HTTP ${res.status}`);
  }
  const data = await res.json();
  return data.text;
}
```

### Пример через curl (PowerShell)

```
curl.exe -X POST "https://xxxx.trycloudflare.com/transcribe" -H "X-API-Key: ВАШ_КЛЮЧ" -F "file=@test.m4a"
```

## Использование как Python-модуля

```python
from app.transcriber import speech_to_text

result = speech_to_text.transcribe("audio.m4a")
print(result["text"])
```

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

После изменения `.env` перезапустите сервер.

## Тесты

```
venv\Scripts\python.exe -m pip install -r requirements-dev.txt
venv\Scripts\python.exe -m pytest
```

## Безопасность

- Никогда не публикуйте `.env` и ключ в git или в общих чатах (`.env` уже в `.gitignore`).
- Quick Tunnel делает API публичным: без ключа запросы отклоняются, но ссылку всё равно не распространяйте.
- Используйте только тестовые фразы, без реальных банковских данных.
- Аудио хранится во временном файле только на время распознавания и сразу удаляется.

## Частые проблемы

| Проблема | Решение |
|---|---|
| `python` не найден | Установите Python 3.10+ и отметьте «Add Python to PATH» |
| Сервер не стартует: `STT_API_KEY is not set` | Запустите `start_server.bat` — он создаст `.env` |
| Swagger (`/docs`) открывается белой страницей | Браузер не может загрузить скрипты Swagger из интернета. API при этом работает — проверяйте через `check_api.bat` или curl |
| Первый запуск очень долгий | Скачивается модель Whisper (~500 МБ для `small`), это один раз |
| Распознавание медленное | Поставьте `STT_MODEL_SIZE=base` в `.env` |
