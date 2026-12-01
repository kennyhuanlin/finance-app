import { requireFinanceAccess } from "../../../lib/apiAccess";
import { NextRequest, NextResponse } from "next/server";
import {
  appendWorksheetRow,
  deleteWorksheetRow,
  ensureWorksheetExists,
  GoogleSheetsApiError,
  hasServiceAccountConfig,
  readWorksheetCachedWithRetry,
  type SupportedSheet,
  updateWorksheetRow,
} from "../../../lib/googleSheetsServer";
import { nextRunDateForActivation, validateRecurringRule } from "../../../lib/recurringDates";
import { isFinanceCurrency } from "../../../lib/transactions";
import { normalizeBoolean } from "../../../lib/boolean";
import {
  refreshCashAccounts,
  refreshInvestmentPositions,
} from "../../../lib/investmentSyncServer";

const RESOURCE_CONFIG = {
  transactions: { resource: "transactions", sheetName: "transactions" },
  categories: { resource: "categories", sheetName: "categories" },
  recurring: { resource: "recurring", sheetName: "recurring_rules" },
  "investment-trades": {
    resource: "investment-trades",
    sheetName: "investment_trades",
  },
  "investment-positions": {
    resource: "investment-positions",
    sheetName: "investment_positions",
  },
  "fx-records": { resource: "fx-records", sheetName: "fx_records" },
  "dividend-records": {
    resource: "dividend-records",
    sheetName: "dividend_records",
  },
  "cash-accounts": { resource: "cash-accounts", sheetName: "cash_accounts" },
  "cash-ledger": { resource: "cash-ledger", sheetName: "cash_ledger" },
} as const satisfies Record<
  string,
  { resource: string; sheetName: SupportedSheet }
>;

type Resource = keyof typeof RESOURCE_CONFIG;
type Context = { params: Promise<{ resource: string }> };

function getSheet(resource: string) {
  if (!Object.prototype.hasOwnProperty.call(RESOURCE_CONFIG, resource)) {
    throw new ApiError(`Unsupported Google Sheets resource: ${resource}`, 404);
  }
  return RESOURCE_CONFIG[resource as Resource].sheetName;
}

class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function requestBody(request: NextRequest) {
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { throw new ApiError("Invalid JSON body", 400); }
  if (!body || Array.isArray(body) || typeof body !== "object") throw new ApiError("Expected a JSON object", 400);
  delete body.sheet;
  delete body.action;
  return body;
}

function requireId(body: Record<string, unknown>) {
  const id = String(body.id ?? "").trim();
  if (!id) {
    throw new ApiError("Missing record id", 400);
  }
  return id;
}

function normalizeResourceBody(
  sheet: SupportedSheet,
  body: Record<string, unknown>,
) {
  if (
    (sheet === "transactions" || sheet === "recurring_rules") &&
    Object.prototype.hasOwnProperty.call(body, "currency") &&
    (sheet === "transactions" ? !isFinanceCurrency(body.currency) : !["TWD", "USD"].includes(String(body.currency)))
  ) {
    throw new ApiError(sheet === "transactions" ? "幣別只能選擇 TWD、USD 或 JPY" : "固定收支幣別只能選擇 TWD 或 USD", 400);
  }
  if (sheet === "transactions" && body.currency === "JPY" && Object.hasOwn(body, "amount") &&
    (!Number.isSafeInteger(Number(body.amount)) || Number(body.amount) <= 0)) {
    throw new ApiError("日圓金額請輸入大於 0 的整數", 400);
  }
  if (
    sheet === "recurring_rules" &&
    Object.prototype.hasOwnProperty.call(body, "enabled")
  ) {
    return { ...body, enabled: normalizeBoolean(body.enabled, true) };
  }
  return body;
}

function appsScriptUrl() {
  const url = process.env.GOOGLE_SCRIPT_URL;
  if (!url) {
    throw new ApiError(
      "Service Account credentials are missing and GOOGLE_SCRIPT_URL fallback is not configured",
      500,
    );
  }
  return url;
}

