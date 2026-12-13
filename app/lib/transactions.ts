export const FINANCE_CURRENCIES = ["TWD", "USD", "JPY"] as const;
export type FinanceCurrency = (typeof FINANCE_CURRENCIES)[number];
export const FINANCE_CURRENCY_LABELS = { TWD: "台幣 TWD", USD: "美金 USD", JPY: "日圓 JPY" };
export const FINANCE_CURRENCY_SYMBOLS = { TWD: "NT$", USD: "US$", JPY: "¥" };

export function isFinanceCurrency(value: unknown): value is FinanceCurrency {
  return FINANCE_CURRENCIES.some((currency) => value === currency);
}

export function normalizeFinanceCurrency(value: unknown): FinanceCurrency {
  const code = String(value ?? "").trim().toUpperCase();
  return isFinanceCurrency(code) ? code : "TWD";
}

export function formatFinanceMoney(value: number, currency: FinanceCurrency = "TWD") {
  return new Intl.NumberFormat("zh-TW", {
    style: "currency",
    currency,
    maximumFractionDigits: currency === "USD" ? 2 : 0,
  }).format(value);
}

export function sumAmountsByCurrency(
  rows: readonly { amount: number; currency?: unknown }[],
  currency: FinanceCurrency,
) {
  return rows.reduce(
    (sum, item) =>
      sum + (normalizeFinanceCurrency(item.currency) === currency && Number.isFinite(item.amount) ? item.amount : 0),
    0,
  );
}

export type TransactionDisplayFields = {
  itemName?: unknown;
  type?: unknown;
  sourceType?: unknown;
  recurringId?: unknown;
  note?: unknown;
  memo?: unknown;
  category?: unknown;
};

export type Transaction = {
  id: string;
  date: string;
  transactionDate?: string;
  type: string;
  category: string;
  categoryId?: string;
  itemName?: string;
  amount: number;
  currency?: FinanceCurrency;
  note: string;
  memo?: string;
  account?: string;
  sourceType?: string;
  recurringId?: string | null;
  expenseType?: string | null;
  createdAt?: string;
};

export function getTransactionDisplayName(
  transaction: TransactionDisplayFields,
) {
  const customName = String(transaction.itemName ?? "").trim();
  if (customName) return customName;
  // Older automatic entries used the note as their generated rule label.
  if (transaction.sourceType === "recurring" || transaction.recurringId) {
    const legacyLabel = getTransactionNote(transaction);
    if (legacyLabel) return legacyLabel;
  }
  return String(transaction.category ?? "").trim() ||
    (transaction.type === "transfer" ? "轉帳" : "未分類");
}

export function getTransactionNote(transaction: TransactionDisplayFields) {
  return String(transaction.note ?? "").trim() || String(transaction.memo ?? "").trim();
}

export function parseTransactionDate(value: string) {
  if (!value) {
    return null;
  }

  const dateOnlyMatch = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);

  if (dateOnlyMatch) {
    const [, year, month, day] = dateOnlyMatch;

    return new Date(Number(year), Number(month) - 1, Number(day));
  }

  const parsed = new Date(value);

  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return parsed;
}

export function formatTransactionDate(date: string) {
  const parsed = parseTransactionDate(date);

  if (!parsed) {
    return date;
  }

  return new Intl.DateTimeFormat("zh-TW", {
    month: "long",
    day: "numeric",
  }).format(parsed);
}

export function isIncomeTransaction(transaction: Pick<Transaction, "type">) {
  const type = transaction.type.trim();

  return type === "收入" || type === "income";
}

export function isExpenseTransaction(transaction: Pick<Transaction, "type">) {
  const type = transaction.type.trim();

  return type === "支出" || type === "expense" || type === "outcome";
}

export function isRecurringExpenseTransaction(
  transaction: Pick<Transaction, "sourceType" | "type">,
) {
  return (
    isExpenseTransaction(transaction) && transaction.sourceType === "recurring"
  );
}

export function normalizeTransaction(
  transaction: Record<string, unknown>,
  index: number,
): Transaction {
  const date = String(transaction.date ?? transaction.transactionDate ?? "");

  return {
    id: String(transaction.id ?? `sheet-tx-${index}`),
    date,
    transactionDate:
      transaction.transactionDate === undefined
        ? undefined
        : String(transaction.transactionDate),
    type: String(transaction.type ?? "").trim(),
    category: String(transaction.category ?? ""),
    categoryId:
      transaction.categoryId === undefined
        ? undefined
        : String(transaction.categoryId),
    amount: Number(transaction.amount ?? 0),
    currency: normalizeFinanceCurrency(transaction.currency),
    itemName: String(transaction.itemName ?? ""),
    note: String(transaction.note ?? ""),
    memo:
      transaction.memo === undefined ? undefined : String(transaction.memo),
    account:
      transaction.account === undefined
        ? undefined
        : String(transaction.account),
    sourceType:
      transaction.sourceType === undefined
        ? undefined
        : String(transaction.sourceType),
    recurringId:
      transaction.recurringId === undefined || transaction.recurringId === null
        ? null
        : String(transaction.recurringId),
    expenseType:
      transaction.expenseType === undefined || transaction.expenseType === null
        ? null
        : String(transaction.expenseType),
    createdAt:
      transaction.createdAt === undefined
        ? undefined
        : String(transaction.createdAt),
  };
}

export function isTransactionInDateRange(
  transaction: Pick<Transaction, "date">,
  range: { start: Date; end: Date },
) {
  const date = parseTransactionDate(transaction.date);

  return date !== null && date >= range.start && date < range.end;
}
