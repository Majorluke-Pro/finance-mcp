/**
 * parsers/csv.js — CSV and XLSX parser with smart column auto-detection
 */

import fs from "fs/promises";
import path from "path";
import { parse } from "csv-parse/sync";
import crypto from "crypto";

// Common column name variants across major banks
const COLUMN_ALIASES = {
  date: [
    "date", "transaction date", "trans date", "post date", "posted date",
    "value date", "booking date", "effective date", "trx date",
  ],
  amount: [
    "amount", "transaction amount", "debit", "credit", "sum", "value",
    "net amount", "payment", "charge", "withdrawal", "deposit",
  ],
  description: [
    "description", "memo", "narrative", "details", "payee", "merchant",
    "transaction description", "reference", "particulars", "remarks",
    "transaction details", "name",
  ],
  category: ["category", "type", "transaction type", "tag"],
  balance: ["balance", "running balance", "available balance", "account balance"],
};

function normalizeKey(k) {
  return k?.toLowerCase().trim().replace(/[_\-*]/g, " ");
}

function detectColumns(headers, userMap = {}) {
  const norm = headers.map(normalizeKey);
  const result = {};

  for (const [field, aliases] of Object.entries(COLUMN_ALIASES)) {
    // User override takes priority
    if (userMap[field]) {
      result[field] = headers.find((h) => normalizeKey(h) === normalizeKey(userMap[field]));
      continue;
    }
    // Find first alias match
    for (const alias of aliases) {
      const idx = norm.indexOf(alias);
      if (idx >= 0) { result[field] = headers[idx]; break; }
    }
  }

  return result;
}

function parseDate(raw, hint) {
  if (!raw) return null;
  raw = raw.trim();

  // ISO format
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);

  // MM/DD/YYYY or DD/MM/YYYY
  const parts = raw.split(/[\/\-\.]/);
  if (parts.length === 3) {
    const [a, b, c] = parts.map(Number);
    // Year last
    if (c > 31) {
      const isMMDD = hint?.startsWith("MM") || a <= 12;
      const month  = isMMDD ? a : b;
      const day    = isMMDD ? b : a;
      return `${c}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
    // Year first — must be YYYY/MM/DD
    if (a > 31) {
      return `${a}-${String(b).padStart(2, "0")}-${String(c).padStart(2, "0")}`;
    }
  }

  // Try native Date parse as fallback
  const d = new Date(raw);
  if (!isNaN(d)) return d.toISOString().slice(0, 10);

  return null;
}

function parseAmount(raw) {
  if (raw == null || raw === "") return NaN;
  // Remove currency symbols, spaces, commas; handle (1,234.56) notation
  const cleaned = String(raw).replace(/[^\d.\-()]/g, "");
  if (cleaned.startsWith("(") && cleaned.endsWith(")")) {
    return -parseFloat(cleaned.slice(1, -1));
  }
  return parseFloat(cleaned);
}

export async function parseCSV(filePath, { columnMap = {}, dateFormat } = {}) {
  const ext = path.extname(filePath).toLowerCase();
  let records;

  if (ext === ".xlsx" || ext === ".xls") {
    // XLSX support
    const { default: XLSX } = await import("xlsx");
    const buf = await fs.readFile(filePath);
    const wb = XLSX.read(buf, { type: "buffer" });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    records = XLSX.utils.sheet_to_json(sheet, { defval: "" });
  } else {
    const raw = await fs.readFile(filePath, "utf8");
    records = parse(raw, {
      columns: true,
      skip_empty_lines: true,
      trim: true,
      bom: true,
    });
  }

  if (!records.length) return [];

  const headers = Object.keys(records[0]);
  const cols = detectColumns(headers, columnMap);

  if (!cols.date || !cols.amount) {
    throw new Error(
      `Could not auto-detect columns. Found headers: [${headers.join(", ")}]. ` +
      `Use column_map to specify which columns contain 'date' and 'amount'.`
    );
  }

  const rows = [];
  for (const rec of records) {
    const dateRaw = rec[cols.date];
    const amtRaw  = cols.amount ? rec[cols.amount] : null;
    const date    = parseDate(dateRaw, dateFormat);
    const amount  = parseAmount(amtRaw);

    if (!date || isNaN(amount)) continue;

    const description = (rec[cols.description] ?? "").toString().trim() || "Unknown";
    const category    = rec[cols.category] ?? null;

    rows.push({
      id: crypto.createHash("md5").update(`${date}|${amount}|${description}`).digest("hex"),
      date,
      amount,
      description,
      category,
    });
  }

  return rows;
}
