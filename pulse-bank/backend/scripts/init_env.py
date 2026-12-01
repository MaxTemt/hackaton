"""Готовит backend/.env и mobile/.env перед запуском (вызывается из start_backend.bat).

- backend/.env создаётся из .env.example, если его нет;
- STT_HTTP_API_KEY копируется из stt-service/.env (ключ сервиса распознавания);
- AGENT_API_KEY генерируется, если пуст;
- mobile/.env создаётся с адресом этого компьютера в локальной сети и ключом агента.
Секреты на экран не выводятся.
"""
from __future__ import annotations

import secrets
import socket
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
ROOT = BACKEND.parent
ENV = BACKEND / ".env"
EXAMPLE = BACKEND / ".env.example"
STT_ENV = ROOT / "stt-service" / ".env"
MOBILE_ENV = ROOT / "mobile" / ".env"


def read_env(path: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.split("=", 1)
                out[k.strip()] = v.strip()
    return out


def set_value(lines: list[str], key: str, value: str) -> list[str]:
    for i, line in enumerate(lines):
        if line.startswith(key + "="):
            lines[i] = f"{key}={value}"
            return lines
    return lines + [f"{key}={value}"]


def lan_ip() -> str:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))  # пакеты не отправляются, только выбор сетевого интерфейса
            return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"


def main() -> None:
    created = not ENV.exists()
    lines = (ENV if ENV.exists() else EXAMPLE).read_text(encoding="utf-8").splitlines()
    cur = read_env(ENV) if ENV.exists() else read_env(EXAMPLE)

    stt_key = read_env(STT_ENV).get("STT_API_KEY", "")
    if stt_key and cur.get("STT_HTTP_API_KEY") != stt_key:
        lines = set_value(lines, "STT_HTTP_API_KEY", stt_key)
        print("[ok] STT key copied from stt-service/.env")
    elif not stt_key:
        print("[!] stt-service/.env not found: start stt-service first (start_stt.bat), voice input will not work yet")

    agent_key = cur.get("AGENT_API_KEY", "")
    if not agent_key:
        agent_key = secrets.token_urlsafe(24)
        lines = set_value(lines, "AGENT_API_KEY", agent_key)
        print("[ok] Generated AGENT_API_KEY")

    ENV.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("[ok] backend/.env " + ("created" if created else "updated"))

    if not MOBILE_ENV.exists() and MOBILE_ENV.parent.exists():
        ip = lan_ip()
        MOBILE_ENV.write_text(
            f"EXPO_PUBLIC_API_URL=http://{ip}:8000\nEXPO_PUBLIC_API_KEY={agent_key}\nEXPO_PUBLIC_CLIENT_ID=2000000020\n",
            encoding="utf-8",
        )
        print(f"[ok] mobile/.env created: EXPO_PUBLIC_API_URL=http://{ip}:8000")
    elif MOBILE_ENV.exists():
        m = read_env(MOBILE_ENV)
        if m.get("EXPO_PUBLIC_API_KEY") != agent_key:
            ml = MOBILE_ENV.read_text(encoding="utf-8").splitlines()
            MOBILE_ENV.write_text("\n".join(set_value(ml, "EXPO_PUBLIC_API_KEY", agent_key)) + "\n", encoding="utf-8")
            print("[ok] mobile/.env: EXPO_PUBLIC_API_KEY updated")


if __name__ == "__main__":
    main()
