/**
 * Контракт фронт ↔ бэкенд (FastAPI). Пока USE_MOCK = true, этот файл не используется:
 * чат работает через src/agent/mockAgent.ts. Когда бэкенд будет готов:
 *   1. CONFIG.USE_MOCK = false
 *   2. в store/AppStore.tsx заменить runAgent(...) на api.chat(...)
 *   3. confirm/decline вызывать через api.confirm / api.decline
 *
 * Форматы совпадают с типами в src/types.ts (AssistantContent, PaymentDraft, LogEvent).
 */
import { CONFIG } from '../config';
import { AssistantContent, LogDraft, PaymentDraft } from '../types';

export interface ChatRequest {
  sessionId: string;
  clientId: number;
  text: string;
}

export interface ChatResponse {
  scenarioId: string;
  messages: AssistantContent[];
  /** Если создан черновик — бэкенд отдаёт его целиком, подтверждение привязано к hash */
  draft?: PaymentDraft;
  logs: LogDraft[];
}

async function post<T>(path: string, body: unknown, idempotencyKey?: string): Promise<T> {
  const res = await fetch(`${CONFIG.API_URL}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(idempotencyKey ? { 'X-Idempotency-Key': idempotencyKey } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

export const api = {
  /** POST /chat — запрос пользователя → структурированный ответ агента */
  chat: (req: ChatRequest) => post<ChatResponse>('/chat', req),

  /** POST /payments/{draftId}/confirm — единственный путь к подписанию. Тело: хэш реквизитов */
  confirm: (draftId: number, requisitesHash: string, userAnswer: string) =>
    post<{ status: 'SENT'; documentStatus: string }>(
      `/payments/${draftId}/confirm`,
      { requisitesHash, userAnswer },
      `confirm-${draftId}`,
    ),

  /** POST /payments/{draftId}/decline — отказ или таймаут */
  decline: (draftId: number, reason: 'USER' | 'TIMEOUT' | 'TOPIC_CHANGE', userAnswer?: string) =>
    post<{ status: 'CANCELLED' }>(`/payments/${draftId}/decline`, { reason, userAnswer }),
};
