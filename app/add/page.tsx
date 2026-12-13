"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCategories } from "../categories-context";
import { formatCategoryLabel } from "../lib/categories";
import { createTransaction, getTransactions } from "../lib/googleSheets";
import { FINANCE_CURRENCIES, FINANCE_CURRENCY_LABELS, FINANCE_CURRENCY_SYMBOLS, formatFinanceMoney, getTransactionDisplayName, getTransactionNote, normalizeFinanceCurrency, type FinanceCurrency } from "../lib/transactions";
import CalculatorModal from "../ui/calculator-modal";

type EntryType = "收入" | "支出";

type Entry = {
  id: string;
  createdAt?: string;
  date: string;
  type: EntryType;
  category: string;
  amount: number;
  currency: FinanceCurrency;
  itemName?: string;
  note: string;
  sourceType?: string;
  recurringId?: string;
  memo?: string;
};

function today() {
  return new Date().toISOString().slice(0, 10);
}

function normalizeEntry(transaction: Record<string, unknown>, index: number): Entry {
  return {
    id: String(transaction.id ?? `sheet-tx-${index}`),
    createdAt:
      transaction.createdAt === undefined
        ? undefined
        : String(transaction.createdAt),
    date: String(transaction.date ?? ""),
    type:
      transaction.type === "收入" || transaction.type === "income"
        ? "收入"
        : "支出",
    category: String(transaction.category ?? ""),
    amount: Number(transaction.amount ?? 0),
    currency: normalizeFinanceCurrency(transaction.currency),
    itemName: String(transaction.itemName ?? ""),
    sourceType: String(transaction.sourceType ?? ""),
    recurringId: String(transaction.recurringId ?? ""),
    note: String(transaction.note ?? ""),
    memo:
      transaction.memo === undefined ? undefined : String(transaction.memo),
  };
}

function sortEntriesByCreatedAt(entries: Entry[]) {
  return [...entries].sort((a, b) =>
    (b.createdAt || b.date).localeCompare(a.createdAt || a.date),
  );
}

function BackIcon() {
  return (
    <svg
      aria-hidden="true"
      className="h-5 w-5"
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth="1.9"
    >
      <path strokeLinecap="round" strokeLinejoin="round" d="M15 5 8 12l7 7" />
    </svg>
  );
}

