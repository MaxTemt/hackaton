/**
 * MOCK AI-агента. Имитирует то, что в бою делает Python + FastAPI бэкенд:
 * понимает запрос, «ходит в API», считает, возвращает структурированные сообщения.
 * Используется в mock-режиме (без бэкенда). В режиме бэкенда логику выполняет backend/, см. store/BackendStore.tsx.
 */
import {
  Account,
  AssistantContent,
  BankDocument,
  ChatAction,
  Counterparty,
  LastScenario,
  LogDraft,
  PaymentDraft,
  Trace,
} from '../types';
import { CONFIG } from '../config';
import { computeForecast } from '../domain/forecast';
import { formatDate, formatMoney, hashDraft, maskIban, parseDate, sleep } from '../utils/format';

export interface AgentCtx {
  documents: BankDocument[];
  accounts: Account[];
  counterparties: Counterparty[];
  lastScenario?: LastScenario;
  nextDraftId: number;
  simulateError: boolean;
  now: Date;
}

export interface AgentResult {
  messages: AssistantContent[];
  draft?: PaymentDraft;
  logs: LogDraft[];
  lastScenario?: LastScenario;
}

type Intent =
  | 'EXPLAIN'
  | 'FORECAST'
  | 'BALANCE'
  | 'REPEAT'
  | 'CREATE'
  | 'SEARCH'
  | 'COUNTERPARTIES'
  | 'OUT_OF_SCOPE';

const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/[−–—]/g, '-');
const EP = `/clients/${CONFIG.CLIENT_ID}`;
const MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const MONTH_STEMS: [string, number][] = [
  ['январ', 0], ['феврал', 1], ['март', 2], ['апрел', 3], ['мая', 4], ['май', 4], ['июн', 5],
  ['июл', 6], ['август', 7], ['сентябр', 8], ['октябр', 9], ['ноябр', 10], ['декабр', 11],
];

function detectIntent(t: string): Intent {
  if (/почему|как ты.*решил|объясни|на каком основании/.test(t)) return 'EXPLAIN';
  if (/хватит|прогноз|до конца месяца|достаточно ли/.test(t)) return 'FORECAST';
  if (/сколько.*(счет|денег|есть)|баланс|остаток на/.test(t)) return 'BALANCE';
  if (/повтор/.test(t)) return 'REPEAT';
  if (/переведи|заплати|оплати|создай|подготов|нов\S* платеж/.test(t)) return 'CREATE';
  if (/контрагент|справочник/.test(t) && !/платеж/.test(t)) return 'COUNTERPARTIES';
  if (/найд|покаж|поиск|последн|платеж|операци|(^|\s)а за /.test(t)) return 'SEARCH';
  return 'OUT_OF_SCOPE';
}

const findMonth = (t: string): number | null => MONTH_STEMS.find(([s]) => t.includes(s))?.[1] ?? null;
const matchCps = (t: string, dir: Counterparty[]) =>
  dir.filter((c) => t.includes(norm(c.name).replace(/^ооо\s+/, '')));
const mentionedName = (t: string) => t.match(/ооо\s+([a-zа-я0-9-]+)/)?.[1] ?? null;
const docDate = (d: BankDocument) => parseDate(d.execDate ?? d.docDate);
const isExecuted = (d: BankDocument) => d.status === 'EXECUTED';

function parseAmount(raw: string): number | null {
  const m = raw.replace(/[−–—]/g, '-').match(/-?\d+(?:[\s\u00A0]\d{3})*(?:[.,]\d+)?/);
  if (!m) return null;
  return Number(m[0].replace(/[\s\u00A0]/g, '').replace(',', '.'));
}

function mkTrace(p: Partial<Trace> & Pick<Trace, 'title' | 'endpoint'>, now: Date): Trace {
  return {
    status: 'ok',
    steps: [],
    facts: [],
    assumptions: [],
    gaps: [],
    asOf: formatDate(now),
    durationMs: 900 + Math.round(Math.random() * 900),
    ...p,
  };
}

const suggestionChips = (dir: Counterparty[]): ChatAction[] =>
  dir.map((c) => ({ kind: 'send', label: c.name, text: `Найди последний платёж ${c.name}` }));

/* ---------- общие ответы ---------- */

