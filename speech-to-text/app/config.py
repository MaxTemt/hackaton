"""Настройки сервиса. Значения берутся из файла .env или переменных окружения."""
import os
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def _int(name: str, default: int) -> int:
    value = os.getenv(name, "").strip()
    return int(value) if value else default


# Модель Faster-Whisper: tiny, base, small, medium, large-v3
MODEL_SIZE = os.getenv("STT_MODEL_SIZE", "small").strip()
DEVICE = os.getenv("STT_DEVICE", "cpu").strip()
COMPUTE_TYPE = os.getenv("STT_COMPUTE_TYPE", "int8").strip()
LANGUAGE = os.getenv("STT_LANGUAGE", "ru").strip()

# Ключ доступа к API (обязателен). Клиенты передают его в заголовке X-API-Key.
API_KEY = os.getenv("STT_API_KEY", "").strip()

# Ограничения
MAX_FILE_SIZE_MB = _int("STT_MAX_FILE_SIZE_MB", 20)
MAX_FILE_SIZE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024
MAX_AUDIO_SECONDS = _int("STT_MAX_AUDIO_SECONDS", 60)
MAX_CONCURRENT_TRANSCRIPTIONS = _int("STT_MAX_CONCURRENT", 1)

ALLOWED_EXTENSIONS = {".m4a", ".wav", ".mp3", ".webm", ".ogg", ".aac"}

# Разрешённые источники для браузерных клиентов (через запятую).
# Мобильному приложению на React Native CORS не нужен — оставьте пустым.
CORS_ORIGINS = [o.strip() for o in os.getenv("STT_CORS_ORIGINS", "").split(",") if o.strip()]

# Подсказка модели: банковский контекст улучшает распознавание терминов.
INITIAL_PROMPT = (
    "Речь о банковских услугах для индивидуальных предпринимателей. "
    "Пользователь задаёт голосовые команды интернет-банку. "
    "Типичные команды: покажи остаток денежных средств, "
    "покажи баланс расчётного счёта, покажи последние операции, "
    "переведи деньги, отправь пять тысяч рублей, "
    "покажи историю платежей за неделю. "
    "Банковские термины: расчётный счёт, баланс, "
    "денежный перевод, платёж, выписка, реквизиты, комиссия, "
    "остаток денежных средств, история операций."
)
