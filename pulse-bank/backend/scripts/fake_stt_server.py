"""Заглушка STT-сервиса для интеграционных тестов голосового канала.

Запуск:  uvicorn scripts.fake_stt_server:app --port 9000
Бэкенд:  STT_PROVIDER=http STT_HTTP_URL=http://127.0.0.1:9000/stt uvicorn app.main:app

Возвращает текст из поля формы `debug_text` (или из переменной FAKE_STT_TEXT) — удобно,
пока команда голоса не подключила настоящую модель. Контракт ответа совпадает с боевым.
"""
import os

from fastapi import FastAPI, File, Form, UploadFile

app = FastAPI(title="fake-stt")


@app.post("/stt")
@app.post("/transcribe")
async def stt(file: UploadFile = File(...), language: str = Form("ru")):
    audio = await file.read()
    text = os.getenv("FAKE_STT_TEXT", "Какой у меня баланс?")
    conf = float(os.getenv("FAKE_STT_CONFIDENCE", "0.93"))
    return {"text": text, "confidence": conf, "durationMs": max(500, len(audio) // 32)}
