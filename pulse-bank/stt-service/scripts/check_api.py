"""Проверка API: python scripts/check_api.py <audio_file> [base_url]

Без base_url проверяется локальный сервер http://127.0.0.1:9000.
Ключ берётся из .env.
"""
import sys
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from app import config  # noqa: E402

if len(sys.argv) < 2:
    print(__doc__)
    raise SystemExit(1)

audio = Path(sys.argv[1])
base_url = (sys.argv[2] if len(sys.argv) > 2 else "http://127.0.0.1:9000").rstrip("/")

if not audio.exists():
    print(f"File not found: {audio}")
    raise SystemExit(1)

ok = True
with httpx.Client(timeout=120) as client:
    r = client.get(f"{base_url}/health")
    print(f"GET /health -> {r.status_code} {r.text}")
    ok &= r.status_code == 200

    with audio.open("rb") as f:
        r = client.post(f"{base_url}/transcribe", files={"file": (audio.name, f)})
    print(f"POST /transcribe without key -> {r.status_code} (expected 401)")
    ok &= r.status_code == 401

    with audio.open("rb") as f:
        r = client.post(
            f"{base_url}/transcribe",
            headers={"X-API-Key": config.API_KEY},
            files={"file": (audio.name, f)},
        )
    print(f"POST /transcribe with key -> {r.status_code}")
    print(r.text)
    ok &= r.status_code == 200

print()
print("ALL CHECKS PASSED" if ok else "SOME CHECKS FAILED")
raise SystemExit(0 if ok else 1)