export default function AddRecordPage() {
  const router = useRouter();
  const {
    categories,
    categoriesReady,
    categoriesError,
    isLoadingCategories,
  } = useCategories();
  const expenseCategories = useMemo(
    () => categories.filter((item) => item.type === "expense"),
    [categories],
  );
  const incomeCategories = useMemo(
    () => categories.filter((item) => item.type === "income"),
    [categories],
  );
  const [entryType, setEntryType] = useState<EntryType>("支出");
  const [date, setDate] = useState(today);
  const [category, setCategory] = useState("");
  const [necessity, setNecessity] = useState<"必要" | "非必要">("必要");
  const [currency, setCurrency] = useState<FinanceCurrency>("TWD");
  const [amount, setAmount] = useState("");
  const [calculatorOpen, setCalculatorOpen] = useState(false);
  const [note, setNote] = useState("");
  const [itemName, setItemName] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [entries, setEntries] = useState<Entry[]>([]);

  async function loadRecentEntries() {
    const sheetTransactions = await getTransactions<Record<string, unknown>>();

    return sortEntriesByCreatedAt(
      sheetTransactions.map((transaction, index) =>
        normalizeEntry(transaction, index),
      ),
    ).slice(0, 5);
  }

  async function fetchRecentEntries() {
    setEntries(await loadRecentEntries());
  }

  useEffect(() => {
    let isMounted = true;

    loadRecentEntries()
      .then((recentEntries) => {
        if (isMounted) {
          setEntries(recentEntries);
        }
      })
      .catch(() => {
        if (isMounted) {
          setEntries([]);
        }
      });

    return () => {
      isMounted = false;
    };
  }, []);

  const categoryOptions = useMemo(
    () => (entryType === "收入" ? incomeCategories : expenseCategories),
    [entryType, expenseCategories, incomeCategories],
  );

  const selectedCategory = categoryOptions.some((item) => item.name === category)
    ? category
    : categoriesReady
      ? categoryOptions[0]?.name ?? ""
      : "";
  const recentEntries = entries.slice(0, 5);
  const canSubmit =
    categoriesReady &&
    Number(amount) > 0 &&
    (currency !== "JPY" || Number.isSafeInteger(Number(amount))) &&
    selectedCategory.trim().length > 0;

  function handleTypeChange(type: EntryType) {
    setEntryType(type);
    setCategory("");
    if (type === "支出") {
      setNecessity("必要");
    }
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!canSubmit || isSubmitting) {
      return;
    }

    const isExpense = entryType === "支出";
    const nextEntry = {
      id: `tx-${Date.now()}`,
      createdAt: new Date().toISOString(),
      date,
      type: entryType,
      expenseType: "",
      necessity: isExpense ? necessity : "",
      category: selectedCategory,
      amount: Number(amount),
      currency,
      itemName: itemName?.trim() || selectedCategory,
      note: note.trim(),
      sourceType: "manual",
      recurringId: "",
    };

    setIsSubmitting(true);
    setStatusMessage("");

    try {
      await createTransaction(nextEntry);
      await fetchRecentEntries();
      setAmount("");
      setNote("");
      setItemName(null);
      setStatusMessage("新增成功");
      router.push("/");
    } catch {
      setStatusMessage("新增失敗，請稍後再試");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="min-h-screen overflow-x-hidden bg-[#f6f7fb] text-slate-950">
      <div className="fixed inset-0 -z-10 bg-[radial-gradient(circle_at_0%_0%,#dbeafe_0,transparent_34%),radial-gradient(circle_at_100%_0%,#fce7f3_0,transparent_28%),linear-gradient(180deg,#fbfcff_0%,#eef2ff_100%)]" />

      <section className="mx-auto flex w-full max-w-xl flex-col gap-5 px-4 pb-[calc(8rem+env(safe-area-inset-bottom))] pt-5 sm:px-6">
        <header className="flex items-center justify-between gap-4">
          <Link
            href="/"
            className="grid h-11 w-11 place-items-center rounded-full bg-white/80 text-slate-700 shadow-sm shadow-slate-200 backdrop-blur-xl transition hover:bg-white"
            aria-label="返回總覽"
          >
            <BackIcon />
          </Link>
          <div className="text-center">
            <p className="text-sm font-medium text-slate-500">新增一筆</p>
            <h1 className="text-2xl font-semibold tracking-normal">記帳</h1>
          </div>
          <div className="h-11 w-11" />
        </header>

        <form id="add-record-form" onSubmit={handleSubmit} className="grid gap-4">
          {statusMessage ? (
            <p
              className={`rounded-[22px] px-4 py-3 text-sm font-medium ${
                statusMessage === "新增成功"
                  ? "bg-emerald-50 text-emerald-600"
                  : "bg-rose-50 text-rose-600"
              }`}
            >
              {statusMessage}
            </p>
          ) : null}

          <section className="rounded-[32px] border border-white/75 bg-white/80 p-5 shadow-sm shadow-slate-200/80 backdrop-blur-xl">
            <div className="grid grid-cols-2 rounded-full bg-slate-100 p-1">
              {(["支出", "收入"] as const).map((type) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => handleTypeChange(type)}
                  className={`h-11 rounded-full text-sm font-semibold transition ${
                    entryType === type
                      ? type === "收入"
                        ? "bg-emerald-500 text-white shadow-lg shadow-emerald-100"
                        : "bg-slate-950 text-white shadow-lg shadow-slate-200"
                      : "text-slate-500"
                  }`}
                >
                  {type}
                </button>
              ))}
            </div>

            <label className="mt-5 grid gap-2 text-sm font-medium text-slate-500">
              幣別
              <select value={currency} onChange={(event) => setCurrency(normalizeFinanceCurrency(event.target.value))}
                className="h-11 rounded-2xl bg-slate-50 px-3 text-base text-slate-950">
                {FINANCE_CURRENCIES.map((code) => <option key={code} value={code}>{FINANCE_CURRENCY_LABELS[code]}</option>)}
              </select>
              {currency === "JPY" && <span className="text-xs">日圓請輸入整數，不會換算成台幣。</span>}
            </label>

            <label className="mt-6 block">
              <span className="text-sm font-medium text-slate-500">金額</span>
              <div className="mt-2 flex items-center rounded-[24px] bg-slate-50 px-4 py-4">
                <span className="mr-2 text-2xl font-semibold text-slate-400">
                  {FINANCE_CURRENCY_SYMBOLS[currency]}
                </span>
                <input
                  type="text"
                  inputMode="none"
                  readOnly
                  value={amount}
                  onClick={() => setCalculatorOpen(true)}
                  placeholder="0"
                  aria-label="開啟金額計算機"
                  className="min-w-0 flex-1 cursor-pointer bg-transparent text-right text-5xl font-semibold tracking-normal text-slate-950 outline-none placeholder:text-slate-300"
                />
              </div>
            </label>
          </section>

          <section className="grid gap-3 rounded-[32px] border border-white/75 bg-white/80 p-5 shadow-sm shadow-slate-200/80 backdrop-blur-xl">
            <label className="grid gap-2">
              <span className="text-sm font-medium text-slate-500">日期</span>
              <input
                type="date"
                value={date}
                onChange={(event) => setDate(event.target.value)}
                className="h-13 rounded-[22px] border border-transparent bg-slate-50 px-4 text-base font-medium text-slate-950 outline-none transition focus:border-slate-200 focus:bg-white"
              />
            </label>

            <label className="grid gap-2">
              <span className="text-sm font-medium text-slate-500">分類</span>
              <select
                value={selectedCategory}
                onChange={(event) => setCategory(event.target.value)}
                disabled={!categoriesReady}
                className="h-13 rounded-[22px] border border-transparent bg-slate-50 px-4 text-base font-medium text-slate-950 outline-none transition focus:border-slate-200 focus:bg-white"
              >
                {!categoriesReady ? (
                  <option value="">
                    {categoriesError
                      ? "分類載入失敗"
                      : isLoadingCategories
                        ? "載入分類中..."
                        : "沒有可用分類"}
                  </option>
                ) : null}
                {categoryOptions.map((item, index) => (
                  <option key={`${item.id}-${index}`} value={item.name}>
                    {formatCategoryLabel(item)}
                  </option>
                ))}
              </select>
              {categoriesError && !isLoadingCategories ? (
                <span className="text-sm font-medium text-rose-600">
                  分類載入失敗，請稍後再試。
                </span>
              ) : null}
            </label>

            {entryType === "支出" ? (
              <div className="grid gap-2">
                <span className="text-sm font-medium text-slate-500">
                  必要性
                </span>
                <div className="grid grid-cols-2 rounded-full bg-slate-100 p-1">
                  {(["必要", "非必要"] as const).map((item, index) => (
                    <button
                      key={`${item}-${index}`}
                      type="button"
                      onClick={() => setNecessity(item)}
                      className={`h-11 rounded-full text-sm font-semibold transition ${
                        necessity === item
                          ? "bg-slate-950 text-white shadow-lg shadow-slate-200"
                          : "text-slate-500"
                      }`}
                    >
                      {item}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            <label className="grid gap-2">
              <span className="text-sm font-medium text-slate-500">項目名稱</span>
              <input
                value={itemName ?? selectedCategory}
                onChange={(event) => setItemName(event.target.value)}
                onBlur={() => { if (!itemName?.trim()) setItemName(null); }}
                placeholder={selectedCategory || "預設為分類名稱"}
                className="h-12 rounded-[20px] bg-slate-50 px-4 text-base font-medium outline-none focus:bg-white focus:ring-2 focus:ring-slate-200"
              />
            </label>
            <label className="grid gap-2">
              <span className="text-sm font-medium text-slate-500">備註</span>
              <input
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="例如：午餐、房租、保母補助"
                className="h-13 rounded-[22px] border border-transparent bg-slate-50 px-4 text-base font-medium text-slate-950 outline-none transition placeholder:text-slate-300 focus:border-slate-200 focus:bg-white"
              />
            </label>

            <button
              type="submit"
              disabled={!canSubmit || isSubmitting}
              className="mt-2 flex h-14 w-full items-center justify-center rounded-full bg-slate-950 text-base font-semibold text-white shadow-lg shadow-slate-300/80 transition active:scale-[0.99] disabled:bg-slate-300 disabled:shadow-none"
            >
              {isSubmitting ? "儲存中..." : "新增紀錄"}
            </button>
          </section>
        </form>

        <section className="rounded-[32px] border border-white/75 bg-white/80 p-5 shadow-sm shadow-slate-200/80 backdrop-blur-xl">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="mt-1 text-xl font-semibold tracking-normal">
                最近新增
              </h2>
            </div>
            <span className="rounded-full bg-slate-100 px-3 py-1 text-sm font-medium text-slate-600">
              {entries.length} 筆
            </span>
          </div>

          <div className="mt-4 divide-y divide-slate-100">
            {recentEntries.map((item, index) => {
              const isIncome = item.type === "收入";

              return (
                <div
                  key={`${item.date}-${item.id}-${index}`}
                  className="flex items-center justify-between gap-4 py-4"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-950">
                      {getTransactionDisplayName(item)}
                    </p>
                    <p className="mt-1 truncate text-xs font-medium text-slate-400">
                      {item.date} · {item.category}
                    </p>
                    {getTransactionNote(item) && getTransactionNote(item) !== getTransactionDisplayName(item) && (
                      <p className="mt-1 break-words text-xs text-slate-500">{getTransactionNote(item)}</p>
                    )}
                  </div>
                  <p
                    className={`shrink-0 text-sm font-semibold ${
                      isIncome ? "text-emerald-600" : "text-slate-950"
                    }`}
                  >
                    {isIncome ? "+" : "-"}
                    {formatFinanceMoney(item.amount, item.currency)}
                  </p>
                </div>
              );
            })}
          </div>
        </section>
      </section>

      {calculatorOpen ? (
        <CalculatorModal
          initialValue={amount}
          onClose={() => setCalculatorOpen(false)}
          onConfirm={(value) => {
            setAmount(value);
            setCalculatorOpen(false);
          }}
        />
      ) : null}

    </main>
  );
}
