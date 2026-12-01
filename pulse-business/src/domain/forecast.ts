import { Account, BankDocument, DocStatus, Forecast } from '../types';
import { formatDate, parseDate } from '../utils/format';

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Прогноз считает КОД, а не модель (FR-5).
 * Остаток = сумма балансов − известные списания до конца месяца.
 * Известные списания: «Готов к подписанию», «Ожидает вторую подпись», «Принят банком».
 * Черновики — не обязательства, показываются отдельно.
 */
export function computeForecast(documents: BankDocument[], accounts: Account[], now: Date): Forecast {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);
  const counted: DocStatus[] = ['READY', 'SECOND_SIGN', 'ACCEPTED'];

  const upcoming = documents
    .filter((d) => counted.includes(d.status))
    .map((d) => ({ d, date: parseDate(d.dueDate ?? d.docDate) }))
    .filter((x) => x.date >= start && x.date <= end)
    .sort((a, b) => a.date.getTime() - b.date.getTime())
    .map(({ d, date }) => ({
      docId: d.id,
      counterparty: d.counterparty,
      amount: d.amount,
      date: formatDate(date),
      purpose: d.purpose,
    }));

  const balance = round2(accounts.reduce((s, a) => s + a.balance, 0));
  const upcomingTotal = round2(upcoming.reduce((s, u) => s + u.amount, 0));
  const remaining = round2(balance - upcomingTotal);

  const drafts = documents
    .filter((d) => d.status === 'DRAFT')
    .map((d) => ({ docId: d.id, counterparty: d.counterparty, amount: d.amount }));

  return {
    horizon: formatDate(end),
    balance,
    accounts: accounts.map((a) => ({ number: a.number, balance: a.balance })),
    upcoming,
    upcomingTotal,
    remaining,
    enough: remaining >= 0,
    drafts,
    assumptions: ['Других списаний до конца месяца не будет.'],
    gaps: [
      'Нет данных о графике регулярных платежей.',
      'В истории только документы за ноябрь 2026: регулярность платежей установить нельзя.',
    ],
  };
}
