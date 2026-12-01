"""Распознавание речи на Faster-Whisper. Модуль не зависит от FastAPI."""
import logging
import math
import threading

from app import config

logger = logging.getLogger(__name__)


class AudioTooLongError(Exception):
    """Аудио длиннее допустимого лимита."""

    def __init__(self, duration: float, limit: int):
        self.duration = duration
        self.limit = limit
        super().__init__(f"Audio is {duration:.1f}s, limit is {limit}s")


class SpeechToText:
    """Обёртка над WhisperModel. Модель загружается один раз и переиспользуется."""

    def __init__(self) -> None:
        self._model = None
        self._lock = threading.Lock()

    @property
    def is_loaded(self) -> bool:
        return self._model is not None

    def load(self):
        with self._lock:
            if self._model is None:
                from faster_whisper import WhisperModel

                logger.info(
                    "Loading Faster-Whisper model '%s' (%s, %s)...",
                    config.MODEL_SIZE, config.DEVICE, config.COMPUTE_TYPE,
                )
                self._model = WhisperModel(
                    config.MODEL_SIZE,
                    device=config.DEVICE,
                    compute_type=config.COMPUTE_TYPE,
                )
                logger.info("Faster-Whisper model loaded")
        return self._model

    def transcribe(self, audio_path: str, max_seconds: int | None = None) -> dict:
        model = self.load()

        segments, info = model.transcribe(
            audio_path,
            language=config.LANGUAGE,
            beam_size=5,
            vad_filter=True,
            initial_prompt=config.INITIAL_PROMPT,
        )

        # Длительность известна до распознавания: длинное аудио отклоняем сразу.
        if max_seconds and info.duration > max_seconds:
            raise AudioTooLongError(info.duration, max_seconds)

        segments = list(segments)
        text = " ".join(segment.text.strip() for segment in segments).strip()
        # Уверенность 0..1: exp(среднего avg_logprob по сегментам). Бэкенд по ней решает,
        # можно ли доверять распознанному «да» при подтверждении платежа.
        confidence = (
            round(math.exp(sum(s.avg_logprob for s in segments) / len(segments)), 3) if segments else 0.0
        )

        return {
            "text": text,
            "language": info.language,
            "language_probability": round(info.language_probability, 3),
            "duration_seconds": round(info.duration, 2),
            "confidence": confidence,
            "durationMs": int(info.duration * 1000),
        }


# Единый экземпляр для всего приложения
speech_to_text = SpeechToText()
