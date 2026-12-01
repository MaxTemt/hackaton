import { Trace } from '../types';

export type TabParamList = {
  Home: undefined;
  Payments: undefined;
  Documents: undefined;
  Assistant: { ask?: string; nonce?: number } | undefined;
  Profile: undefined;
};

export type RootStackParamList = {
  Tabs: { screen?: keyof TabParamList } | undefined;
  Forecast: undefined;
  ActionLog: undefined;
  Counterparties: undefined;
  DocumentDetail: { id: number };
  Sources: { trace: Trace };
};
