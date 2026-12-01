"""HTTP API сервиса распознавания речи."""
import asyncio
import logging
import os
import secrets
import tempfile
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, File, HTTPException, Security, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import APIKeyHeader
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

from app import config
from app.transcriber import AudioTooLongError, speech_to_text

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logger = logging.getLogger("stt")
# Скрываем шумные логи загрузки модели
for _name in ("httpx", "httpx2", "huggingface_hub"):
    logging.getLogger(_name).setLevel(logging.WARNING)

VERSION = "1.1.0"
CHUNK_SIZE = 1024 * 1024


@asynccontextmanager
async def lifespan(app: FastAPI):
    if not config.API_KEY:
        raise RuntimeError(
            "STT_API_KEY is not set. Run start_server.bat (it creates .env with a key) "
            "or add STT_API_KEY=... to the .env file."
        )
    # Загружаем модель при старте, чтобы первый запрос не ждал загрузки.
    await run_in_threadpool(speech_to_text.load)
    yield


app = FastAPI(
    title="Speech-to-Text API",
    description="Распознавание русской речи для банковского AI-ассистента (Faster-Whisper).",
    version=VERSION,
    lifespan=lifespan,
)

if config.CORS_ORIGINS:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=config.CORS_ORIGINS,
        allow_methods=["GET", "POST"],
        allow_headers=["X-API-Key", "Content-Type"],
    )

api_key_header = APIKeyHeader(name="X-API-Key", auto_error=False)

# Ограничиваем число одновременных распознаваний, чтобы не перегружать ноутбук.
_transcription_slots = asyncio.Semaphore(max(1, config.MAX_CONCURRENT_TRANSCRIPTIONS))


class TranscriptionResponse(BaseModel):
    text: str
    language: str
    language_probability: float
    duration_seconds: float
    confidence: float | None = None
    durationMs: int | None = None


def verify_api_key(api_key: str | None = Security(api_key_header)) -> None:
    if not config.API_KEY:
        raise HTTPException(status_code=503, detail="Server API key is not configured")
    if not api_key or not secrets.compare_digest(api_key.encode(), config.API_KEY.encode()):
        raise HTTPException(status_code=401, detail="Invalid or missing API key")


@app.get("/")
def home():
    return {"status": "Speech-to-Text is running", "version": VERSION}


@app.get("/health")
def health():
    return {"status": "healthy", "model_loaded": speech_to_text.is_loaded}


@app.post(
    "/transcribe",
    response_model=TranscriptionResponse,
    responses={
        400: {"description": "Неподдерживаемый формат или пустой файл"},
        401: {"description": "Нет или неверный X-API-Key"},
        413: {"description": "Файл слишком большой или аудио слишком длинное"},
        422: {"description": "Речь не обнаружена"},
        500: {"description": "Ошибка распознавания"},
    },
)
async def transcribe(file: UploadFile = File(...), _: None = Security(verify_api_key)):
    suffix = os.path.splitext(file.filename or "")[1].lower()
    if suffix not in config.ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported audio format. Allowed: {', '.join(sorted(config.ALLOWED_EXTENSIONS))}",
        )

    temp_path = None
    file_size = 0

    try:
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as temp:
            temp_path = temp.name
            while chunk := await file.read(CHUNK_SIZE):
                file_size += len(chunk)
                if file_size > config.MAX_FILE_SIZE_BYTES:
                    raise HTTPException(
                        status_code=413,
                        detail=f"Audio file exceeds {config.MAX_FILE_SIZE_MB} MB",
                    )
                temp.write(chunk)

        if file_size == 0:
            raise HTTPException(status_code=400, detail="Audio file is empty")

        started = time.perf_counter()
        async with _transcription_slots:
            # Распознавание выполняется в отдельном потоке и не блокирует сервер.
            result = await run_in_threadpool(
                speech_to_text.transcribe, temp_path, config.MAX_AUDIO_SECONDS
            )
        logger.info(
            "Transcribed %s bytes, %.1fs audio in %.1fs",
            file_size, result["duration_seconds"], time.perf_counter() - started,
        )

        if not result.get("text", "").strip():
            raise HTTPException(status_code=422, detail="No speech detected")

        return result

    except HTTPException:
        raise
    except AudioTooLongError as exc:
        raise HTTPException(
            status_code=413,
            detail=f"Audio is longer than {exc.limit} seconds",
        )
    except Exception:
        logger.exception("Transcription failed")
        raise HTTPException(status_code=500, detail="Transcription failed")
    finally:
        if temp_path and os.path.exists(temp_path):
            os.remove(temp_path)
        await file.close()