async function appsScriptFallback(
  method: "GET" | "POST" | "PUT" | "DELETE",
  sheet: SupportedSheet,
  body?: Record<string, unknown>,
) {
  const url = appsScriptUrl();
  const token = process.env.GOOGLE_SCRIPT_API_TOKEN;
  if (!token || token.length < 32) throw new ApiError("Apps Script fallback protection is not configured", 503);
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, sheet, token,
      action: method === "GET" ? "read" : method === "POST" ? "create" : method === "PUT" ? "update" : "delete" }),
    cache: "no-store",
  });
  const text = await response.text();
  const parsed = (() => {
    try {
      return JSON.parse(text) as { error?: string; success?: boolean; message?: string };
    } catch {
      return null;
    }
  })();
  if (!parsed) throw new ApiError("Apps Script returned an invalid response", 502);
  const fallbackError = parsed?.error ??
    (parsed?.success === false ? parsed.message ?? "Apps Script request failed" : "");
  const status = fallbackError
    ? fallbackError.toLowerCase().includes("not found")
      ? 404
      : 502
    : response.status;
  return new NextResponse(text, {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function shouldUseAppsScriptFallback() {
  return !hasServiceAccountConfig();
}

async function readSheetWithRetry(sheet: SupportedSheet) {
  return readWorksheetCachedWithRetry(sheet);
}

function errorResponse(
  error: unknown,
  resource: string,
  sheetName: string,
  id = "",
) {
  const range = sheetName ? `${sheetName}!A:Z` : "";
  const errorMessage =
    error instanceof Error ? error.message : "Google Sheets request failed";
  const responseData =
    error instanceof GoogleSheetsApiError ? error.responseData : undefined;
  const status =
    error instanceof ApiError
      ? error.status
      : error instanceof GoogleSheetsApiError
        ? error.status
        : errorMessage.includes("was not found")
          ? 404
        : 500;

  console.error("Google Sheets API route failed", {
    resource,
    sheetName,
    id,
    range,
    message: errorMessage,
    responseData,
  });

  return NextResponse.json(
    { error: errorMessage, resource, sheetName, id, status, range },
    { status },
  );
}

export async function GET(request: NextRequest, context: Context) {
  const denied = requireFinanceAccess(request);
  if (denied) return denied;
  const { resource } = await context.params;
  let sheetName = "";
  try {
    const sheet = getSheet(resource);
    sheetName = sheet;
    if (shouldUseAppsScriptFallback()) {
      return appsScriptFallback("GET", sheet);
    }
    return NextResponse.json(await readSheetWithRetry(sheet));
  } catch (error) {
    return errorResponse(error, resource, sheetName);
  }
}

export async function POST(request: NextRequest, context: Context) {
  const denied = requireFinanceAccess(request);
  if (denied) return denied;
  const { resource } = await context.params;
  let sheetName = "";
  try {
    const sheet = getSheet(resource);
    sheetName = sheet;
    const body = normalizeResourceBody(sheet, await requestBody(request));
    if (sheet === "recurring_rules") {
      const message = validateRecurringRule(body);
      if (message) throw new ApiError(message, 400);
      // The bound production daily scheduler cannot yet persist USD currency.
      if (body.currency === "USD" && normalizeBoolean(body.enabled, true)) {
        throw new ApiError("美元固定收支可先暫停儲存；需升級每日排程後才能啟用自動記帳", 409);
      }
    }
    if (shouldUseAppsScriptFallback()) {
      return appsScriptFallback("POST", sheet, body);
    }
    await ensureWorksheetExists(sheet);
    if (sheet === "investment_positions") {
      const positions = await refreshInvestmentPositions();
      return NextResponse.json({ ok: true, positions });
    }

    await appendWorksheetRow(sheet, body);
    if (sheet === "cash_accounts" && Number(body.balance ?? 0) !== 0) {
      await appendWorksheetRow("cash_ledger", {
        id: `ledger-adjustment-${Date.now()}`,
        date: body.date,
        accountId: body.id,
        accountName: body.name,
        currency: body.currency,
        type: "adjustment",
        amount: Number(body.balance),
        relatedType: "adjustment",
        relatedId: body.id,
        note: "帳戶初始餘額",
        createdAt: new Date().toISOString(),
      });
    }
    const sync = await syncDerivedSheets(sheet);
    return NextResponse.json({ ok: true, id: body.id, sync }, { status: 201 });
  } catch (error) {
    return errorResponse(error, resource, sheetName);
  }
}

export async function PUT(request: NextRequest, context: Context) {
  const denied = requireFinanceAccess(request);
  if (denied) return denied;
  const { resource } = await context.params;
  let sheetName = "";
  let recordId = "";
  try {
    const sheet = getSheet(resource);
    sheetName = sheet;
    const body = normalizeResourceBody(sheet, await requestBody(request));
    if (sheet === "recurring_rules") {
      // Legacy rules have no start date. Empty updates must neither backfill nor erase it.
      if (!String(body.startDate ?? "").trim()) delete body.startDate;
      const message = validateRecurringRule(body, true);
      if (message) throw new ApiError(message, 400);
    }
    const id = requireId(body);
    recordId = id;
    if (
      sheet === "recurring_rules" &&
      (body.currency === "USD" || Object.prototype.hasOwnProperty.call(body, "enabled"))
    ) {
      // Read through the same configured source as the subsequent write.
      // The isolated browser fixture (and legacy installations) use Apps Script.
      const rules = shouldUseAppsScriptFallback()
        ? (await (await appsScriptFallback("GET", sheet)).json()) as Record<string, unknown>[]
        : await readSheetWithRetry(sheet);
      if (!Array.isArray(rules)) throw new ApiError("固定收支資料無法驗證幣別", 502);
      const current = rules.find((row) => String(row.id) === id);
      const currency = String(body.currency ?? current?.currency ?? "TWD");
      const enabled = normalizeBoolean(body.enabled ?? current?.enabled, true);
      if (currency === "USD" && enabled) {
        const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
        const due = String(body.nextRunDate ?? current?.nextRunDate ?? "");
        const eligible = id === "recurring-supabase-usd-20261030" &&
          current?.name === "Supabase" &&
          current?.currency === "USD" &&
          current?.category === "AI工具訂閱" &&
          Number(current?.amount) === 26.25 &&
          current?.frequency === "monthly" &&
          current?.startDate === "2026-11-25" &&
          (body.name === undefined || body.name === "Supabase") &&
          (body.category === undefined || body.category === "AI工具訂閱") &&
          (body.amount === undefined || Number(body.amount) === 26.25) &&
          (body.frequency === undefined || body.frequency === "monthly") &&
          (body.startDate === undefined || body.startDate === "2026-11-25") &&
          due.endsWith("-25") &&
          due === String(current?.nextRunDate ?? "") &&
          nextRunDateForActivation({ currency, nextRunDate: due,
            startDate: current.startDate, frequency: current.frequency }, today) === due;
        if (!eligible) {
          throw new ApiError("只允許日期正確且尚未到期的 Supabase USD 26.25 規則啟用", 409);
        }
      }
      if (currency === "USD" && Object.prototype.hasOwnProperty.call(body, "enabled")) {
        body.isActive = enabled;
      }
    }
    if (shouldUseAppsScriptFallback()) {
      return appsScriptFallback("PUT", sheet, body);
    }
    await ensureWorksheetExists(sheet);
    const result = await updateWorksheetRow(sheet, id, body);
    const sync = await syncDerivedSheets(sheet);
    return NextResponse.json({ ...result, sync });
  } catch (error) {
    return errorResponse(error, resource, sheetName, recordId);
  }
}

export async function DELETE(request: NextRequest, context: Context) {
  const denied = requireFinanceAccess(request);
  if (denied) return denied;
  const { resource } = await context.params;
  let sheetName = "";
  let recordId = "";
  try {
    const sheet = getSheet(resource);
    sheetName = sheet;
    const body = await requestBody(request);
    const id = requireId(body);
    recordId = id;
    if (shouldUseAppsScriptFallback()) {
      return appsScriptFallback("DELETE", sheet, body);
    }
    await ensureWorksheetExists(sheet);
    const result = await deleteWorksheetRow(sheet, id);
    const sync = await syncDerivedSheets(sheet);
    return NextResponse.json({ ...result, sync });
  } catch (error) {
    return errorResponse(error, resource, sheetName, recordId);
  }
}

async function syncDerivedSheets(sheet: SupportedSheet) {
  const result: Record<string, unknown> = {};
  if (sheet === "investment_trades") {
    result.positions = await refreshInvestmentPositions();
  }
  if (
    sheet === "investment_trades" ||
    sheet === "fx_records" ||
    sheet === "dividend_records" ||
    sheet === "cash_accounts" ||
    sheet === "cash_ledger"
  ) {
    result.cash = await refreshCashAccounts();
  }
  return result;
}
