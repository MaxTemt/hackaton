import { Account, BankDocument, Counterparty } from '../types';

/** Клиент из ТЗ: 2000000020, ИП Васин. Все данные синтетические. */
export const CLIENT = {
  id: 2000000020,
  name: 'ИП Васин Александр Сергеевич',
  shortName: 'ИП Васин А.С.',
  firstName: 'Алексей',
  unp: '791006979',
  initials: 'АС',
};

export const ACCOUNTS: Account[] = [
  { number: 'BY02BPSB30121962750139330010', balance: 24950, currency: 'BYN' },
  { number: 'BY03BPSB30121692710539330020', balance: 19830, currency: 'BYN' },
];

const BANK = "ОАО 'СБЕР БАНК' Г.МИНСК";
const BIC = 'BPSBBY2X';

export const COUNTERPARTIES: Counterparty[] = [
  { id: 'CP-001', name: 'ООО Альфа', unp: '200000101', account: 'BY02BPSB30121962750139330000', bank: BANK, bic: BIC },
  { id: 'CP-002', name: 'ООО Бета', unp: '200000102', account: 'BY02BPSB30121962750118273645', bank: BANK, bic: BIC },
  { id: 'CP-003', name: 'ООО Гамма', unp: '200000103', account: 'BY98BPSB30121962750139350000', bank: BANK, bic: BIC },
];

const P = ACCOUNTS[0].number;
// В реальных документах счёт получателя везде …139330000 (известная проблема данных №3 из ТЗ)
const DOC_ACC = 'BY02BPSB30121962750139330000';
const UNP = { Альфа: '200000101', Бета: '200000102', Гамма: '200000103' };

function doc(
  id: number,
  who: 'Альфа' | 'Бета' | 'Гамма',
  amount: number,
  purpose: string,
  docDate: string,
  extra: Partial<BankDocument> = {},
): BankDocument {
  return {
    id,
    docNumber: `2026${String(id).slice(-3)}`,
    counterparty: `ООО ${who}`,
    unp: UNP[who],
    account: DOC_ACC,
    bankName: BANK,
    bic: BIC,
    amount,
    purpose,
    docDate,
    execDate: docDate,
    status: 'EXECUTED',
    isFavorite: false,
    payerAccount: P,
    urgency: 21,
    ...extra,
  };
}

export const DOCUMENTS: BankDocument[] = [
  // 6 исполненных документов из ТЗ (сумма 18 391,30 BYN)
  doc(20095192, 'Альфа', 1250.0, 'Оплата по договору № 12 от 02.11.2026 за товары', '11.11.2026', { isFavorite: true }),
  doc(20095193, 'Бета', 3400.0, 'Оплата по счёту № 45 от 08.11.2026', '10.11.2026', { isFavorite: true }),
  doc(20095194, 'Альфа', 2100.3, 'Оплата по договору № 12 от 02.11.2026, аванс', '05.11.2026'),
  doc(20095195, 'Бета', 5991.0, 'Оплата по договору поставки № 7', '07.11.2026'),
  doc(20095196, 'Гамма', 4200.0, 'Оплата услуг по акту № 31', '12.11.2026'),
  doc(20095197, 'Гамма', 1450.0, 'Оплата по договору № 3 за услуги', '03.11.2026'),

  // Дополнение к данным (ТЗ, FR-5, «Рекомендация»): документы в других статусах,
  // чтобы прогноз можно было показать на фактах.
  doc(20095300, 'Бета', 3400.0, 'Оплата по договору поставки № 7', '28.11.2026', {
    status: 'ACCEPTED',
    execDate: undefined,
    dueDate: '05.12.2026',
  }),
  doc(20095301, 'Гамма', 1200.0, 'Аренда офиса за декабрь 2026', '28.11.2026', {
    status: 'READY',
    execDate: undefined,
    dueDate: '15.12.2026',
  }),
  doc(20095302, 'Альфа', 860.0, 'Оплата по договору № 12', '30.11.2026', {
    status: 'DRAFT',
    execDate: undefined,
  }),
];
