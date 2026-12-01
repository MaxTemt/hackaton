export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:8000').replace(/\/$/, '');
/** Как часто опрашивать события сессии, пока ждём подтверждения (таймаут фиксирует сервер). */
export const EVENTS_POLL_MS = 2500;