function notFound(name: string, ctx: AgentCtx, what: string): AgentResult {
  const trace = mkTrace(
    {
      title: 'Контрагент не найден',
      endpoint: `GET ${EP}/counterparties?name=${name}`,
      status: 'empty',
      steps: ['Поиск контрагента в справочнике'],
      facts: [`В справочнике клиента нет контрагента «${name}».`],
      gaps: ['Реквизиты этого контрагента получить неоткуда: я не подставляю данные, которых нет в API.'],
    },
    ctx.now,
  );
  return {
    messages: [
      {
        kind: 'notice',
        level: 'warning',
        title: 'Контрагент не найден',
        lines: [
          `«${name}» нет в справочнике, поэтому ${what} я не могу.`,
          `Доступные контрагенты: ${ctx.counterparties.map((c) => c.name).join(', ')}.`,
        ],
        actions: [...suggestionChips(ctx.counterparties), { kind: 'sources', label: 'Источники' }],
        trace,
      },
    ],
    logs: [
      { type: 'API_CALL', title: `GET ${EP}/counterparties?name=${name}`, status: 'ok' },
      { type: 'API_RESULT', title: 'Контрагент не найден в справочнике', status: 'warn' },
    ],
    lastScenario: undefined,
  };
}

function clarifyCounterparty(ctx: AgentCtx, question: string): AgentResult {
  return {
    messages: [{ kind: 'text', text: question, actions: suggestionChips(ctx.counterparties) }],
    logs: [{ type: 'CLARIFICATION_ASKED', title: 'Задан уточняющий вопрос: какой контрагент', status: 'warn' }],
  };
}

function apiError(ctx: AgentCtx, what: string, endpoint: string, code: number, retryText: string): AgentResult {
  const requestId = `req-${Math.random().toString(16).slice(2, 10)}`;
  const trace = mkTrace(
    {
      title: 'Ошибка банковского сервиса',
      endpoint,
      status: 'error',
      httpStatus: code,
      requestId,
      steps: ['Запрос к банковскому API', 'Сервис вернул ошибку'],
      facts: [`Сервис ответил ошибкой ${code}. Действие «${what}» не выполнено.`],
      gaps: ['Данные не получены, поэтому вывод по этому запросу сделать нельзя.'],
    },
    ctx.now,
  );
  return {
    messages: [
      {
        kind: 'notice',
        level: 'error',
        title: 'Банковский сервис временно недоступен',
        lines: [`Я не смог ${what}: банк не ответил.`, 'Ничего не отправлено и не изменено.'],
        actions: [
          { kind: 'send', label: 'Повторить', text: retryText },
          { kind: 'sources', label: 'Источники' },
        ],
        trace,
      },
    ],
    logs: [
      { type: 'API_CALL', title: endpoint, status: 'ok' },
      { type: 'API_ERROR', title: `Ошибка ${code} от банковского сервиса`, detail: `X-Request-ID: ${requestId}`, status: 'error' },
    ],
  };
}

/* ---------- сценарии ---------- */

