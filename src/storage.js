/**
 * storage.js — pluggable storage backend
 *
 * Reads FINANCE_MCP_STORAGE env var:
 *   sqlite  (default) — single .db file, fastest for queries
 *   json              — plain JSON file, portable / inspectable
 *
 * FINANCE_MCP_DATA_DIR controls where data lives (default: ~/.finance-mcp)
 */

import fs from "fs/promises";
import path from "path";
import os from "os";

let db; // sqlite3 Database | null
let jsonPath; // string | null
let backend; // "sqlite" | "json"

// ─────────────────────────────────────────────────────────────────────────────
// Bootstrap
// ─────────────────────────────────────────────────────────────────────────────
export async function initStorage() {
  const dataDir =
    process.env.FINANCE_MCP_DATA_DIR ?? path.join(os.homedir(), ".finance-mcp");
  await fs.mkdir(dataDir, { recursive: true });

  backend = (process.env.FINANCE_MCP_STORAGE ?? "sqlite").toLowerCase();

  if (backend === "sqlite") {
    const { default: Database } = await import("better-sqlite3");
    const dbPath = path.join(dataDir, "finance.db");
    db = new Database(dbPath);
    db.pragma("journal_mode = WAL");
    applyMigrations(db);
    console.error(`[storage] SQLite → ${dbPath}`);
  } else {
    jsonPath = path.join(dataDir, "finance.json");
    await ensureJsonFile(jsonPath);
    console.error(`[storage] JSON → ${jsonPath}`);
  }
}

