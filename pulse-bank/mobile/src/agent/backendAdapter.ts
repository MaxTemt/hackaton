/**
 * Ответ бэкенда (AgentReply) → сообщения и черновики в формате экранов приложения.
 * Логика агента (поиск, расчёты, подтверждение платежей) выполняется на бэкенде;
 * здесь только преобразование для отображения.
 */
import type { AgentReply, Card, OverviewDocument, PaymentCard } from '../api/agentTypes';
import type {
  Account,
  AssistantContent,
  BankDocument,
  ChatAction,
  Counterparty,
  DocStatus,
  Forecast,
  LastScenario,
  LogDraft,
  PaymentDraft,
  Trace,
} from '../types';
import type { Overview } from '../api/agentTypes';

const num = (v: string | number | null | undefined) => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};

/** 2026-12-31 → 31.12.2026 (экраны приложения показывают даты в формате ДД.ММ.ГГГГ) */
const ruDate = (v: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v ?? '');
  return m ? `${m[3]}.${m[2]}.${m[1]}` : v;
};

const INTENT_TITLES: Record<string, string> = {
  FIND_PAYMENT: 'Поиск платежа',
  REPEAT_PAYMENT: 'Повтор платежа',
  CREATE_PAYMENT: 'Новый платёж',
  EDIT_DRAFT: 'Изменение черновика',
  CHECK_BALANCE: 'Остатки на счетах',
  FORECAST: 'Прогноз до конца месяца',
  LIST_COUNTERPARTIES: 'Контрагенты',
  EXPLAIN: 'Объяснение ответа',
};

const STATUS_BY_ID: Record<number, DocStatus> = { 17041: 'EXECUTED', 17020: 'ACCEPTED', 17015: 'SECOND_SIGN', 17010: 'READY' };

function docStatus(st?: { id: number | null; name?: string } | null): DocStatus {
  if (st?.id != null && STATUS_BY_ID[st.id]) return STATUS_BY_ID[st.id];
  return (st?.name ?? '').toLowerCase().includes('отклон') ? 'REJECTED' : 'DRAFT';
}

function stamp(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function traceOf(r: AgentReply): Trace | undefined {
  if (!r.sources.length && !r.facts.length && !r.gaps.length) return undefined;
  const failed = r.sources.find((s) => !s.ok);
  const main = failed ?? r.sources[r.sources.length - 1];
  return {
    title: (r.intent && INTENT_TITLES[r.intent]) || 'Ответ агента',
    endpoint: main?.endpoint ?? '',
    documentId: r.card && r.card.type === 'operation' ? r.card.documentId : undefined,
    status: failed ? 'error' : r.sources.some((s) => s.result.toLowerCase().includes('пуст')) ? 'empty' : 'ok',
    httpStatus: main?.httpStatus ?? undefined,
    requestId: main?.requestId,
    steps: r.sources.map((s) => `${s.step}. ${s.action}: ${s.endpoint} → ${s.httpStatus ?? 'нет ответа'}. ${s.result}`),
    facts: r.facts.map((f) => f.text),
    assumptions: r.assumptions,
    gaps: r.gaps.map((g) => (g.impact ? `${g.text} — ${g.impact}` : g.text)),
    asOf: stamp(),
    durationMs: 0,
  };
}

export function draftFromCard(c: PaymentCard): PaymentDraft {
  const q = c.requisites;
  return {
    id: c.draftId,
    stage: 'AWAITING_CONFIRMATION',
    counterparty: q.recipientName,
    unp: q.recipientUnp,
    account: q.recipientAccount,
    bankName: q.recipientBank,
    bic: q.recipientBic,
    amount: num(q.amount),
    purpose: q.purpose,
    payerAccount: q.debitAccount,
    payerBalance: num(c.balance?.balance),
    urgency: Math.round(num(q.urgency)),
    docDate: q.docDate,
    docNumber: q.docNumber,
    // Хэш реквизитов считает сервер; при подтверждении он сверяет его ещё раз
    hash: c.requisitesHash,
    expiresAt: c.expiresAt ? Date.parse(c.expiresAt) : Date.now() + c.timeoutSec * 1000,
    warnings: c.warnings,
  };
}

function operationDoc(c: Extract<Card, { type: 'operation' }>, known: BankDocument[]): BankDocument {
  const k = known.find((d) => d.id === c.documentId);
  return {
    id: c.documentId,
    docNumber: k?.docNumber ?? '',
    counterparty: c.recipientName,
    unp: c.recipientUnp,
    account: k?.account ?? '',
    bankName: k?.bankName ?? '',
    bic: k?.bic ?? '',
    amount: num(c.amount),
    purpose: c.purpose,
    docDate: c.date,
    execDate: c.executedAt ? c.executedAt.slice(0, 10) : undefined,
    status: docStatus(c.status),
    isFavorite: k?.isFavorite ?? false,
    payerAccount: c.debitAccount,
    urgency: k?.urgency ?? 0,
  };
}

function forecastOf(c: Extract<Card, { type: 'forecast' }>, r: AgentReply, known: BankDocument[]): Forecast {
  return {
    horizon: ruDate(c.horizon),
    balance: num(c.balancesTotal),
    accounts: c.balances.map((b) => ({ number: b.accountNumber, balance: num(b.balance) })),
    upcoming: c.knownDebits.map((d) => ({
      docId: d.documentId,
      counterparty: d.recipient,
      amount: num(d.amount),
      date: ruDate(d.date),
      purpose: known.find((k) => k.id === d.documentId)?.purpose ?? d.status,
    })),
    upcomingTotal: num(c.knownDebitsTotal),
    remaining: num(c.remaining),
    enough: c.verdict === 'Хватит',
    drafts: c.drafts.map((d) => ({
      docId: d.documentId,
      counterparty: known.find((k) => k.id === d.documentId)?.counterparty ?? `Черновик № ${d.documentId}`,
      amount: num(d.amount),
    })),
    assumptions: r.assumptions,
    gaps: [...r.gaps.map((g) => g.text), ...(c.complete ? [] : ['Часть данных недоступна, вывод неполный.'])],
  };
}

const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);

