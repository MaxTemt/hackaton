"""Конфигурация приложения. Все параметры задаются переменными окружения."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
TZ = timezone(timedelta(hours=3))  # Europe/Minsk, UTC+3 без перехода на летнее время


def _bool(name: str, default: bool) -> bool:
    v = os.getenv(name)
    if v is None:
        return default
    return v.strip().lower() in {"1", "true", "yes", "on"}


@dataclass
class Settings:
    # --- mock-часы (допущение A4): «сегодня» для поиска и прогноза ---
    mock_today: date = field(default_factory=lambda: date.fromisoformat(os.getenv("MOCK_TODAY", "2026-12-01")))
    # --- mock API ---
    mock_inprocess: bool = field(default_factory=lambda: _bool("MOCK_INPROCESS", True))
    bank_api_base: str = field(default_factory=lambda: os.getenv("BANK_API_BASE", "http://127.0.0.1:8000/api/v1"))
    mock_extra_docs: bool = field(default_factory=lambda: _bool("MOCK_EXTRA_DOCS", True))
    mock_jwt_secret: str = field(default_factory=lambda: os.getenv("MOCK_JWT_SECRET", "test-only-not-a-real-secret"))
    mock_token_ttl: int = field(default_factory=lambda: int(os.getenv("MOCK_TOKEN_TTL", "3600")))
    mock_strict_iban_checksum: bool = field(default_factory=lambda: _bool("MOCK_STRICT_IBAN", False))
    second_signature_threshold: float = field(default_factory=lambda: float(os.getenv("SECOND_SIGNATURE_THRESHOLD", "50000")))
    # --- агент ---
    api_timeout_sec: float = field(default_factory=lambda: float(os.getenv("API_TIMEOUT_SEC", "3")))
    confirmation_timeout_sec: int = field(default_factory=lambda: int(os.getenv("CONFIRMATION_TIMEOUT_SEC", "120")))
    default_search_days: int = field(default_factory=lambda: int(os.getenv("DEFAULT_SEARCH_DAYS", "90")))
    user_id: int = field(default_factory=lambda: int(os.getenv("AGENT_USER_ID", "30700047")))  # customerCreatorId / signerId
    sign_type: str = field(default_factory=lambda: os.getenv("SIGN_TYPE", "OTP_SMS"))
    audit_log_path: Path = field(default_factory=lambda: Path(os.getenv("AUDIT_LOG_PATH", str(BASE_DIR.parent / "logs" / "audit.jsonl"))))
    # --- локальная LLM (опционально, только защищённый контур) ---
    llm_provider: str = field(default_factory=lambda: os.getenv("LLM_PROVIDER", "none"))  # none | ollama
    ollama_url: str = field(default_factory=lambda: os.getenv("OLLAMA_URL", "http://127.0.0.1:11434"))
    ollama_model: str = field(default_factory=lambda: os.getenv("OLLAMA_MODEL", "qwen2.5:7b-instruct"))
    # --- голос ---
    stt_provider: str = field(default_factory=lambda: os.getenv("STT_PROVIDER", "none"))  # none | http | faster_whisper
    stt_http_url: str = field(default_factory=lambda: os.getenv("STT_HTTP_URL", "http://127.0.0.1:9000/transcribe"))
    # Ключ STT-сервиса (заголовок X-API-Key). Берётся из stt-service/.env скриптом scripts/init_env.py
    stt_http_api_key: str = field(default_factory=lambda: os.getenv("STT_HTTP_API_KEY", ""))
    stt_timeout_sec: float = field(default_factory=lambda: float(os.getenv("STT_TIMEOUT_SEC", "60")))
    stt_min_confidence: float = field(default_factory=lambda: float(os.getenv("STT_MIN_CONFIDENCE", "0.6")))
    whisper_model: str = field(default_factory=lambda: os.getenv("WHISPER_MODEL", "small"))
    # --- доступ к API агента: если задан, /agent/* и /mock/* требуют заголовок X-API-Key ---
    agent_api_key: str = field(default_factory=lambda: os.getenv("AGENT_API_KEY", ""))
    # --- CORS для Expo ---
    cors_origins: str = field(default_factory=lambda: os.getenv("CORS_ORIGINS", "*"))

    def now(self) -> datetime:
        """Текущее время в mock-часах: дата из MOCK_TODAY, время суток реальное."""
        real = datetime.now(TZ)
        return real.replace(year=self.mock_today.year, month=self.mock_today.month, day=self.mock_today.day)


settings = Settings()
