import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import * as Haptics from 'expo-haptics';
import {
  Account,
  AssistantContent,
  BankDocument,
  ChatMessage,
  Counterparty,
  LastScenario,
  LogDraft,
  LogEvent,
  PaymentDraft,
} from '../types';
import { ACCOUNTS, COUNTERPARTIES, DOCUMENTS } from '../mock/data';
import { CONFIG } from '../config';
import { classifyAnswer, runAgent } from '../agent/mockAgent';
import { formatMoney, hashDraft, sleep } from '../utils/format';

interface State {
  messages: ChatMessage[];
  drafts: Record<number, PaymentDraft>;
  documents: BankDocument[];
  accounts: Account[];
  counterparties: Counterparty[];
  log: LogEvent[];
  typing: boolean;
  simulateError: boolean;
  hideBalance: boolean;
  lastScenario?: LastScenario;
  nextDraftId: number;
  scenarioCounter: number;
}

interface Store extends State {
  now: Date;
  sendMessage: (text: string) => Promise<void>;
  confirmPayment: (draftId: number, answer?: string) => Promise<void>;
  declinePayment: (draftId: number, answer?: string) => void;
  setSimulateError: (v: boolean) => void;
  setHideBalance: (v: boolean) => void;
  resetChat: () => void;
}

const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

const welcome = (): ChatMessage => ({
  id: uid(),
  time: Date.now(),
  role: 'assistant',
  kind: 'text',
  text: 'Здравствуйте, Алексей! Я найду платёж, подготовлю новый или проверю, хватит ли денег до конца месяца. Любые платежи отправляю только после вашего подтверждения.',
  actions: [
    { kind: 'send', label: 'Найди последний платёж ООО Альфа', text: 'Найди последний платёж ООО Альфа' },
    { kind: 'send', label: 'Повтори платёж ООО Альфа', text: 'Повтори последний платёж ООО Альфа' },
    { kind: 'send', label: 'Хватит денег до конца месяца?', text: 'Хватит ли денег до конца месяца?' },
    { kind: 'send', label: 'Сколько у меня на счетах?', text: 'Сколько у меня на счетах?' },
  ],
});

const initial = (): State => ({
  messages: [welcome()],
  drafts: {},
  documents: DOCUMENTS,
  accounts: ACCOUNTS,
  counterparties: COUNTERPARTIES,
  log: [],
  typing: false,
  simulateError: false,
  hideBalance: false,
  lastScenario: undefined,
  nextDraftId: 20095222,
  scenarioCounter: 0,
});

