/* eslint-disable @typescript-eslint/no-unused-vars */
/**
 * Google Apps Script Web App API.
 *
 * Deploy this file together with recurringTransactions.js. Existing sheets keep
 * their current schema; writes are always matched by header name.
 */
const API_SHEETS = [
  "transactions",
  "recurring_rules",
  "categories",
  "investment_trades",
  "fx_records",
  "dividend_records",
  "investment_positions",
  "cash_accounts",
  "cash_ledger",
];

const INVESTMENT_SHEETS = {
  investment_trades: [
    "id", "date", "market", "ticker", "name", "side", "quantity", "price",
    "fee", "tax", "currency", "exchangeRate", "totalAmount", "note",
    "createdAt", "updatedAt",
  ],
  investment_positions: [
    "market", "ticker", "name", "quantity", "averageCost", "currency",
    "totalCost", "updatedAt",
  ],
  fx_records: [
    "id", "date", "fromCurrency", "toCurrency", "fromAmount", "toAmount",
    "exchangeRate", "fee", "note", "createdAt", "updatedAt",
  ],
  dividend_records: [
    "id", "date", "market", "ticker", "name", "amount", "tax", "currency",
    "exchangeRate", "amountTwd", "note", "createdAt", "updatedAt",
  ],
  cash_accounts: [
    "id", "name", "currency", "balance", "note", "updatedAt",
  ],
  cash_ledger: [
    "id", "date", "accountId", "accountName", "currency", "type", "amount",
    "relatedType", "relatedId", "note", "createdAt",
  ],
};

function setupInvestmentSheets() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();

  Object.keys(INVESTMENT_SHEETS).forEach((name) => {
    let sheet = spreadsheet.getSheetByName(name);
    if (!sheet) {
      sheet = spreadsheet.insertSheet(name);
    }
    if (sheet.getLastRow() === 0) {
      sheet.appendRow(INVESTMENT_SHEETS[name]);
      sheet.setFrozenRows(1);
    }
  });
}

function doGet() {
  return jsonOutput({ error: "Authenticated POST required" });
}

function requireApiToken(token) {
  const expected = PropertiesService.getScriptProperties().getProperty("FINANCE_API_TOKEN");
  if (!expected || expected.length < 32 || token !== expected) throw new Error("Unauthorized");
}

function doPost(event) {
  let lock;
  try {
    const payload = JSON.parse(event.postData.contents || "{}");
    requireApiToken(payload.token);
    const sheet = getApiSheet(String(payload.sheet || ""));
    const action = String(payload.action || "create");
    if (action !== "read") {
      lock = LockService.getScriptLock();
      if (!lock.tryLock(1000)) throw new Error("Another write is in progress");
    }
    if (payload.sheet === "transactions" && (action === "create" || action === "update") &&
        Object.prototype.hasOwnProperty.call(payload, "itemName")) {
      // Keep user-entered names and notes as literal text.
      for (const field of ["itemName", "note"]) {
        if (typeof payload[field] === "string" && payload[field].startsWith("=")) {
          payload[field] = "\u0027" + payload[field];
        }
      }
      const width = sheet.getLastColumn();
      if (width < 1) throw new Error("Missing transaction headers");
      const headers = sheet.getRange(1, 1, 1, width).getValues()[0];
      if (!headers.some((header) => String(header).trim() === "itemName")) {
        if (width >= sheet.getMaxColumns()) sheet.insertColumnAfter(width);
        sheet.getRange(1, width + 1).setValue("itemName");
      }
    }
    const table = readTable(sheet);

    if (action === "read") return jsonOutput(table.rows);

    if (action === "create") {
      sheet.appendRow(toRow(table.headers, payload));
      return jsonOutput({ ok: true, id: payload.id });
    }

    const index = table.rows.findIndex(
      (row) => String(row.id) === String(payload.id),
    );
    if (index < 0) {
      throw new Error("Record not found");
    }

    if (action === "update") {
      updateRow(sheet, table.headers, index + 2, payload);
      const updated = Object.assign({}, table.rows[index], payload, { id: payload.id });
      return jsonOutput({ ok: true, id: payload.id, data: updated });
    }
    if (action === "delete") {
      sheet.deleteRow(index + 2);
      return jsonOutput({ ok: true, id: payload.id });
    }

    throw new Error("Unsupported action");
  } catch (error) {
    return jsonOutput({ error: error.message });
  } finally {
    if (lock) lock.releaseLock();
  }
}

function getApiSheet(name) {
  if (API_SHEETS.indexOf(name) < 0) {
    throw new Error("Unsupported sheet");
  }
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sheet) {
    throw new Error(`Missing sheet: ${name}`);
  }
  return sheet;
}

function jsonOutput(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}
