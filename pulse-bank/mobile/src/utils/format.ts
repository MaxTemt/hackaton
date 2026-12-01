import { PaymentDraft } from '../types';

/** 1250 → «1 250,00 BYN» */
export function formatMoney(value: number, withCurrency = true): string {
  const neg = value < 0;
  const [int, dec] = Math.abs(value).toFixed(2).split('.');
  const spaced = int.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00A0');
  return `${neg ? '−' : ''}${spaced},${dec}${withCurrency ? '\u00A0BYN' : ''}`;
}

export const maskIban = (iban: string) => `•••• ${iban.slice(-4)}`;

export const pad = (n: number) => String(n).padStart(2, '0');

export const formatDate = (d: Date) => `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;

export const formatTime = (ms: number) => {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** «DD.MM.YYYY» (допускается хвост со временем) → Date */
export function parseDate(s: string): Date {
  const [dd, mm, yyyy] = s.slice(0, 10).split('.').map(Number);
  return new Date(yyyy, mm - 1, dd);
}

/** Форма IBAN из ТЗ: 28 символов, начинается с BY */
export const isIbanShape = (iban: string) => /^BY[0-9A-Z]{26}$/.test(iban);

/**
 * Лёгкий хэш реквизитов, чтобы подтверждение было привязано к конкретному черновику.
 * Это НЕ криптография: настоящий sha256 считает бэкенд (п. 4, FR-4).
 */
export function hashDraft(
  d: Pick<PaymentDraft, 'counterparty' | 'unp' | 'account' | 'amount' | 'purpose' | 'payerAccount'>,
): string {
  const src = [d.counterparty, d.unp, d.account, d.amount.toFixed(2), d.purpose, d.payerAccount].join('|');
  let h = 5381;
  for (let i = 0; i < src.length; i++) h = ((h << 5) + h + src.charCodeAt(i)) | 0;
  return `h-${(h >>> 0).toString(16).padStart(8, '0')}`;
}

export const greeting = (d: Date) => {
  const h = d.getHours();
  if (h < 5) return 'Доброй ночи';
  if (h < 12) return 'Доброе утро';
  if (h < 18) return 'Добрый день';
  return 'Добрый вечер';
};

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