const Ctx = createContext<Store | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<State>(initial);
  const ref = useRef<State>(state);
  const timers = useRef<Record<number, ReturnType<typeof setTimeout>>>({});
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
          ...events.map((e, i) => ({
            ...e,
            id: uid() + i,
            time: Date.now() + i,
            scenarioId: currentScenario.current,
          })),
          ...s.log,
        ],
      }));
    },
    [update],
  );

  const pushAssistant = useCallback(
    (contents: AssistantContent[]) => {
      update((s) => ({
        ...s,
        messages: [
          ...s.messages,
          ...contents.map((c) => ({ id: uid(), time: Date.now(), role: 'assistant' as const, ...c })),
        ],
      }));
    },
    [update],
  );

  const patchDraft = useCallback(
    (id: number, patch: Partial<PaymentDraft>) =>
      update((s) => ({ ...s, drafts: { ...s.drafts, [id]: { ...s.drafts[id], ...patch } } })),
    [update],
  );

  const clearTimer = (id: number) => {
    if (timers.current[id]) {
      clearTimeout(timers.current[id]);
      delete timers.current[id];
    }
  };

  const cancelDraft = useCallback(
    (id: number, stage: 'CANCELLED' | 'EXPIRED', reason: string, logType: LogDraft['type'], userAnswer?: string) => {
      const d = ref.current.drafts[id];
      if (!d || d.stage !== 'AWAITING_CONFIRMATION') return;
      clearTimer(id);
      patchDraft(id, { stage });
      pushLog([
        {
          type: logType,
          title: reason,
          detail: `Черновик ${id}. Ничего не отправлено.`,
          status: 'warn',
          extra: { draftId: id, userAnswer, decision: stage },
        },
      ]);
      pushAssistant([
        {
          kind: 'notice',
          level: 'info',
          title: stage === 'EXPIRED' ? 'Время подтверждения истекло' : 'Платёж отменён',
          lines: [
            `${formatMoney(d.amount)} · ${d.counterparty}`,
            reason.endsWith('.') ? reason : `${reason}.`,
            'Ничего не отправлено.',
          ],
          actions: [{ kind: 'send', label: 'Подготовить заново', text: `Повтори последний платёж ${d.counterparty}` }],
        },
      ]);
    },
    [patchDraft, pushAssistant, pushLog],
  );

  const declinePayment = useCallback(
    (id: number, answer = 'кнопка «Отменить»') => {
      cancelDraft(id, 'CANCELLED', 'Вы отказались от платежа', 'CONFIRMATION_DECLINED', answer);
    },
    [cancelDraft],
  );

  const confirmPayment = useCallback(
    async (id: number, answer = 'кнопка «Подтвердить»') => {
      const d = ref.current.drafts[id];
      // Шлюз подтверждения: отправка возможна только из AWAITING_CONFIRMATION
      if (!d || d.stage !== 'AWAITING_CONFIRMATION') return;
      if (hashDraft(d) !== d.hash) {
        cancelDraft(id, 'CANCELLED', 'Реквизиты изменились. Нужно новое подтверждение', 'CONFIRMATION_DECLINED', answer);
        return;
      }
      clearTimer(id);
      patchDraft(id, { stage: 'SENDING' });
      pushLog([
        {
          type: 'CONFIRMATION_GRANTED',
          title: `Подтверждено: «${answer}»`,
          detail: `Черновик ${id}, ${d.hash}`,
          status: 'ok',
          extra: { draftId: id, requisitesHash: d.hash, userAnswer: answer, decision: 'CONFIRMED' },
        },
        { type: 'API_CALL', title: `POST /clients/${CONFIG.CLIENT_ID}/documents/${id}/sign (тестовая подпись)`, status: 'ok' },
      ]);

      await sleep(1500);

      const sent: BankDocument = {
        id,
        docNumber: d.docNumber,
        counterparty: d.counterparty,
        unp: d.unp,
        account: d.account,
        bankName: d.bankName,
        bic: d.bic,
        amount: d.amount,
        purpose: d.purpose,
        docDate: d.docDate,
        dueDate: d.docDate,
        status: 'ACCEPTED',
        isFavorite: false,
        payerAccount: d.payerAccount,
        urgency: d.urgency,
      };
      patchDraft(id, { stage: 'SENT', resultStatus: 'Принят банком' });
      update((s) => ({ ...s, documents: [sent, ...s.documents] }));
      pushLog([
        { type: 'PAYMENT_SENT', title: `Платёж № ${id} отправлен, статус «Принят банком»`, status: 'ok', extra: { draftId: id } },
      ]);
      // Оповещение приходит в чат, а не в отдельный экран
      pushAssistant([
        {
          kind: 'notice',
          level: 'success',
          title: 'Платёж отправлен в банк',
          lines: [
            `${formatMoney(d.amount)} · ${d.counterparty}`,
            `Документ № ${id} · статус «Принят банком»`,
            'Подтверждение записано в журнал.',
          ],
          actions: [
            { kind: 'navigate', label: 'Открыть документ', to: 'DocumentDetail', params: { id } },
            { kind: 'navigate', label: 'На главную', to: 'Home' },
          ],
        },
      ]);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    },
    [cancelDraft, patchDraft, pushAssistant, pushLog, update],
  );

  const sendMessage = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text || ref.current.typing) return;

      const n = ref.current.scenarioCounter + 1;
      currentScenario.current = `sc-${String(n).padStart(4, '0')}`;
      update((s) => ({
        ...s,
        scenarioCounter: n,
        messages: [...s.messages, { id: uid(), time: Date.now(), role: 'user', kind: 'text', text }],
      }));
      pushLog([{ type: 'REQUEST_RECEIVED', title: `Получен запрос «${text}»`, status: 'ok' }]);

      const active = Object.values(ref.current.drafts).find((d) => d.stage === 'AWAITING_CONFIRMATION');
      if (active) {
        const ans = classifyAnswer(text);
        if (ans === 'yes') return confirmPayment(active.id, text);
        if (ans === 'no') return declinePayment(active.id, text);
        if (ans === 'ambiguous') {
          pushAssistant([
            {
              kind: 'text',
              text: 'Не уверен, что это «да». Чтобы отправить платёж, напишите «да», «подтверждаю» или «отправляй», либо нажмите кнопку на карточке.',
            },
          ]);
          pushLog([{ type: 'CLARIFICATION_ASKED', title: `Неоднозначный ответ «${text}»: платёж не отправлен`, status: 'warn' }]);
          return;
        }
        // Смена темы → черновик отменяется (fail closed)
        cancelDraft(active.id, 'CANCELLED', 'Вы перешли к другому запросу', 'CONFIRMATION_DECLINED', text);
      }

      update((s) => ({ ...s, typing: true }));
      try {
        const s = ref.current;
        const res = await runAgent(text, {
          documents: s.documents,
          accounts: s.accounts,
          counterparties: s.counterparties,
          lastScenario: s.lastScenario,
          nextDraftId: s.nextDraftId,
          simulateError: s.simulateError,
          now: CONFIG.MOCK_NOW,
        });
        pushLog(res.logs);
        update((st) => ({
          ...st,
          lastScenario: res.messages.some((m) => m.kind === 'explain') ? st.lastScenario : res.lastScenario ?? st.lastScenario,
          nextDraftId: res.draft ? st.nextDraftId + 1 : st.nextDraftId,
          drafts: res.draft ? { ...st.drafts, [res.draft.id]: res.draft } : st.drafts,
        }));
        pushAssistant(res.messages);
        if (res.draft) {
          const id = res.draft.id;
          timers.current[id] = setTimeout(
            () => cancelDraft(id, 'EXPIRED', 'Время подтверждения истекло', 'CONFIRMATION_TIMEOUT'),
            CONFIG.CONFIRM_TIMEOUT_SEC * 1000,
          );
        }
      } catch {
        pushAssistant([
          {
            kind: 'notice',
            level: 'error',
            title: 'Что-то пошло не так',
            lines: ['Не удалось обработать запрос. Ничего не отправлено.'],
            actions: [{ kind: 'send', label: 'Повторить', text }],
          },
        ]);
      } finally {
        update((s) => ({ ...s, typing: false }));
      }
    },
    [cancelDraft, confirmPayment, declinePayment, pushAssistant, pushLog, update],
  );

  const resetChat = useCallback(() => {
    Object.keys(timers.current).forEach((k) => clearTimer(Number(k)));
    update((s) => ({ ...s, messages: [welcome()], drafts: {}, lastScenario: undefined, typing: false }));
  }, [update]);

  const value = useMemo<Store>(
    () => ({
      ...state,
      now: CONFIG.MOCK_NOW,
      sendMessage,
      confirmPayment,
      declinePayment,
      resetChat,
      setSimulateError: (v) => update((s) => ({ ...s, simulateError: v })),
      setHideBalance: (v) => update((s) => ({ ...s, hideBalance: v })),
    }),
    [state, sendMessage, confirmPayment, declinePayment, resetChat, update],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): Store {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp must be used inside AppProvider');
  return v;
}