function search(t: string, text: string, ctx: AgentCtx): AgentResult {
  const cps = matchCps(t, ctx.counterparties);
  const month = findMonth(t);
  const lastCp = ctx.lastScenario?.counterpartyId
    ? ctx.counterparties.find((c) => c.id === ctx.lastScenario?.counterpartyId)
    : undefined;
  const cp = cps[0] ?? (month !== null && /(^|\s)а за /.test(t) ? lastCp : undefined);
  const unknown = mentionedName(t);

  if (!cp && unknown && !cps.length) return notFound(unknown, ctx, 'искать платежи');
  if (!cp && month === null) {
    return clarifyCounterparty(
      ctx,
      'Уточните контрагента: чей платёж искать? Слово «поставщик» — не название, мне нужно имя из справочника.',
    );
  }

  const logs: LogDraft[] = [];
  if (cp) {
    logs.push({ type: 'API_CALL', title: `GET ${EP}/counterparties?name=${cp.name}`, status: 'ok' });
    logs.push({ type: 'API_RESULT', title: `Найден контрагент ${cp.name}, УНП ${cp.unp}`, status: 'ok' });
  }
  logs.push({ type: 'API_CALL', title: `GET ${EP}/documents`, status: 'ok' });

  let docs = ctx.documents.filter(isExecuted);
  if (cp) docs = docs.filter((d) => d.unp === cp.unp);
  if (month !== null) docs = docs.filter((d) => docDate(d).getMonth() === month);
  docs.sort((a, b) => docDate(b).getTime() - docDate(a).getTime());

  const period = month !== null ? `${MONTHS[month]} ${ctx.now.getFullYear()}` : 'всё время';
  const who = cp?.name ?? 'всем контрагентам';
  const scenario = (trace: Trace): LastScenario => ({ counterpartyId: cp?.id, trace });

  if (!docs.length) {
    const trace = mkTrace(
      {
        title: 'Поиск операций',
        endpoint: `GET ${EP}/documents`,
        status: 'empty',
        steps: ['Поиск контрагента в справочнике', 'Запрос документов клиента', 'Фильтрация по контрагенту и периоду'],
        facts: [`Исполненных документов по «${who}» за период «${period}» нет.`],
        gaps: ['В тестовых данных у клиента есть только документы за ноябрь 2026.'],
      },
      ctx.now,
    );
    logs.push({ type: 'API_RESULT', title: '0 документов найдено', status: 'warn' });
    return {
      messages: [
        {
          kind: 'notice',
          level: 'warning',
          title: 'Не удалось найти операции',
          lines: [`По запросу «${who}», период: ${period}, операций нет.`, 'Измените запрос или уточните контрагента.'],
          actions: [
            { kind: 'send', label: 'Показать за ноябрь', text: `Найди платежи ${cp?.name ?? ''} за ноябрь`.replace('  ', ' ') },
            { kind: 'navigate', label: 'Контрагенты', to: 'Counterparties' },
            { kind: 'focus', label: 'Изменить запрос' },
          ],
          trace,
        },
      ],
      logs,
      lastScenario: scenario(trace),
    };
  }

  const top = docs[0];
  logs.push({ type: 'API_RESULT', title: `${docs.length} док. найдено, последний № ${top.id}`, status: 'ok' });
  const trace = mkTrace(
    {
      title: 'Поиск операций',
      endpoint: `GET ${EP}/documents`,
      documentId: top.id,
      steps: [
        cp ? 'Поиск контрагента в справочнике' : 'Контрагент не указан: ищу по всем',
        'Запрос документов клиента',
        'Фильтрация по контрагенту и сортировка по дате исполнения (на стороне агента)',
        'Формирование ответа',
      ],
      facts: [
        cp ? `Контрагент: ${cp.name}, УНП ${cp.unp}.` : 'Фильтр по контрагенту не задан.',
        `Подходящих исполненных документов: ${docs.length}.`,
        `Последний: № ${top.id}, ${formatMoney(top.amount)}, ${formatDate(docDate(top))}.`,
      ],
      assumptions: [],
      gaps: [],
    },
    ctx.now,
  );
  const actions: ChatAction[] = [
    { kind: 'send', label: 'Подробнее', text: 'Почему ты так решил?' },
    ...(cp ? [{ kind: 'send', label: 'Найти похожие', text: `Покажи все платежи ${cp.name}` } as ChatAction] : []),
    { kind: 'sources', label: 'Источники' },
  ];

  if (t.includes('последн') || docs.length === 1) {
    return {
      messages: [
        {
          kind: 'operation',
          text: `Нашёл последний платёж${cp ? ` ${cp.name}` : ''}:`,
          document: top,
          actions,
          trace,
        },
      ],
      logs: [...logs, { type: 'PLAN_CREATED', title: 'Подготовлен ответ с карточкой операции', status: 'ok' }],
      lastScenario: scenario(trace),
    };
  }

  const lines = docs
    .slice(0, 6)
    .map((d) => `${formatDate(docDate(d))} · ${formatMoney(d.amount)} · ${d.counterparty}`)
    .join('\n');
  return {
    messages: [
      {
        kind: 'text',
        text: `Нашёл операций: ${docs.length} (период: ${period}).\n${lines}`,
        actions: [{ kind: 'sources', label: 'Источники' }],
        trace,
      },
    ],
    logs,
    lastScenario: scenario(trace),
  };
}

