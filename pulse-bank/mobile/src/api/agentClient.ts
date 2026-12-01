/** HTTP-клиент бэкенда агента (backend/app/agent/routes.py). */
import { CONFIG } from '../config';
import type { AgentReply, Notice, Overview, SessionCreated, SttResult } from './agentTypes';

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', ...(init.headers as Record<string, string>) };
  if (CONFIG.API_KEY) headers['X-API-Key'] = CONFIG.API_KEY;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), CONFIG.REQUEST_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${CONFIG.API_URL}${path}`, { ...init, headers, signal: ctrl.signal });
  } catch {
    throw new ApiError(0, `Нет связи с сервером ${CONFIG.API_URL}. Проверьте, что бэкенд запущен и адрес в mobile/.env верный.`);
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    let detail = '';
    try {
      const body = await res.json();
      detail = typeof body?.detail === 'string' ? body.detail : '';
    } catch {
      /* тело не JSON */
    }
    if (res.status === 401) detail = 'Сервер отклонил ключ: проверьте EXPO_PUBLIC_API_KEY в mobile/.env.';
    throw new ApiError(res.status, detail || `Ошибка сервера (${res.status})`);
  }
  return (await res.json()) as T;
}

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
});

function audioPart(uri: string) {
  const ext = (uri.split('?')[0].split('.').pop() || 'm4a').toLowerCase();
  const type = ext === 'webm' ? 'audio/webm' : ext === 'wav' ? 'audio/wav' : ext === 'caf' ? 'audio/x-caf' : 'audio/mp4';
  return { uri, name: `voice.${ext}`, type };
}

async function audioForm(uri: string): Promise<FormData> {
  const form = new FormData();
  if (uri.startsWith('blob:') || uri.startsWith('data:')) {
    // Expo Web: запись — это blob в браузере
    const blob = await (await fetch(uri)).blob();
    form.append('file', blob, 'voice.webm');
  } else {
    // iOS/Android: файл передаётся объектом {uri, name, type}
    form.append('file', audioPart(uri) as unknown as Blob);
  }
  form.append('language', 'ru');
  return form;
}

export const agentApi = {
  health: () => request<{ ok: boolean; stt: string; confirmationTimeoutSec: number }>('/agent/health'),
  createSession: (clientId: number) => request<SessionCreated>('/agent/sessions', json('POST', { clientId })),
  send: (sessionId: string, text: string, channel: 'text' | 'voice' = 'text') =>
    request<AgentReply>(`/agent/sessions/${sessionId}/messages`, json('POST', { text, channel })),
  confirm: (sessionId: string, draftId: number, requisitesHash: string, answer: 'да' | 'нет') =>
    request<AgentReply>(`/agent/sessions/${sessionId}/confirmation`, json('POST', { draftId, requisitesHash, answer })),
  events: (sessionId: string, after: number) =>
    request<{ events: Notice[]; next: number }>(`/agent/sessions/${sessionId}/events?after=${after}`),
  overview: (sessionId: string) => request<Overview>(`/agent/sessions/${sessionId}/overview`),
  /** Голос → текст. Ключ STT-сервиса хранится на бэкенде, в приложение он не попадает. */
  async stt(uri: string): Promise<SttResult> {
    return request<SttResult>('/agent/stt', { method: 'POST', body: await audioForm(uri) });
  },
  /** Голос → сразу ответ агента (распознанный текст придёт в reply.transcript). */
  async voice(sessionId: string, uri: string): Promise<AgentReply> {
    return request<AgentReply>(`/agent/sessions/${sessionId}/voice`, { method: 'POST', body: await audioForm(uri) });
  },
  /** Демо-переключатель «Ошибка API» в профиле: сбой API документов на стороне mock-банка. */
  setFaults: (on: boolean) =>
    on
      ? request('/mock/faults', json('POST', { target: 'documents', mode: '500', count: -1 }))
      : request('/mock/faults', { method: 'DELETE' }),
};
