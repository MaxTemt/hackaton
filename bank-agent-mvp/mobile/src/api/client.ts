import { Platform } from 'react-native';
import { API_URL } from '../config';
import type { AgentReply, ClientSummary, Notice, SessionCreated } from './types';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, init);
  } catch {
    throw new Error(`Нет связи с сервером ${API_URL}. Проверьте EXPO_PUBLIC_API_URL и что бэкенд запущен.`);
  }
  if (!res.ok) {
    let msg = `Ошибка ${res.status}`;
    try { const j = await res.json(); msg = j.detail ?? msg; } catch { /* ignore */ }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

export const api = {
  clients: () => request<ClientSummary[]>('/agent/clients'),
  createSession: (clientId: number) => request<SessionCreated>('/agent/sessions', json({ clientId })),
  send: (sessionId: string, text: string, channel: 'text' | 'voice' = 'text') =>
    request<AgentReply>(`/agent/sessions/${sessionId}/messages`, json({ text, channel })),
  confirm: (sessionId: string, draftId: number, requisitesHash: string, answer: 'да' | 'нет') =>
    request<AgentReply>(`/agent/sessions/${sessionId}/confirmation`, json({ draftId, requisitesHash, answer })),
  events: (sessionId: string, after: number) =>
    request<{ events: Notice[]; next: number }>(`/agent/sessions/${sessionId}/events?after=${after}`),

  /** Голос: отправляет запись на бэкенд, где STT (в контуре) превращает её в текст. */
  async voice(sessionId: string, uri: string): Promise<AgentReply> {
    const form = new FormData();
    if (Platform.OS === 'web') {
      const blob = await (await fetch(uri)).blob();
      form.append('file', blob, 'voice.webm');
    } else {
      const ext = uri.split('.').pop() ?? 'm4a';
      // React Native FormData принимает объект { uri, name, type }
      form.append('file', { uri, name: `voice.${ext}`, type: `audio/${ext === 'caf' ? 'x-caf' : ext}` } as unknown as Blob);
    }
    form.append('language', 'ru');
    return request<AgentReply>(`/agent/sessions/${sessionId}/voice`, { method: 'POST', body: form });
  },
};