function buildDraft(
  ctx: AgentCtx,
  cp: Counterparty,
  amount: number,
  purpose: string,
  payerAccount: string,
  prevAccount?: string,
): PaymentDraft {
  const payerBalance = ctx.accounts.find((a) => a.number === payerAccount)?.balance ?? 0;
  const warnings: string[] = [];
  if (amount > payerBalance) {
    warnings.push(
      `На счёте ${maskIban(payerAccount)} ${formatMoney(payerBalance)}. Это меньше суммы платежа (${formatMoney(amount)}). Решение за вами.`,
    );
  }
  if (prevAccount && prevAccount !== cp.account) {
    warnings.push(
      `Счёт получателя взят из справочника (${maskIban(cp.account)}). В прошлом платеже был другой (${maskIban(prevAccount)}). Проверьте реквизиты.`,
    );
  }
  const base = {
    counterparty: cp.name,
    unp: cp.unp,
    account: cp.account,
    amount,
    purpose,
    payerAccount,
  };
  const id = ctx.nextDraftId;
  return {
    id,
    stage: 'AWAITING_CONFIRMATION',
    ...base,
    bankName: cp.bank,
    bic: cp.bic,
    payerBalance,
    urgency: 21,
    docDate: formatDate(ctx.now),
    docNumber: `2026${String(id).slice(-3)}`,
    hash: hashDraft(base),
    expiresAt: Date.now() + CONFIG.CONFIRM_TIMEOUT_SEC * 1000,
    warnings,
  };
}

function draftLogs(draft: PaymentDraft): LogDraft[] {
  return [
    { type: 'API_CALL', title: `GET /accounts/${maskIban(draft.payerAccount)}/balance`, status: 'ok' },
    { type: 'API_RESULT', title: `Баланс счёта: ${formatMoney(draft.payerBalance)}`, status: 'ok' },
    { type: 'DRAFT_CREATED', title: `POST ${EP}/documents → 201, id ${draft.id}`, status: 'ok' },
    { type: 'API_CALL', title: `PATCH ${EP}/documents/${draft.id} → 200, «Готов к подписанию»`, status: 'ok' },
    {
      type: 'CONFIRMATION_REQUESTED',
      title: 'Показана карточка подтверждения в чате',
      detail: `Черновик ${draft.id}, ${draft.hash}`,
      status: 'ok',
      extra: { draftId: draft.id, requisitesHash: draft.hash },
    },
  ];
}

function repeatPayment(t: string, ctx: AgentCtx): AgentResult {
  const cps = matchCps(t, ctx.counterparties);
  const unknown = mentionedName(t);
  if (!cps.length && unknown) return notFound(unknown, ctx, 'подготовить платёж');
  if (!cps.length) {
    return clarifyCounterparty(
      ctx,
      'Кому повторить платёж? Назовите контрагента из справочника: «поставщик» — не название, а я не угадываю получателя.',
    );
  }
  const cp = cps[0];
  const last = ctx.documents
    .filter((d) => isExecuted(d) && d.unp === cp.unp)
    .sort((a, b) => docDate(b).getTime() - docDate(a).getTime())[0];

  if (!last) {
    return {
      messages: [
        {
          kind: 'notice',
          level: 'warning',
          title: 'Нечего повторять',
          lines: [`Исполненных платежей ${cp.name} не нашёл.`, 'Можно создать новый платёж: укажите сумму.'],
          actions: [{ kind: 'focus', label: 'Изменить запрос' }],
        },
      ],
      logs: [{ type: 'API_RESULT', title: `0 документов по ${cp.name}`, status: 'warn' }],
    };
  }

  const amountInText = parseAmount(t.replace(/№\s*\d+/g, ''));
  const amount = amountInText && amountInText > 0 ? amountInText : last.amount;
  const draft = buildDraft(ctx, cp, amount, last.purpose, last.payerAccount, last.account);

  const trace = mkTrace(
    {
      title: 'Повтор платежа',
      endpoint: `POST ${EP}/documents`,
      documentId: last.id,
      steps: [
        'Найти контрагента в справочнике',
        'Получить документы клиента',
        'Выбрать последнюю исполненную операцию',
        'Проверить баланс счёта списания',
        'Создать черновик и заполнить реквизиты',
        'Показать карточку и ждать подтверждения',
      ],
      facts: [
        `Основание: платёж № ${last.id} от ${formatDate(docDate(last))}, ${formatMoney(last.amount)}.`,
        `Получатель: ${cp.name}, УНП ${cp.unp}; счёт взят из справочника.`,
        `Баланс счёта списания: ${formatMoney(draft.payerBalance)}.`,
        `Черновик № ${draft.id} создан, но НЕ отправлен.`,
      ],
      assumptions: ['Сумма и назначение повторяют прошлый платёж; вы можете их изменить.'],
      gaps: ['Правило нумерации документов не описано, номер присвоен автоматически.'],
    },
    ctx.now,
  );

  return {
    messages: [
      {
        kind: 'operation',
        text: `Нашёл платёж № ${last.id} от ${formatDate(docDate(last))}. Подготовил по нему черновик нового платежа.`,
        document: last,
        trace,
      },
      { kind: 'payment', draftId: draft.id, text: 'Черновик платежа подготовлен. Подтвердите отправку.', trace },
    ],
    draft,
    logs: [
      { type: 'API_CALL', title: `GET ${EP}/counterparties?name=${cp.name}`, status: 'ok' },
      { type: 'API_CALL', title: `GET ${EP}/documents`, status: 'ok' },
      { type: 'API_RESULT', title: `Выбран последний платёж № ${last.id}`, status: 'ok' },
      ...draftLogs(draft),
    ],
    lastScenario: { counterpartyId: cp.id, trace },
  };
}

