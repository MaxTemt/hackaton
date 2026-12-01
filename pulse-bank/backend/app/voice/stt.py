"""Интерфейс распознавания речи (STT) для параллельной разработки голосового модуля.

Голосовая команда реализует ОДИН из вариантов:
  1. STT_PROVIDER=http  — сервис stt-service в контуре: POST {STT_HTTP_URL} (multipart: file, language=ru,
                           заголовок X-API-Key) → {"text": str, "confidence": float, "durationMs": int}
  2. STT_PROVIDER=faster_whisper — локальная модель прямо в процессе бэкенда (pip install faster-whisper)
  3. свой класс, реализующий STTProvider.transcribe, зарегистрированный в get_provider()

Аудио не отправляется во внешние публичные сервисы.
"""
from __future__ import annotations

import io
from dataclasses import dataclass
from typing import Protocol

import httpx

from ..config import settings


@dataclass
class STTResult:
    text: str
    confidence: float | None = None
    provider: str = "none"
    duration_ms: int | None = None


class STTError(Exception):
    pass


class STTProvider(Protocol):
    name: str

    async def transcribe(self, audio: bytes, mime: str, language: str = "ru", filename: str | None = None) -> STTResult: ...


class NoSTT:
    name = "none"

    async def transcribe(self, audio: bytes, mime: str, language: str = "ru", filename: str | None = None) -> STTResult:
        raise STTError("Распознавание речи не подключено (STT_PROVIDER=none). Отправьте запрос текстом.")


_EXT_BY_MIME = {
    "audio/m4a": ".m4a", "audio/x-m4a": ".m4a", "audio/mp4": ".m4a", "audio/aac": ".aac",
    "audio/mpeg": ".mp3", "audio/mp3": ".mp3", "audio/wav": ".wav", "audio/x-wav": ".wav", "audio/wave": ".wav",
    "audio/webm": ".webm", "video/webm": ".webm", "audio/ogg": ".ogg", "audio/flac": ".flac", "video/mp4": ".mp4",
}


def _http_client(timeout: float) -> httpx.AsyncClient:
    """Отдельная функция, чтобы тесты могли подменить транспорт."""
    return httpx.AsyncClient(timeout=timeout)


def audio_filename(filename: str | None, mime: str | None) -> str:
    """Имя файла с расширением: STT-сервис определяет формат по расширению."""
    if filename and "." in filename:
        return "audio" + filename[filename.rfind("."):].lower()
    return "audio" + _EXT_BY_MIME.get((mime or "").split(";")[0].strip().lower(), ".m4a")


class HttpSTT:
    """STT-сервис команды (папка stt-service): POST /transcribe, заголовок X-API-Key, поле file.

    Понимает оба формата ответа: {"text", "confidence", "durationMs"} и {"text", "duration_seconds"}.
    422 «речь не обнаружена» — это пустой результат, а не сбой сервиса.
    """

    name = "http"

    async def transcribe(self, audio: bytes, mime: str, language: str = "ru", filename: str | None = None) -> STTResult:
        headers = {"X-API-Key": settings.stt_http_api_key} if settings.stt_http_api_key else {}
        files = {"file": (audio_filename(filename, mime), audio, mime or "application/octet-stream")}
        try:
            async with _http_client(settings.stt_timeout_sec) as c:
                r = await c.post(settings.stt_http_url, files=files, data={"language": language}, headers=headers)
        except Exception as e:  # noqa: BLE001
            raise STTError("Сервис распознавания речи недоступен. Проверьте, что stt-service запущен, "
                           "или напишите текстом.") from e
        if r.status_code == 422:
            return STTResult(text="", confidence=None, provider=self.name)
        if r.status_code in (401, 403, 503):
            raise STTError("Бэкенд не авторизован в сервисе распознавания речи: проверьте STT_HTTP_API_KEY в backend/.env.")
        if r.status_code == 400:
            raise STTError("Этот формат аудио не поддерживается. Запишите ещё раз или напишите текстом.")
        if r.status_code == 413:
            raise STTError("Запись слишком длинная. Скажите запрос короче.")
        if r.status_code >= 400:
            raise STTError("Сервис распознавания речи вернул ошибку. Повторите или напишите текстом.")
        try:
            j = r.json()
        except ValueError as e:
            raise STTError("Сервис распознавания речи вернул некорректный ответ.") from e
        duration_ms = j.get("durationMs")
        if duration_ms is None and j.get("duration_seconds") is not None:
            duration_ms = int(float(j["duration_seconds"]) * 1000)
        return STTResult(text=(j.get("text") or "").strip(), confidence=j.get("confidence"), provider=self.name,
                         duration_ms=duration_ms)


class WhisperSTT:
    name = "faster_whisper"
    _model = None

    async def transcribe(self, audio: bytes, mime: str, language: str = "ru", filename: str | None = None) -> STTResult:
        import asyncio
        try:
            from faster_whisper import WhisperModel  # type: ignore
        except ImportError as e:
            raise STTError("faster-whisper не установлен (pip install faster-whisper).") from e
        if WhisperSTT._model is None:
            WhisperSTT._model = WhisperModel(settings.whisper_model, device="cpu", compute_type="int8")

        def run() -> STTResult:
            segs, info = WhisperSTT._model.transcribe(io.BytesIO(audio), language=language, vad_filter=True)
            segs = list(segs)
            text = " ".join(s.text.strip() for s in segs).strip()
            import math
            conf = math.exp(sum(s.avg_logprob for s in segs) / len(segs)) if segs else 0.0
            return STTResult(text=text, confidence=round(conf, 3), provider=self.name, duration_ms=int(info.duration * 1000))

        return await asyncio.to_thread(run)


def get_provider() -> STTProvider:
    return {"http": HttpSTT, "faster_whisper": WhisperSTT}.get(settings.stt_provider, NoSTT)()
