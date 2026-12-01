// Контракт API агента (см. docs/API_CONTRACT.md). Держите в синхроне с backend/app/agent/reply.py.

export type ReplyKind =
  | 'answer' | 'clarification' | 'confirmation_request' | 'payment_result'
  | 'error' | 'validation_error' | 'explanation' | 'info';

export type SessionState = 'IDLE' | 'AWAITING_CLARIFICATION' | 'AWAITING_CONFIRMATION';

export interface Requisites {
  amount: string; currency: string; currencyCode: string;
  recipientName: string; recipientUnp: string; recipientAccount: string;
  recipientBank: string; recipientBic: string; recipientCountryCode: string;
  debitAccount: string; purpose: string; paymentType: string; urgency: string;
  chargesType: string; docDate: string; docNumber: string;
}

export interface PaymentCard {
  type: 'payment_confirmation' | 'payment_result';
  draftId: number;
  requisitesHash: string;
  state: string;
  expiresAt: string | null;
  timeoutSec: number;
  requisites: Requisites;
  warnings: string[];
  balance: { accountNumber: string; balance: string; currency: string } | null;
  sourceDocumentId: number | null;
  bankStatus: { id: number; name: string } | null;
  confirmWords: string[];
}

export interface OperationCard {
  type: 'operation'; documentId: number; date: string; executedAt: string | null; amount: string; currency: string;
  recipientName: string; recipientUnp: string; purpose: string; debitAccount: string;
  status: { id: number; name: string; statusColor?: string }; source: string; matchedCount: number;
}

export interface BalanceItem { accountNumber: string; balance: string; currency: string }
export interface FailedBalance { accountNumber: string; httpStatus: number | null; errorCode: string | null; message: string }

export interface BalancesCard { type: 'balances'; accounts: BalanceItem[]; failed: FailedBalance[]; total: string; complete: boolean }

export interface ForecastCard {
  type: 'forecast'; horizon: string; verdict: 'Хватит' | 'Не хватит' | 'Вывод неполный'; complete: boolean;
  balances: BalanceItem[]; failedBalances: FailedBalance[]; balancesTotal: string;
  knownDebits: { documentId: number; status: string; date: string; amount: string; recipient: string }[];
  knownDebitsTotal: string; drafts: { documentId: number; amount: string }[];
  remaining: string; historyPrevMonth: string; pessimisticRemaining: string | null;
}

export interface CounterpartiesCard {
  type: 'counterparties';
  items: { id: string; name: string; unp: string; bank: string; bic: string; accounts: string[] }[];
}

export type Card = PaymentCard | OperationCard | BalancesCard | ForecastCard | CounterpartiesCard;

export interface Source { step: number; action: string; endpoint: string; httpStatus: number | null; requestId: string; result: string; ok: boolean }

export interface Notice { type: 'confirmation_timeout'; draftId: number; scenarioId: string; text: string; at: string }

export interface AgentReply {
  sessionId: string;
  scenarioId: string | null;
  intent: string | null;
  kind: ReplyKind;
  state: SessionState;
  text: string;
  speechText: string;
  card: Card | null;
  quickReplies: string[];
  sources: Source[];
  facts: { text: string; source: string | null }[];
  assumptions: string[];
  gaps: { text: string; impact: string }[];
  notices: Notice[];
  transcript: { text: string; confidence: number | null; provider: string } | null;
}

export interface ClientSummary { id: number; name: string; type: string | null; accounts: number }

export interface SessionCreated { sessionId: string; clientId: number; client: Record<string, unknown> | null; reply: AgentReply }

/** GET /agent/sessions/{sid}/overview — данные для экранов приложения */
export interface OverviewDocument {
  id: number; docNumber: string; counterparty: string; unp: string; account: string; bankName: string; bic: string;
  amount: number; purpose: string; docDate: string; execDate: string | null;
  status: 'DRAFT' | 'READY' | 'SECOND_SIGN' | 'ACCEPTED' | 'EXECUTED' | 'REJECTED'; statusName: string | null;
  isFavorite: boolean; payerAccount: string; urgency: number;
}

export interface Overview {
  client: { id: number; name: string | null; unp: string | null; accounts: string[] };
  accounts: { number: string; balance: number | null; currency: string }[];
  counterparties: { id: string; name: string; unp: string; account: string; bank: string; bic: string }[];
  documents: OverviewDocument[];
  gaps: string[];
  today: string;
}

/** POST /agent/stt — только распознавание речи */
export interface SttResult { text: string; confidence: number | null; provider: string; durationMs: number | null }
