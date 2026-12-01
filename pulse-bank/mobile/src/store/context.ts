import { createContext } from 'react';
import type {
  Account,
  BankDocument,
  ChatMessage,
  Counterparty,
  LastScenario,
  LogEvent,
  PaymentDraft,
} from '../types';

export interface State {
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
  /** Клиент из бэкенда (режим бэкенда). В mock-режиме не задан — экраны берут mock/data CLIENT */
  client?: { id: number; name: string; unp: string };
}

export interface Store extends State {
  now: Date;
  sendMessage: (text: string) => Promise<void>;
  confirmPayment: (draftId: number, answer?: string) => Promise<void>;
  declinePayment: (draftId: number, answer?: string) => void;
  setSimulateError: (v: boolean) => void;
  setHideBalance: (v: boolean) => void;
  resetChat: () => void;
}

export const Ctx = createContext<Store | null>(null);
