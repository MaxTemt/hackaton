"""Создаёт файл .env с новым API-ключом, если его ещё нет."""
import secrets
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
env_path = ROOT / ".env"
example_path = ROOT / ".env.example"

if env_path.exists():
    lines = env_path.read_text(encoding="utf-8").splitlines()
    has_key = any(l.startswith("STT_API_KEY=") and l.split("=", 1)[1].strip() for l in lines)
    if has_key:
        print("[ok] .env found, API key is set")
        raise SystemExit(0)
    lines = [l for l in lines if not l.startswith("STT_API_KEY=")]
else:
    lines = example_path.read_text(encoding="utf-8").splitlines()
    lines = [l for l in lines if not l.startswith("STT_API_KEY=")]

key = secrets.token_urlsafe(32)
lines.insert(0, f"STT_API_KEY={key}")
env_path.write_text("\n".join(lines) + "\n", encoding="utf-8")

print("[ok] Created .env with a new API key (stored in stt-service/.env, not shown here).")
print("The backend copies it automatically (backend/scripts/init_env.py). Do not share it.")
