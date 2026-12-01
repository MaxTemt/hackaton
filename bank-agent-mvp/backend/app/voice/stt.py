"""Интерфейс распознавания речи (STT) для параллельной разработки голосового модуля.

Голосовая команда реализует ОДИН из вариантов:
  1. STT_PROVIDER=http  — свой сервис в контуре: POST {STT_HTTP_URL} (multipart: file, language=ru)
                           → {"text": str, "confidence": float, "durationMs": int}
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

    async def transcribe(self, audio: bytes, mime: str, language: str = "ru") -> STTResult: ...


class NoSTT:
    name = "none"

    async def transcribe(self, audio: bytes, mime: str, language: str = "ru") -> STTResult:
        raise STTError("Распознавание речи не подключено (STT_PROVIDER=none). Отправьте запрос текстом.")


class HttpSTT:
    name = "http"

    async def transcribe(self, audio: bytes, mime: str, language: str = "ru") -> STTResult:
        try:
            async with httpx.AsyncClient(timeout=30) as c:
                r = await c.post(settings.stt_http_url, files={"file": ("audio", audio, mime)}, data={"language": language})
                r.raise_for_status()
                j = r.json()
        except Exception as e:  # noqa: BLE001
            raise STTError("Сервис распознавания речи недоступен. Повторите или напишите текстом.") from e
        return STTResult(text=(j.get("text") or "").strip(), confidence=j.get("confidence"), provider=self.name,
                         duration_ms=j.get("durationMs"))


class WhisperSTT:
    name = "faster_whisper"
    _model = None

    async def transcribe(self, audio: bytes, mime: str, language: str = "ru") -> STTResult:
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
