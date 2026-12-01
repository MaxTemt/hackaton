/**
 * Хранилище в режиме бэкенда: чат, платежи и данные экранов идут через FastAPI (папка backend).
 * Подтверждение платежа проверяет сервер (черновик + хэш реквизитов + таймаут); приложение только показывает состояние.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Haptics from 'expo-haptics';
import type { AssistantContent, LogDraft, PaymentDraft } from '../types';
import type { AgentReply, Notice } from '../api/agentTypes';
import { agentApi, ApiError } from '../api/agentClient';
import { overviewToState, replyToResult } from '../agent/backendAdapter';
import { CONFIG } from '../config';
import { formatMoney } from '../utils/format';
import { Ctx, State, Store } from './context';

const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const POLL_MS = 2500;

const initial = (): State => ({
  messages: [],
  drafts: {},
  documents: [],
  accounts: [],
  counterparties: [],
  log: [],
  typing: false,
  simulateError: false,
  hideBalance: false,
  lastScenario: undefined,
  nextDraftId: 0,
  scenarioCounter: 0,
});

const errText = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Неизвестная ошибка');

export function BackendAppProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<State>(initial);
  const ref = useRef<State>(state);
  const sid = useRef<string | null>(null);
  const eventsAfter = useRef(0);
  const handledNotices = useRef(new Set<string>());
  const loggedRequests = useRef(new Set<string>());
  const currentScenario = useRef('sc-0000');

  const update = useCallback((fn: (s: State) => State) => {
    const next = fn(ref.current);
    ref.current = next;
    setState(next);
  }, []);

  const pushLog = useCallback(
    (events: LogDraft[]) => {
      if (!events.length) return;
      update((s) => ({
        ...s,
        log: [
          ...events.map((e, i) => ({ ...e, id: uid() + i, time: Date.now() + i, scenarioId: currentScenario.current })),
          ...s.log,
        ],
      }));
    },
    [update],
  );

  const pushAssistant = useCallback(
    (contents: AssistantContent[]) =>
      update((s) => ({
        ...s,
        messages: [...s.messages, ...contents.map((c) => ({ id: uid(), time: Date.now(), role: 'assistant' as const, ...c }))],
      })),
    [update],
  );

  const patchDraft = useCallback(
    (id: number, patch: Partial<PaymentDraft>) =>
      update((s) => (s.drafts[id] ? { ...s, drafts: { ...s.drafts, [id]: { ...s.drafts[id], ...patch } } } : s)),
    [update],
  );

  const refreshOverview = useCallback(async () => {
    if (!sid.current) return;
    try {
      const o = await agentApi.overview(sid.current);
      update((s) => ({ ...s, ...overviewToState(o) }));
      if (o.gaps.length) {
        pushAssistant([{ kind: 'notice', level: 'warning', title: 'Часть данных банка недоступна', lines: o.gaps }]);
      }
    } catch (e) {
      pushAssistant([{ kind: 'notice', level: 'warning', title: 'Не удалось обновить данные счетов', lines: [errText(e)] }]);
    }
  }, [pushAssistant, update]);

  /** Таймаут подтверждения и другие асинхронные уведомления сервера */
  const handleNotices = useCallback(
    (notices: Notice[]) => {
      for (const n of notices) {
        const key = `${n.type}-${n.draftId}-${n.at}`;
        if (handledNotices.current.has(key)) continue;
        handledNotices.current.add(key);
        if (n.type !== 'confirmation_timeout') continue;
        const d = ref.current.drafts[n.draftId];
        if (d && d.stage === 'AWAITING_CONFIRMATION') patchDraft(n.draftId, { stage: 'EXPIRED' });
        pushLog([{ type: 'CONFIRMATION_TIMEOUT', title: 'Время подтверждения истекло', detail: `Черновик ${n.draftId}. Ничего не отправлено.`, status: 'warn' }]);
        pushAssistant([
          {
            kind: 'notice',
            level: 'info',
            title: 'Время подтверждения истекло',
            lines: [...(d ? [`${formatMoney(d.amount)} · ${d.counterparty}`] : []), n.text, 'Ничего не отправлено.'],
            actions: d ? [{ kind: 'send', label: 'Подготовить заново', text: `Повтори последний платёж ${d.counterparty}` }] : undefined,
          },
        ]);
      }
    },
    [patchDraft, pushAssistant, pushLog],
  );

  const applyReply = useCallback(
    (r: AgentReply) => {
      if (r.scenarioId) currentScenario.current = r.scenarioId;
      handleNotices(r.notices);
      const res = replyToResult(r, ref.current.documents, loggedRequests.current);
      pushLog(res.logs);
      update((s) => {
        const drafts = { ...s.drafts };
        if (res.draft) drafts[res.draft.id] = res.draft;
        if (res.sentDraftId && drafts[res.sentDraftId]) {
          drafts[res.sentDraftId] = { ...drafts[res.sentDraftId], stage: 'SENT', resultStatus: res.sentStatus };
        }
        // Источник истины — сервер: если он больше не ждёт подтверждения этого черновика, черновик закрыт
        for (const d of Object.values(drafts)) {
          if (d.stage !== 'AWAITING_CONFIRMATION' && d.stage !== 'SENDING') continue;
          const stillActive = r.state === 'AWAITING_CONFIRMATION' && (!res.draft || res.draft.id === d.id);
          if (!stillActive && d.id !== res.sentDraftId) drafts[d.id] = { ...d, stage: 'CANCELLED' };
        }
        return { ...s, drafts, lastScenario: res.lastScenario ?? s.lastScenario };
      });
      pushAssistant(res.messages);
      if (res.sentDraftId) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        refreshOverview();
      }
    },
    [handleNotices, pushAssistant, pushLog, refreshOverview, update],
  );

  const connect = useCallback(async (): Promise<string | null> => {
    try {
      const created = await agentApi.createSession(CONFIG.CLIENT_ID);
      sid.current = created.sessionId;
      eventsAfter.current = 0;
      handledNotices.current.clear();
      const r = created.reply;
      pushAssistant([
        {
          kind: 'text',
          text: r.text,
          actions: r.quickReplies.map((q) => ({ kind: 'send' as const, label: q, text: q })),
        },
      ]);
      await refreshOverview();
      return created.sessionId;
    } catch (e) {
      sid.current = null;
      pushAssistant([
        {
          kind: 'notice',
          level: 'error',
          title: 'Нет связи с сервером агента',
          lines: [errText(e), 'Отправьте сообщение ещё раз, когда бэкенд будет запущен.'],
        },
      ]);
      return null;
    }
  }, [pushAssistant, refreshOverview]);

  useEffect(() => {
    connect();
  }, [connect]);

  /** Вызов API с одной повторной попыткой, если сервер перезапускался и сессия потерялась */
  const withSession = useCallback(
    async (fn: (sessionId: string) => Promise<AgentReply>): Promise<AgentReply | null> => {
      const s = sid.current ?? (await connect());
      if (!s) return null;
      try {
        return await fn(s);
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) {
          const again = await connect();
          if (again) return fn(again);
        }
        throw e;
      }
    },
    [connect],
  );

  const sendMessage = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text || ref.current.typing) return;
      update((s) => ({
        ...s,
        scenarioCounter: s.scenarioCounter + 1,
        typing: true,
        messages: [...s.messages, { id: uid(), time: Date.now(), role: 'user', kind: 'text', text }],
      }));
      pushLog([{ type: 'REQUEST_RECEIVED', title: `Получен запрос «${text}»`, status: 'ok' }]);
      try {
        const r = await withSession((s) => agentApi.send(s, text));
        if (r) applyReply(r);
      } catch (e) {
        pushAssistant([
          {
            kind: 'notice',
            level: 'error',
            title: 'Что-то пошло не так',
            lines: [errText(e), 'Ничего не отправлено.'],
            actions: [{ kind: 'send', label: 'Повторить', text }],
          },
        ]);
      } finally {
        update((s) => ({ ...s, typing: false }));
      }
    },
    [applyReply, pushAssistant, pushLog, update, withSession],
  );

  const answerDraft = useCallback(
    async (id: number, answer: 'да' | 'нет', label: string) => {
      const d = ref.current.drafts[id];
      if (!d || d.stage !== 'AWAITING_CONFIRMATION' || !sid.current) return;
      if (answer === 'да') patchDraft(id, { stage: 'SENDING' });
      pushLog([
        {
          type: answer === 'да' ? 'CONFIRMATION_GRANTED' : 'CONFIRMATION_DECLINED',
          title: `${answer === 'да' ? 'Подтверждено' : 'Отклонено'}: «${label}»`,
          detail: `Черновик ${id}, ${d.hash}`,
          status: answer === 'да' ? 'ok' : 'warn',
          extra: { draftId: id, requisitesHash: d.hash, userAnswer: label },
        },
      ]);
      update((s) => ({ ...s, typing: true }));
      try {
        const r = await agentApi.confirm(sid.current, id, d.hash, answer);
        applyReply(r);
        if (answer === 'нет') patchDraft(id, { stage: 'CANCELLED' });
      } catch (e) {
        // Состояние неизвестно: не считаем платёж отправленным, перечитываем данные
        patchDraft(id, { stage: 'AWAITING_CONFIRMATION' });
        pushAssistant([
          {
            kind: 'notice',
            level: 'error',
            title: 'Не удалось получить ответ сервера',
            lines: [errText(e), 'Проверьте статус документа на экране «Документы», прежде чем повторять.'],
            actions: [{ kind: 'navigate', label: 'Документы', to: 'Documents' }],
          },
        ]);
        refreshOverview();
      } finally {
        update((s) => ({ ...s, typing: false }));
      }
    },
    [applyReply, patchDraft, pushAssistant, pushLog, refreshOverview, update],
  );

  const confirmPayment = useCallback(
    (id: number, answer = 'кнопка «Подтвердить»') => answerDraft(id, 'да', answer),
    [answerDraft],
  );
  const declinePayment = useCallback(
    (id: number, answer = 'кнопка «Отменить»') => {
      answerDraft(id, 'нет', answer);
    },
    [answerDraft],
  );

  // Пока ждём подтверждения — опрашиваем сервер о таймауте
  const awaiting = Object.values(state.drafts).some((d) => d.stage === 'AWAITING_CONFIRMATION');
  useEffect(() => {
    if (!awaiting) return;
    const t = setInterval(async () => {
      if (!sid.current) return;
      try {
        const ev = await agentApi.events(sid.current, eventsAfter.current);
        eventsAfter.current = ev.next;
        handleNotices(ev.events);
      } catch {
        /* следующий опрос */
      }
    }, POLL_MS);
    return () => clearInterval(t);
  }, [awaiting, handleNotices]);

  const resetChat = useCallback(() => {
    sid.current = null;
    update((s) => ({ ...s, messages: [], drafts: {}, lastScenario: undefined, typing: false }));
    connect();
  }, [connect, update]);

  const setSimulateError = useCallback(
    (v: boolean) => {
      update((s) => ({ ...s, simulateError: v }));
      agentApi.setFaults(v).catch((e) =>
        pushAssistant([{ kind: 'notice', level: 'warning', title: 'Не удалось переключить сбой API', lines: [errText(e)] }]),
      );
    },
    [pushAssistant, update],
  );

  const value = useMemo<Store>(
    () => ({
      ...state,
      now: CONFIG.MOCK_NOW,
      sendMessage,
      confirmPayment,
      declinePayment,
      resetChat,
      setSimulateError,
      setHideBalance: (v) => update((s) => ({ ...s, hideBalance: v })),
    }),
    [state, sendMessage, confirmPayment, declinePayment, resetChat, setSimulateError, update],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
