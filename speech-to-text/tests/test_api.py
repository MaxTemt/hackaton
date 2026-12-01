"""Тесты API без загрузки настоящей модели: python -m pytest"""
import pytest
from fastapi.testclient import TestClient

from app import config
from app import main
from app.transcriber import AudioTooLongError

KEY = "test-key-123"


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(config, "API_KEY", KEY)
    # Не используем `with TestClient(...)`, чтобы не загружать модель Whisper.
    return TestClient(main.app)


@pytest.fixture
def fake_transcribe(monkeypatch):
    def _set(result=None, error=None):
        def fake(path, max_seconds=None):
            if error:
                raise error
            return result or {
                "text": "Покажи баланс расчётного счёта",
                "language": "ru",
                "language_probability": 0.99,
                "duration_seconds": 2.5,
            }
        monkeypatch.setattr(main.speech_to_text, "transcribe", fake)
    return _set


def post(client, name="a.m4a", data=b"audio", key=KEY):
    headers = {"X-API-Key": key} if key else {}
    return client.post("/transcribe", headers=headers, files={"file": (name, data)})


def test_health_is_public(client):
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json()["status"] == "healthy"


def test_missing_key(client, fake_transcribe):
    fake_transcribe()
    assert post(client, key=None).status_code == 401


def test_wrong_key(client, fake_transcribe):
    fake_transcribe()
    assert post(client, key="wrong").status_code == 401


def test_success(client, fake_transcribe):
    fake_transcribe()
    r = post(client)
    assert r.status_code == 200
    assert r.json()["text"] == "Покажи баланс расчётного счёта"
    assert r.json()["language"] == "ru"


def test_unsupported_format(client, fake_transcribe):
    fake_transcribe()
    assert post(client, name="a.txt").status_code == 400


def test_empty_file(client, fake_transcribe):
    fake_transcribe()
    assert post(client, data=b"").status_code == 400


def test_file_too_large(client, fake_transcribe, monkeypatch):
    fake_transcribe()
    monkeypatch.setattr(config, "MAX_FILE_SIZE_BYTES", 10)
    assert post(client, data=b"x" * 11).status_code == 413


def test_audio_too_long(client, fake_transcribe):
    fake_transcribe(error=AudioTooLongError(120.0, 60))
    r = post(client)
    assert r.status_code == 413
    assert "60" in r.json()["detail"]


def test_no_speech(client, fake_transcribe):
    fake_transcribe(result={"text": "  ", "language": "ru",
                            "language_probability": 0.5, "duration_seconds": 1.0})
    assert post(client).status_code == 422


def test_transcription_error(client, fake_transcribe):
    fake_transcribe(error=RuntimeError("boom"))
    r = post(client)
    assert r.status_code == 500
    assert r.json()["detail"] == "Transcription failed"