function applyMigrations(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS transactions (
      id          TEXT PRIMARY KEY,
      date        TEXT NOT NULL,
      amount      REAL NOT NULL,
      description TEXT NOT NULL,
      category    TEXT,
      account     TEXT,
      currency    TEXT DEFAULT 'USD',
      tags        TEXT DEFAULT '[]',
      source      TEXT,
      created_at  TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS accounts (
      id          TEXT PRIMARY KEY,
      name        TEXT NOT NULL,
      type        TEXT NOT NULL,
      balance     REAL DEFAULT 0,
      currency    TEXT DEFAULT 'USD',
      updated_at  TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS budgets (
      category    TEXT PRIMARY KEY,
      amount      REAL NOT NULL,
      period      TEXT NOT NULL DEFAULT 'monthly',
      updated_at  TEXT DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_tx_date     ON transactions(date);
    CREATE INDEX IF NOT EXISTS idx_tx_category ON transactions(category);
    CREATE INDEX IF NOT EXISTS idx_tx_account  ON transactions(account);
  `);
}

async function ensureJsonFile(p) {
  try {
    await fs.access(p);
  } catch {
    await fs.writeFile(
      p,
      JSON.stringify({ transactions: [], accounts: [], budgets: [] }, null, 2)
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// JSON helpers
// ─────────────────────────────────────────────────────────────────────────────
async function readJson() {
  const raw = await fs.readFile(jsonPath, "utf8");
  return JSON.parse(raw);
}

async function writeJson(data) {
  await fs.writeFile(jsonPath, JSON.stringify(data, null, 2));
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API — transactions
// ─────────────────────────────────────────────────────────────────────────────
export async function insertTransactions(rows) {
  if (backend === "sqlite") {
    const stmt = db.prepare(`
      INSERT OR REPLACE INTO transactions
        (id, date, amount, description, category, account, currency, tags, source)
      VALUES
        (@id, @date, @amount, @description, @category, @account, @currency, @tags, @source)
    `);
    const insertMany = db.transaction((rows) => {
      for (const r of rows) stmt.run({ ...r, tags: JSON.stringify(r.tags ?? []) });
    });
    insertMany(rows);
  } else {
    const data = await readJson();
    const existing = new Set(data.transactions.map((t) => t.id));
    for (const r of rows) {
      if (existing.has(r.id)) {
        const idx = data.transactions.findIndex((t) => t.id === r.id);
        data.transactions[idx] = r;
      } else {
        data.transactions.push(r);
      }
    }
    await writeJson(data);
  }
  return rows.length;
}

export async function queryTransactions(filters = {}) {
  if (backend === "sqlite") {
    let sql = "SELECT * FROM transactions WHERE 1=1";
    const params = [];
    if (filters.from) { sql += " AND date >= ?"; params.push(filters.from); }
    if (filters.to)   { sql += " AND date <= ?"; params.push(filters.to); }
    if (filters.category) { sql += " AND LOWER(category) = LOWER(?)"; params.push(filters.category); }
    if (filters.account)  { sql += " AND account = ?"; params.push(filters.account); }
    if (filters.minAmount != null) { sql += " AND amount >= ?"; params.push(filters.minAmount); }
    if (filters.maxAmount != null) { sql += " AND amount <= ?"; params.push(filters.maxAmount); }
    if (filters.search) {
      sql += " AND LOWER(description) LIKE LOWER(?)";
      params.push(`%${filters.search}%`);
    }
    sql += " ORDER BY date DESC";
    if (filters.limit) { sql += ` LIMIT ${parseInt(filters.limit)}`; }
    const rows = db.prepare(sql).all(...params);
    return rows.map((r) => ({ ...r, tags: JSON.parse(r.tags ?? "[]") }));
  } else {
    const data = await readJson();
    let rows = data.transactions;
    if (filters.from) rows = rows.filter((r) => r.date >= filters.from);
    if (filters.to)   rows = rows.filter((r) => r.date <= filters.to);
    if (filters.category) rows = rows.filter((r) => r.category?.toLowerCase() === filters.category.toLowerCase());
    if (filters.account)  rows = rows.filter((r) => r.account === filters.account);
    if (filters.minAmount != null) rows = rows.filter((r) => r.amount >= filters.minAmount);
    if (filters.maxAmount != null) rows = rows.filter((r) => r.amount <= filters.maxAmount);
    if (filters.search) rows = rows.filter((r) => r.description.toLowerCase().includes(filters.search.toLowerCase()));
    rows.sort((a, b) => b.date.localeCompare(a.date));
    if (filters.limit) rows = rows.slice(0, filters.limit);
    return rows;
  }
}

export async function getTransactionById(id) {
  if (backend === "sqlite") {
    const row = db.prepare("SELECT * FROM transactions WHERE id = ?").get(id);
    return row ? { ...row, tags: JSON.parse(row.tags ?? "[]") } : null;
  } else {
    const data = await readJson();
    return data.transactions.find((t) => t.id === id) ?? null;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API — accounts
// ─────────────────────────────────────────────────────────────────────────────
export async function upsertAccount(account) {
  if (backend === "sqlite") {
    db.prepare(`
      INSERT OR REPLACE INTO accounts (id, name, type, balance, currency, updated_at)
      VALUES (@id, @name, @type, @balance, @currency, datetime('now'))
    `).run(account);
  } else {
    const data = await readJson();
    const idx = data.accounts.findIndex((a) => a.id === account.id);
    if (idx >= 0) data.accounts[idx] = { ...data.accounts[idx], ...account };
    else data.accounts.push(account);
    await writeJson(data);
  }
}

export async function getAccounts() {
  if (backend === "sqlite") {
    return db.prepare("SELECT * FROM accounts ORDER BY name").all();
  } else {
    const data = await readJson();
    return data.accounts;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API — budgets
// ─────────────────────────────────────────────────────────────────────────────
export async function upsertBudget(budget) {
  if (backend === "sqlite") {
    db.prepare(`
      INSERT OR REPLACE INTO budgets (category, amount, period, updated_at)
      VALUES (@category, @amount, @period, datetime('now'))
    `).run(budget);
  } else {
    const data = await readJson();
    const idx = data.budgets.findIndex((b) => b.category === budget.category);
    if (idx >= 0) data.budgets[idx] = budget;
    else data.budgets.push(budget);
    await writeJson(data);
  }
}

export async function getBudgets() {
  if (backend === "sqlite") {
    return db.prepare("SELECT * FROM budgets ORDER BY category").all();
  } else {
    const data = await readJson();
    return data.budgets;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Aggregation helpers (SQLite fast-path, JSON fallback)
// ─────────────────────────────────────────────────────────────────────────────
export async function sumByCategory(from, to) {
  if (backend === "sqlite") {
    return db.prepare(`
      SELECT category, SUM(amount) as total, COUNT(*) as count
      FROM transactions
      WHERE date BETWEEN ? AND ? AND amount < 0
      GROUP BY category ORDER BY total ASC
    `).all(from, to);
  } else {
    const rows = await queryTransactions({ from, to });
    const map = {};
    for (const r of rows) {
      if (r.amount >= 0) continue;
      const cat = r.category ?? "Uncategorized";
      map[cat] = map[cat] ?? { category: cat, total: 0, count: 0 };
      map[cat].total += r.amount;
      map[cat].count++;
    }
    return Object.values(map).sort((a, b) => a.total - b.total);
  }
}

export async function monthlyTotals(months = 12) {
  const cutoff = new Date();
  cutoff.setMonth(cutoff.getMonth() - months);
  const from = cutoff.toISOString().slice(0, 10);

  if (backend === "sqlite") {
    return db.prepare(`
      SELECT strftime('%Y-%m', date) as month,
             SUM(CASE WHEN amount < 0 THEN amount ELSE 0 END) as expenses,
             SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END) as income
      FROM transactions WHERE date >= ?
      GROUP BY month ORDER BY month
    `).all(from);
  } else {
    const rows = await queryTransactions({ from });
    const map = {};
    for (const r of rows) {
      const m = r.date.slice(0, 7);
      map[m] = map[m] ?? { month: m, expenses: 0, income: 0 };
      if (r.amount < 0) map[m].expenses += r.amount;
      else map[m].income += r.amount;
    }
    return Object.values(map).sort((a, b) => a.month.localeCompare(b.month));
  }
}
