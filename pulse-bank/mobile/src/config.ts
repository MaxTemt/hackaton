/**
 * Глобальные настройки фронта. Значения берутся из mobile/.env (его создаёт backend/start_backend.bat):
 *   EXPO_PUBLIC_API_URL=http://192.168.x.x:8000   — адрес бэкенда (IP компьютера в Wi-Fi или адрес туннеля)
 *   EXPO_PUBLIC_API_KEY=...                        — AGENT_API_KEY из backend/.env
 *   EXPO_PUBLIC_CLIENT_ID=2000000020
 *   EXPO_PUBLIC_USE_MOCK=1                         — работать без бэкенда, на локальных mock-данных
 * Если EXPO_PUBLIC_API_URL не задан, приложение тоже работает на mock-данных.
 * После изменения .env перезапустите: npx expo start -c
 */
const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? '').trim().replace(/\/+$/, '');

export const CONFIG = {
  USE_MOCK: process.env.EXPO_PUBLIC_USE_MOCK === '1' || !API_URL,
  API_URL,
  API_KEY: (process.env.EXPO_PUBLIC_API_KEY ?? '').trim(),
  CLIENT_ID: Number(process.env.EXPO_PUBLIC_CLIENT_ID || 2000000020),
  // Таймаут одного запроса к бэкенду (распознавание речи на CPU может занять несколько секунд)
  REQUEST_TIMEOUT_MS: 45000,
  // Mock-режим: сколько секунд ждём подтверждения платежа. В режиме бэкенда таймаут задаёт сервер
  CONFIRM_TIMEOUT_SEC: 90,
  // «Текущая дата» из ТЗ (A4): прогноз «до конца месяца» воспроизводим (бэкенд использует ту же дату)
  MOCK_NOW: new Date(2026, 11, 1, 10, 15, 0),
  // Что «услышит» mock вместо реального Faster-Whisper
  MOCK_STT_TEXT: 'Найди мой последний платёж ООО Альфа',
};