function createPayment(t: string, text: string, ctx: AgentCtx): AgentResult {
  const cps = matchCps(t, ctx.counterparties);
  const unknown = mentionedName(t);
  const amount = parseAmount(text.replace(/ооо\s+\S+/gi, ''));

  if (!cps.length && unknown) return notFound(unknown, ctx, 'подготовить платёж');
  if (amount !== null && amount <= 0) {
    return {
      messages: [{ kind: 'text', text: 'Сумма должна быть больше нуля. Укажите корректную сумму, например 500,00 BYN.' }],
      logs: [{ type: 'CLARIFICATION_ASKED', title: 'Валидация: сумма ≤ 0, API не вызывался', status: 'warn' }],
    };
  }
  if (!cps.length && amount === null) {
    return {
      messages: [
        {
          kind: 'text',
          text: 'Укажите сумму и получателя: без этого я не смогу подготовить платёж. Например: «Заплати ООО Альфа 500 BYN».',
          actions: suggestionChips(ctx.counterparties).map((a) =>
            a.kind === 'send' ? { ...a, text: `Заплати ${a.label} ` } : a,
          ),
        },
      ],
      logs: [{ type: 'CLARIFICATION_ASKED', title: 'Не хватает суммы и получателя', status: 'warn' }],
    };
  }
  if (!cps.length) {
    return clarifyCounterparty(ctx, `Кому перевести ${formatMoney(amount as number)}? Выберите получателя из справочника.`);
  }
  if (amount === null) {
    return {
      messages: [{ kind: 'text', text: `Какую сумму перевести ${cps[0].name}? Укажите её в BYN.` }],
      logs: [{ type: 'CLARIFICATION_ASKED', title: 'Не хватает суммы', status: 'warn' }],
    };
  }

  const cp = cps[0];
  const prev = ctx.documents
    .filter((d) => isExecuted(d) && d.unp === cp.unp)
    .sort((a, b) => docDate(b).getTime() - docDate(a).getTime())[0];
  const purpose = prev?.purpose ?? 'Оплата по договору';
  const payer =
    ctx.accounts.find((a) => a.balance >= amount)?.number ?? ctx.accounts[0]?.number ?? prev?.payerAccount ?? '';
  const draft = buildDraft(ctx, cp, amount, purpose, payer, prev?.account);

  const trace = mkTrace(
    {
      title: 'Новый платёж',
      endpoint: `POST ${EP}/documents`,
      steps: ['Разобрать сумму и получателя', 'Проверить получателя в справочнике', 'Проверить баланс', 'Создать черновик', 'Запросить подтверждение'],
      facts: [
        `Получатель: ${cp.name}, УНП ${cp.unp}.`,
        `Сумма: ${formatMoney(amount)}.`,
        `Счёт списания: ${maskIban(payer)}, баланс ${formatMoney(draft.payerBalance)}.`,
      ],
      assumptions: prev ? [`Назначение взято из прошлого платежа № ${prev.id}.`] : ['Назначение подставлено по умолчанию.'],
      gaps: [],
    },
    ctx.now,
  );
  return {
    messages: [{ kind: 'payment', draftId: draft.id, text: 'Черновик платежа подготовлен. Подтвердите отправку.', trace }],
    draft,
    logs: [
      { type: 'API_CALL', title: `GET ${EP}/counterparties?name=${cp.name}`, status: 'ok' },
      ...draftLogs(draft),
    ],
    lastScenario: { counterpartyId: cp.id, trace },
  };
}