export interface BackendResult {
  messages: AssistantContent[];
  draft?: PaymentDraft;
  sentDraftId?: number;
  sentStatus?: string;
  logs: LogDraft[];
  lastScenario?: LastScenario;
}

/**
 * @param seenRequestIds requestId уже записанных в журнал вызовов: ответы на подтверждение и объяснения
 *        повторяют источники сценария, в журнал они попадают один раз.
 */
export function replyToResult(r: AgentReply, known: BankDocument[], seenRequestIds?: Set<string>): BackendResult {
  const trace = traceOf(r);
  const actions: ChatAction[] = r.quickReplies.map((q) => ({ kind: 'send' as const, label: q, text: q }));
  if (trace && r.kind !== 'explanation') actions.push({ kind: 'sources', label: 'Источники' });
  const logs: LogDraft[] = [];
  if (r.intent && r.kind !== 'explanation' && r.kind !== 'payment_result' && r.kind !== 'info') logs.push({ type: 'INTENT_DETECTED', title: `Намерение: ${INTENT_TITLES[r.intent] ?? r.intent}`, status: 'ok' });
  for (const s of r.kind === 'explanation' ? [] : r.sources) {
    if (seenRequestIds) {
      if (s.requestId && seenRequestIds.has(s.requestId)) continue;
      if (s.requestId) seenRequestIds.add(s.requestId);
    }
    logs.push({ type: 'API_CALL', title: s.endpoint, detail: s.action, status: 'ok', extra: { requestId: s.requestId } });
    logs.push({
      type: s.ok ? 'API_RESULT' : 'API_ERROR',
      title: `${s.httpStatus ?? 'нет ответа'} · ${s.endpoint}`,
      detail: s.result,
      status: s.ok ? 'ok' : 'error',
      extra: { requestId: s.requestId, httpStatus: s.httpStatus },
    });
  }

  const out: BackendResult = { messages: [], logs, lastScenario: trace ? { trace } : undefined };
  const card = r.card;

  if (card?.type === 'payment_confirmation') {
    out.draft = draftFromCard(card);
    logs.push({ type: 'DRAFT_CREATED', title: `Черновик № ${card.draftId} создан в банке`, status: 'ok', extra: { draftId: card.draftId } });
    logs.push({
      type: 'CONFIRMATION_REQUESTED',
      title: 'Запрошено подтверждение',
      detail: `Хэш реквизитов ${card.requisitesHash}`,
      status: 'ok',
      extra: { draftId: card.draftId, requisitesHash: card.requisitesHash },
    });
    out.messages.push({ kind: 'payment', draftId: card.draftId, text: lines(r.text)[0] ?? 'Проверьте платёж', trace });
    return out;
  }

  if (card?.type === 'payment_result') {
    out.sentDraftId = card.draftId;
    out.sentStatus = card.bankStatus?.name ?? 'Принят банком';
    logs.push({ type: 'PAYMENT_SENT', title: `Платёж № ${card.draftId} отправлен, статус «${out.sentStatus}»`, status: 'ok' });
    out.messages.push({
      kind: 'notice',
      level: 'success',
      title: 'Платёж отправлен в банк',
      lines: lines(r.text),
      actions: [
        { kind: 'navigate', label: 'Открыть документ', to: 'DocumentDetail', params: { id: card.draftId } },
        { kind: 'navigate', label: 'На главную', to: 'Home' },
      ],
      trace,
    });
    return out;
  }

  if (card?.type === 'operation') {
    out.messages.push({ kind: 'operation', text: lines(r.text)[0] ?? 'Нашёл операцию', document: operationDoc(card, known), actions, trace });
    return out;
  }

  if (card?.type === 'forecast') {
    out.messages.push({ kind: 'forecast', text: lines(r.text)[0] ?? 'Прогноз', forecast: forecastOf(card, r, known), actions, trace });
    return out;
  }

  if (card?.type === 'balances') {
    out.messages.push({
      kind: 'notice',
      level: card.complete ? 'info' : 'warning',
      title: 'Остатки на счетах',
      lines: [
        ...card.accounts.map((a) => `…${a.accountNumber.slice(-4)}: ${num(a.balance).toLocaleString('ru-RU', { minimumFractionDigits: 2 })} ${a.currency}`),
        ...card.failed.map((f) => `…${f.accountNumber.slice(-4)}: нет данных (${f.message})`),
        `Итого: ${num(card.total).toLocaleString('ru-RU', { minimumFractionDigits: 2 })} BYN`,
      ],
      actions: [...actions, { kind: 'navigate', label: 'На главную', to: 'Home' }],
      trace,
    });
    return out;
  }

  if (card?.type === 'counterparties') {
    out.messages.push({
      kind: 'notice',
      level: 'info',
      title: 'Контрагенты',
      lines: card.items.map((c) => `${c.name} · УНП ${c.unp}`),
      actions: [...actions, { kind: 'navigate', label: 'Все контрагенты', to: 'Counterparties' }],
      trace,
    });
    return out;
  }

  if (r.kind === 'error' || r.kind === 'validation_error') {
    out.messages.push({
      kind: 'notice',
      level: r.kind === 'error' ? 'error' : 'warning',
      title: r.kind === 'error' ? 'Не удалось выполнить запрос' : 'Проверьте данные',
      lines: lines(r.text),
      actions,
      trace,
    });
    return out;
  }

  if (r.kind === 'clarification') logs.push({ type: 'CLARIFICATION_ASKED', title: lines(r.text)[0] ?? 'Уточнение', status: 'warn' });
  if (r.kind === 'explanation') logs.push({ type: 'EXPLANATION_GIVEN', title: 'Объяснение ответа', status: 'ok' });
  out.messages.push({ kind: 'text', text: r.text, actions: actions.length ? actions : undefined, trace });
  // Объяснение не должно затирать «последний сценарий», который оно объясняет
  if (r.kind === 'explanation') out.lastScenario = undefined;
  return out;
}

/** Данные экранов из GET /overview */
export function overviewToState(o: Overview): {
  accounts: Account[];
  counterparties: Counterparty[];
  documents: BankDocument[];
  client?: { id: number; name: string; unp: string };
} {
  return {
    client: o.client?.name ? { id: Number(o.client.id), name: o.client.name, unp: o.client.unp ?? '' } : undefined,
    accounts: o.accounts
      .filter((a) => a.balance !== null)
      .map((a) => ({ number: a.number, balance: a.balance as number, currency: 'BYN' as const })),
    counterparties: o.counterparties.map((c) => ({ ...c })),
    documents: o.documents.map((d: OverviewDocument) => ({
      id: d.id,
      docNumber: d.docNumber,
      counterparty: d.counterparty,
      unp: d.unp,
      account: d.account,
      bankName: d.bankName,
      bic: d.bic,
      amount: d.amount,
      purpose: d.purpose,
      docDate: d.docDate,
      execDate: d.execDate ?? undefined,
      status: d.status,
      isFavorite: d.isFavorite,
      payerAccount: d.payerAccount,
      urgency: d.urgency,
    })),
  };
}
