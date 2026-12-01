export type DocStatus = 'DRAFT' | 'READY' | 'SECOND_SIGN' | 'ACCEPTED' | 'EXECUTED' | 'REJECTED';

export interface Account {
  number: string;
  balance: number;
  currency: 'BYN';
}

export interface Counterparty {
  id: string;
  name: string;
  unp: string;
  account: string;
  bank: string;
  bic: string;
}

export interface BankDocument {
  id: number;
  docNumber: string;
  counterparty: string;
  unp: string;
  account: string;
  bankName: string;
  bic: string;
  amount: number;
  purpose: string;
  docDate: string; // DD.MM.YYYY
  execDate?: string; // DD.MM.YYYY
  dueDate?: string; // DD.MM.YYYY, когда спишется
  status: DocStatus;
  isFavorite: boolean;
  payerAccount: string;
  urgency: number;
}

/** Состояния платежа (п. 5.3 ТЗ) */
export type PaymentStage =
  | 'AWAITING_CONFIRMATION'
  | 'SENDING'
  | 'SENT'
  | 'CANCELLED'
  | 'EXPIRED';

export interface PaymentDraft {
  id: number;
  stage: PaymentStage;
  counterparty: string;
  unp: string;
  account: string;
  bankName: string;
  bic: string;
  amount: number;
  purpose: string;
  payerAccount: string;
  payerBalance: number;
  urgency: number;
  docDate: string;
  docNumber: string;
  hash: string;
  expiresAt: number;
  warnings: string[];
  resultStatus?: string;
}

export interface Trace {
  title: string;
  endpoint: string;
  documentId?: number;
  status: 'ok' | 'empty' | 'error';
  httpStatus?: number;
  requestId?: string;
  steps: string[];
  facts: string[];
  assumptions: string[];
  gaps: string[];
  asOf: string;
  durationMs: number;
}

export interface Forecast {
  horizon: string;
  balance: number;
  accounts: { number: string; balance: number }[];
  upcoming: { docId: number; counterparty: string; amount: number; date: string; purpose: string }[];
  upcomingTotal: number;
  remaining: number;
  enough: boolean;
  drafts: { docId: number; counterparty: string; amount: number }[];
  assumptions: string[];
  gaps: string[];
}

export type NavTarget =
  | 'Home'
  | 'Payments'
  | 'Documents'
  | 'Forecast'
  | 'ActionLog'
  | 'Counterparties'
  | 'DocumentDetail';

export type ChatAction =
  | { kind: 'send'; label: string; text: string }
  | { kind: 'sources'; label: string }
  | { kind: 'focus'; label: string }
  | { kind: 'navigate'; label: string; to: NavTarget; params?: Record<string, unknown> };

export type AssistantContent =
  | { kind: 'text'; text: string; actions?: ChatAction[]; trace?: Trace }
  | { kind: 'operation'; text: string; document: BankDocument; actions?: ChatAction[]; trace?: Trace }
  | { kind: 'payment'; draftId: number; text: string; trace?: Trace }
  | { kind: 'forecast'; text: string; forecast: Forecast; actions?: ChatAction[]; trace?: Trace }
  | { kind: 'explain'; trace: Trace; actions?: ChatAction[] }
  | {
      kind: 'notice';
      level: 'success' | 'warning' | 'error' | 'info';
      title: string;
      lines: string[];
      actions?: ChatAction[];
      trace?: Trace;
    };

interface MsgBase {
  id: string;
  time: number;
}
export type UserMessage = MsgBase & { role: 'user'; kind: 'text'; text: string };
export type AssistantMessage = MsgBase & { role: 'assistant' } & AssistantContent;
export type ChatMessage = UserMessage | AssistantMessage;

/** Типы событий журнала — из п. 9.2 ТЗ */
export type LogType =
  | 'REQUEST_RECEIVED'
  | 'INTENT_DETECTED'
  | 'CLARIFICATION_ASKED'
  | 'PLAN_CREATED'
  | 'API_CALL'
  | 'API_RESULT'
  | 'API_ERROR'
  | 'DRAFT_CREATED'
  | 'CONFIRMATION_REQUESTED'
  | 'CONFIRMATION_GRANTED'
  | 'CONFIRMATION_DECLINED'
  | 'CONFIRMATION_TIMEOUT'
  | 'PAYMENT_SENT'
  | 'EXPLANATION_GIVEN';

export interface LogEvent {
  id: string;
  time: number;
  scenarioId: string;
  type: LogType;
  title: string;
  detail?: string;
  status: 'ok' | 'warn' | 'error';
  extra?: Record<string, unknown>;
}
export type LogDraft = Omit<LogEvent, 'id' | 'time' | 'scenarioId'>;

export interface LastScenario {
  counterpartyId?: string;
  trace: Trace;
}