function balance(ctx: AgentCtx): AgentResult {
  const total = ctx.accounts.reduce((s, a) => s + a.balance, 0);
  const trace = mkTrace(
    {
      title: 'Баланс счетов',
      endpoint: `GET /accounts/{accountNumber}/balance`,
      steps: ['Получить карточку клиента и список счетов', 'Запросить баланс каждого счёта', 'Сложить остатки (кодом)'],
      facts: ctx.accounts.map((a) => `Счёт ${maskIban(a.number)}: ${formatMoney(a.balance)}.`),
      assumptions: ['Валюта всех счетов — BYN (допущение A3 из ТЗ).'],
    },
    ctx.now,
  );
  return {
    messages: [
      {
        kind: 'text',
        text: `Всего на счетах ${formatMoney(total)}.\n${ctx.accounts.map((a) => `${maskIban(a.number)} · ${formatMoney(a.balance)}`).join('\n')}`,
        actions: [
          { kind: 'send', label: 'Хватит до конца месяца?', text: 'Хватит ли денег до конца месяца?' },
          { kind: 'sources', label: 'Источники' },
        ],
        trace,
      },
    ],
    logs: [
      { type: 'API_CALL', title: `GET ${EP}`, status: 'ok' },
      ...ctx.accounts.map((a): LogDraft => ({ type: 'API_CALL', title: `GET /accounts/${maskIban(a.number)}/balance → ${formatMoney(a.balance)}`, status: 'ok' })),
    ],
    lastScenario: { trace },
  };
}

function forecast(ctx: AgentCtx): AgentResult {
  const f = computeForecast(ctx.documents, ctx.accounts, ctx.now);
  const trace = mkTrace(
    {
      title: 'Прогноз остатка',
      endpoint: `GET /accounts/{accountNumber}/balance + GET ${EP}/documents`,
      steps: ['Получить балансы всех счетов', 'Получить документы в статусах «Готов к подписанию» и «Принят банком»', 'Посчитать остаток кодом'],
      facts: [
        `Баланс: ${formatMoney(f.balance)}.`,
        ...f.upcoming.map((u) => `Списание до ${f.horizon}: ${formatMoney(u.amount)}, ${u.counterparty}, документ № ${u.docId}, ${u.date}.`),
        `Известные списания: ${formatMoney(f.upcomingTotal)}.`,
        `Остаток: ${formatMoney(f.remaining)}.`,
        ...(f.drafts.length ? [`Черновики (не учтены): ${f.drafts.map((d) => `№ ${d.docId} на ${formatMoney(d.amount)}`).join(', ')}.`] : []),
      ],
      assumptions: f.assumptions,
      gaps: f.gaps,
    },
    ctx.now,
  );
  const head = f.enough ? 'Хватит.' : 'Не хватит.';
  return {
    messages: [
      {
        kind: 'forecast',
        text: `${head} Баланс ${formatMoney(f.balance)}, известные списания до ${f.horizon}: ${formatMoney(f.upcomingTotal)}. Остаток ${formatMoney(f.remaining)}.`,
        forecast: f,
        actions: [
          { kind: 'navigate', label: 'Подробнее', to: 'Forecast' },
          { kind: 'send', label: 'Почему так?', text: 'Почему ты так решил?' },
          { kind: 'sources', label: 'Источники' },
        ],
        trace,
      },
    ],
    logs: [
      ...ctx.accounts.map((a): LogDraft => ({ type: 'API_CALL', title: `GET /accounts/${maskIban(a.number)}/balance`, status: 'ok' })),
      { type: 'API_CALL', title: `GET ${EP}/documents`, status: 'ok' },
      { type: 'API_RESULT', title: `Остаток на ${f.horizon}: ${formatMoney(f.remaining)}`, status: f.enough ? 'ok' : 'warn' },
    ],
    lastScenario: { trace },
  };
}

function counterparties(ctx: AgentCtx): AgentResult {
  return {
    messages: [
      {
        kind: 'text',
        text: `Контрагентов в справочнике: ${ctx.counterparties.length}.\n${ctx.counterparties.map((c) => `${c.name} · УНП ${c.unp}`).join('\n')}`,
        actions: [{ kind: 'navigate', label: 'Открыть справочник', to: 'Counterparties' }],
      },
    ],
    logs: [{ type: 'API_CALL', title: `GET ${EP}/counterparties`, status: 'ok' }],
  };
}

function explain(ctx: AgentCtx): AgentResult {
  if (!ctx.lastScenario) {
    return {
      messages: [{ kind: 'text', text: 'Пока нечего объяснять: я ещё ничего не делал. Задайте задачу, и я покажу, как её решил.' }],
      logs: [],
    };
  }
  return {
    messages: [{ kind: 'explain', trace: ctx.lastScenario.trace, actions: [{ kind: 'sources', label: 'Источники' }] }],
    logs: [{ type: 'EXPLANATION_GIVEN', title: `Объяснён сценарий «${ctx.lastScenario.trace.title}»`, status: 'ok' }],
  };
}

function outOfScope(): AgentResult {
  return {
    messages: [
      {
        kind: 'text',
        text: 'С этим я помочь не могу. Зато умею:\n• найти платёж по контрагенту;\n• повторить платёж с вашим подтверждением;\n• показать баланс;\n• прикинуть, хватит ли денег до конца месяца.',
        actions: [
          { kind: 'send', label: 'Найди платёж ООО Альфа', text: 'Найди последний платёж ООО Альфа' },
          { kind: 'send', label: 'Хватит денег до конца месяца?', text: 'Хватит ли денег до конца месяца?' },
        ],
      },
    ],
    logs: [],
  };
}

/* ---------- точка входа ---------- */

export async function runAgent(text: string, ctx: AgentCtx): Promise<AgentResult> {
  const t = norm(text);
  let intent = detectIntent(t);
  // «а за октябрь?» продолжает прошлый поиск
  if (intent === 'OUT_OF_SCOPE' && ctx.lastScenario?.counterpartyId && findMonth(t) !== null) intent = 'SEARCH';

  await sleep(700 + Math.random() * 600);

  const intentLog: LogDraft = { type: 'INTENT_DETECTED', title: `Определено намерение: ${intent}`, status: 'ok' };

  if (ctx.simulateError) {
    if (intent === 'BALANCE' || intent === 'FORECAST') {
      const r = apiError(ctx, 'получить баланс', '/accounts/{accountNumber}/balance', 502, text);
      return { ...r, logs: [intentLog, ...r.logs] };
    }
    if (intent === 'SEARCH' || intent === 'REPEAT' || intent === 'CREATE') {
      const what = intent === 'SEARCH' ? 'найти платёж' : 'подготовить платёж';
      const r = apiError(ctx, what, `GET ${EP}/documents`, 500, text);
      return { ...r, logs: [intentLog, ...r.logs] };
    }
  }

  let r: AgentResult;
  switch (intent) {
    case 'EXPLAIN': r = explain(ctx); break;
    case 'FORECAST': r = forecast(ctx); break;
    case 'BALANCE': r = balance(ctx); break;
    case 'REPEAT': r = repeatPayment(t, ctx); break;
    case 'CREATE': r = createPayment(t, text, ctx); break;
    case 'SEARCH': r = search(t, text, ctx); break;
    case 'COUNTERPARTIES': r = counterparties(ctx); break;
    default: r = outOfScope();
  }
  return { ...r, logs: [intentLog, ...r.logs] };
}

/** Закрытый список ответов из FR-4: только эти слова запускают отправку */
export function classifyAnswer(raw: string): 'yes' | 'no' | 'ambiguous' | 'other' {
  const t = norm(raw).trim().replace(/[.!\s]+$/g, '');
  if (['да', 'подтверждаю', 'отправляй'].includes(t)) return 'yes';
  if (['нет', 'отмена', 'отменить', 'не надо', 'стоп', 'отмени'].includes(t)) return 'no';
  if (['ок', 'окей', 'ok', 'наверное', 'угу', 'ага', 'ладно', 'давай', 'можно'].includes(t)) return 'ambiguous';
  if (!/[a-zа-я0-9]/.test(t)) return 'ambiguous'; // эмодзи и знаки
  return 'other';
}
