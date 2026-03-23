/**
 * handlers.js — implementation for all 14 tools
 */

import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import {
  insertTransactions,
  queryTransactions,
  sumByCategory,
  monthlyTotals,
  upsertBudget,
  getBudgets,
  getAccounts,
  upsertAccount,
} from "./storage.js";
import { parseCSV } from "./parsers/csv.js";
import { parseOFX } from "./parsers/ofx.js";
import { parsePDF } from "./parsers/pdf.js";
import { autoCategory } from "./categorizer.js";

// ─────────────────────────────────────────────────────────────────────────────
// Dispatch
// ─────────────────────────────────────────────────────────────────────────────
export async function handleTool(name, args) {
  switch (name) {
    case "import_csv":         return importCSV(args);
    case "import_ofx":         return importOFX(args);
    case "import_pdf":         return importPDF(args);
    case "add_transaction":    return addTransaction(args);
    case "get_spending_summary":    return getSpendingSummary(args);
    case "get_category_breakdown":  return getCategoryBreakdown(args);
    case "find_anomalies":          return findAnomalies(args);
    case "get_trends":              return getTrends(args);
    case "search_transactions":     return searchTransactions(args);
    case "get_net_worth_snapshot":  return getNetWorthSnapshot(args);
    case "set_budget":         return setBudget(args);
    case "get_budget_status":  return getBudgetStatus(args);
    case "generate_report":    return generateReport(args);
    case "get_recommendations": return getRecommendations(args);
    default: throw new Error(`Unknown tool: ${name}`);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────
function today() {
  return new Date().toISOString().slice(0, 10);
}

function startOfMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}

function txId(row) {
  return crypto
    .createHash("md5")
    .update(`${row.date}|${row.amount}|${row.description}`)
    .digest("hex");
}

function fmt(n, currency = "USD") {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(n);
}

// ─────────────────────────────────────────────────────────────────────────────
// Ingestion
// ─────────────────────────────────────────────────────────────────────────────
async function importCSV({ file_path, account_name, column_map, date_format, currency = "USD" }) {
  const raw = await parseCSV(file_path, { columnMap: column_map, dateFormat: date_format });
  const rows = raw.map((r) => ({
    id: r.id ?? txId(r),
    date: r.date,
    amount: parseFloat(r.amount),
    description: r.description ?? "",
    category: r.category ?? autoCategory(r.description),
    account: account_name ?? r.account ?? "Unknown",
    currency,
    tags: [],
    source: "csv",
  }));
  const count = await insertTransactions(rows);
  if (account_name) {
    await upsertAccount({
      id: account_name.toLowerCase().replace(/\s+/g, "_"),
      name: account_name,
      type: "checking",
      balance: 0,
      currency,
    });
  }
  return `✓ Imported ${count} transactions from ${path.basename(file_path)}. Auto-categorized ${rows.filter((r) => r.category !== "Uncategorized").length} transactions.`;
}

async function importOFX({ file_path, account_name }) {
  const { transactions, account } = await parseOFX(file_path);
  const rows = transactions.map((r) => ({
    id: r.id ?? txId(r),
    date: r.date,
    amount: parseFloat(r.amount),
    description: r.description ?? "",
    category: r.category ?? autoCategory(r.description),
    account: account_name ?? account?.description ?? "Unknown",
    currency: account?.currency ?? "USD",
    tags: [],
    source: "ofx",
  }));
  const count = await insertTransactions(rows);
  if (account) {
    await upsertAccount({
      id: (account_name ?? account.description ?? "unknown").toLowerCase().replace(/\s+/g, "_"),
      name: account_name ?? account.description ?? "Unknown",
      type: account.type?.toLowerCase() ?? "checking",
      balance: parseFloat(account.balance ?? 0),
      currency: account.currency ?? "USD",
    });
  }
  return `✓ Imported ${count} transactions from OFX file. Account: ${account_name ?? account?.description ?? "Unknown"}.`;
}

async function importPDF({ file_path, account_name, preview_only = false, currency = "USD" }) {
  const transactions = await parsePDF(file_path);
  if (!transactions.length) {
    return "⚠ No transactions could be parsed from this PDF. It may be scanned/image-based. Try a digital PDF or export to CSV instead.";
  }
  const rows = transactions.map((r) => ({
    id: txId(r),
    date: r.date,
    amount: parseFloat(r.amount),
    description: r.description ?? "",
    category: autoCategory(r.description),
    account: account_name ?? "PDF Import",
    currency,
    tags: [],
    source: "pdf",
  }));
  if (preview_only) {
    const preview = rows.slice(0, 10).map(
      (r) => `  ${r.date}  ${fmt(r.amount, currency).padStart(12)}  ${r.description.slice(0, 40)}`
    ).join("\n");
    return `Preview (${rows.length} transactions found, not saved):\n${preview}${rows.length > 10 ? `\n  ... and ${rows.length - 10} more` : ""}`;
  }
  const count = await insertTransactions(rows);
  return `✓ Imported ${count} transactions from PDF. Run find_anomalies to review the parsed data for accuracy.`;
}

async function addTransaction({ date, amount, description, category, account, currency = "USD", tags = [] }) {
  const row = {
    id: txId({ date, amount, description }),
    date,
    amount,
    description,
    category: category ?? autoCategory(description),
    account: account ?? "Manual",
    currency,
    tags,
    source: "manual",
  };
  await insertTransactions([row]);
  return `✓ Added: ${date}  ${fmt(amount, currency)}  ${description}  [${row.category}]`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Analysis
// ─────────────────────────────────────────────────────────────────────────────
async function getSpendingSummary({ from, to, account, currency = "USD" } = {}) {
  from = from ?? startOfMonth();
  to   = to   ?? today();

  const rows = await queryTransactions({ from, to, account });
  const expenses = rows.filter((r) => r.amount < 0);
  const income   = rows.filter((r) => r.amount > 0);

  const totalExpenses = expenses.reduce((s, r) => s + r.amount, 0);
  const totalIncome   = income.reduce((s, r) => s + r.amount, 0);
  const net = totalIncome + totalExpenses;
  const savingsRate = totalIncome > 0 ? ((net / totalIncome) * 100).toFixed(1) : "N/A";

  // Top merchants by spend
  const merchants = {};
  for (const r of expenses) {
    const key = r.description.split(/\s+/).slice(0, 3).join(" ");
    merchants[key] = (merchants[key] ?? 0) + r.amount;
  }
  const topMerchants = Object.entries(merchants)
    .sort((a, b) => a[1] - b[1])
    .slice(0, 5)
    .map(([name, amt]) => `  ${name.padEnd(35)} ${fmt(amt, currency)}`);

  return [
    `── Spending Summary: ${from} → ${to} ──`,
    ``,
    `  Total income:    ${fmt(totalIncome, currency)}`,
    `  Total expenses:  ${fmt(totalExpenses, currency)}`,
    `  Net:             ${fmt(net, currency)}`,
    `  Savings rate:    ${savingsRate}%`,
    `  Transactions:    ${rows.length}`,
    ``,
    `Top merchants:`,
    ...topMerchants,
  ].join("\n");
}

async function getCategoryBreakdown({ from, to, include_income = false, top_n = 10 } = {}) {
  from = from ?? startOfMonth();
  to   = to   ?? today();

  const cats = await sumByCategory(from, to);
  const total = cats.reduce((s, r) => s + Math.abs(r.total), 0);

  const lines = cats
    .slice(0, top_n)
    .map((r) => {
      const pct = total > 0 ? ((Math.abs(r.total) / total) * 100).toFixed(1) : "0.0";
      const bar = "█".repeat(Math.round(parseFloat(pct) / 5));
      return `  ${(r.category ?? "Uncategorized").padEnd(22)} ${fmt(r.total).padStart(12)}  ${pct.padStart(5)}%  ${bar}`;
    });

  return [
    `── Category Breakdown: ${from} → ${to} ──`,
    `  ${"Category".padEnd(22)} ${"Amount".padStart(12)}    %`,
    `  ${"─".repeat(55)}`,
    ...lines,
    `  ${"─".repeat(55)}`,
    `  ${"TOTAL".padEnd(22)} ${fmt(-total).padStart(12)}`,
  ].join("\n");
}

async function findAnomalies({ from, to, sensitivity = "medium" } = {}) {
  const days = { low: 90, medium: 60, high: 30 }[sensitivity];
  const end = to ?? today();
  const start = from ?? (() => {
    const d = new Date(end);
    d.setDate(d.getDate() - days);
    return d.toISOString().slice(0, 10);
  })();

  const rows = await queryTransactions({ from: start, to: end });
  const anomalies = [];

  // 1. Unusually large transactions (> 3× average absolute spend)
  const expenses = rows.filter((r) => r.amount < 0);
  if (expenses.length > 0) {
    const avg = expenses.reduce((s, r) => s + Math.abs(r.amount), 0) / expenses.length;
    const threshold = { low: 5, medium: 3, high: 2 }[sensitivity];
    for (const r of expenses) {
      if (Math.abs(r.amount) > avg * threshold) {
        anomalies.push(`🔴 Large transaction: ${r.date}  ${fmt(r.amount)}  "${r.description}" (${Math.round(Math.abs(r.amount) / avg)}× avg)`);
      }
    }
  }

  // 2. Repeated charges (possible duplicate or recurring)
  const amtGroups = {};
  for (const r of rows) {
    const key = `${Math.abs(r.amount).toFixed(2)}`;
    amtGroups[key] = amtGroups[key] ?? [];
    amtGroups[key].push(r);
  }
  for (const [amt, group] of Object.entries(amtGroups)) {
    if (group.length >= 3) {
      const descs = [...new Set(group.map((r) => r.description.slice(0, 20)))];
      anomalies.push(`🟡 Repeated charge of ${fmt(parseFloat(amt))}: ${group.length}× — ${descs.slice(0, 2).join(", ")}`);
    }
  }

  // 3. Weekend spending spikes
  const weekendSpend = rows.filter((r) => {
    const d = new Date(r.date).getDay();
    return (d === 0 || d === 6) && r.amount < 0;
  }).reduce((s, r) => s + Math.abs(r.amount), 0);
  const weekdaySpend = rows.filter((r) => {
    const d = new Date(r.date).getDay();
    return d !== 0 && d !== 6 && r.amount < 0;
  }).reduce((s, r) => s + Math.abs(r.amount), 0);
  const weekendRatio = weekdaySpend > 0 ? weekendSpend / weekdaySpend : 0;
  if (weekendRatio > 0.7 && sensitivity !== "low") {
    anomalies.push(`🟡 Weekend spending is ${Math.round(weekendRatio * 100)}% of weekday spending — unusually high`);
  }

  if (!anomalies.length) {
    return `✓ No anomalies detected in ${start} → ${end} (sensitivity: ${sensitivity})`;
  }

  return [
    `── Anomalies: ${start} → ${end} (sensitivity: ${sensitivity}) ──`,
    "",
    ...anomalies,
    "",
    `${anomalies.length} issue${anomalies.length !== 1 ? "s" : ""} found. Use search_transactions to investigate any item.`,
  ].join("\n");
}

async function getTrends({ months = 6, category, granularity = "monthly" } = {}) {
  const data = await monthlyTotals(months);
  if (!data.length) return "No transaction data found for the requested period.";

  const lines = data.map((r) => {
    const net = r.income + r.expenses;
    const bar = net >= 0 ? "▲".repeat(Math.min(10, Math.round(net / 100))) : "▼".repeat(Math.min(10, Math.round(Math.abs(net) / 100)));
    return `  ${r.month}  Income: ${fmt(r.income).padStart(12)}  Expenses: ${fmt(r.expenses).padStart(12)}  Net: ${fmt(net).padStart(12)}  ${bar}`;
  });

  const recent = data.slice(-3);
  const avgNet = recent.reduce((s, r) => s + r.income + r.expenses, 0) / recent.length;
  const direction = avgNet > 50 ? "📈 improving" : avgNet < -50 ? "📉 worsening" : "➡ stable";

  return [
    `── Spending Trends (last ${months} months) ──`,
    "",
    ...lines,
    "",
    `Trend: ${direction}  |  3-month avg net: ${fmt(avgNet)}`,
  ].join("\n");
}

async function searchTransactions({ search, from, to, category, account, min_amount, max_amount, limit = 50 } = {}) {
  const rows = await queryTransactions({
    search, from, to, category, account,
    minAmount: min_amount,
    maxAmount: max_amount,
    limit,
  });
  if (!rows.length) return "No transactions found matching your criteria.";

  const lines = rows.map(
    (r) =>
      `  ${r.date}  ${fmt(r.amount).padStart(12)}  ${(r.category ?? "?").padEnd(16)}  ${r.description.slice(0, 40)}`
  );
  return [
    `── Transactions (${rows.length}${rows.length === limit ? "+" : ""} results) ──`,
    `  ${"Date".padEnd(10)}  ${"Amount".padStart(12)}  ${"Category".padEnd(16)}  Description`,
    `  ${"─".repeat(72)}`,
    ...lines,
  ].join("\n");
}

async function getNetWorthSnapshot({ include_untracked_warning = true } = {}) {
  const accounts = await getAccounts();
  if (!accounts.length) {
    return "No accounts found. Import transactions or add accounts first.";
  }

  const assets = accounts.filter((a) => a.balance >= 0);
  const liabilities = accounts.filter((a) => a.balance < 0);
  const totalAssets = assets.reduce((s, a) => s + a.balance, 0);
  const totalLiabilities = liabilities.reduce((s, a) => s + a.balance, 0);
  const netWorth = totalAssets + totalLiabilities;

  const fmtAccounts = (list) =>
    list.map((a) => `  ${a.name.padEnd(30)} ${fmt(a.balance, a.currency).padStart(14)}  [${a.type}]`);

  return [
    `── Net Worth Snapshot ──`,
    ``,
    `Assets:`,
    ...fmtAccounts(assets),
    `  ${"─".repeat(50)}`,
    `  ${"Total assets".padEnd(30)} ${fmt(totalAssets).padStart(14)}`,
    ``,
    liabilities.length ? `Liabilities:` : null,
    ...fmtAccounts(liabilities),
    liabilities.length ? `  ${"─".repeat(50)}` : null,
    liabilities.length ? `  ${"Total liabilities".padEnd(30)} ${fmt(totalLiabilities).padStart(14)}` : null,
    ``,
    `  ${"NET WORTH".padEnd(30)} ${fmt(netWorth).padStart(14)}`,
  ].filter((l) => l !== null).join("\n");
}

// ─────────────────────────────────────────────────────────────────────────────
// Budget & Insights
// ─────────────────────────────────────────────────────────────────────────────
async function setBudget({ category, amount, period = "monthly" }) {
  await upsertBudget({ category, amount, period });
  return `✓ Budget set: ${category} → ${fmt(amount)} per ${period}`;
}

async function getBudgetStatus({ month, category } = {}) {
  const m = month ?? today().slice(0, 7);
  const from = `${m}-01`;
  const to = (() => {
    const d = new Date(`${m}-01`);
    d.setMonth(d.getMonth() + 1);
    d.setDate(0);
    return d.toISOString().slice(0, 10);
  })();

  const budgets = await getBudgets();
  if (!budgets.length) return "No budgets set. Use set_budget to define spending limits first.";

  const cats = await sumByCategory(from, to);
  const catMap = Object.fromEntries(cats.map((c) => [c.category?.toLowerCase(), c]));

  const filtered = category ? budgets.filter((b) => b.category.toLowerCase() === category.toLowerCase()) : budgets;

  const lines = filtered.map((b) => {
    const spent = Math.abs(catMap[b.category.toLowerCase()]?.total ?? 0);
    const pct = (spent / b.amount) * 100;
    const remaining = b.amount - spent;
    const status = pct >= 100 ? "🔴 OVER" : pct >= 80 ? "🟡 AT RISK" : "🟢 OK";
    const bar = "█".repeat(Math.min(20, Math.round(pct / 5)));
    return `  ${b.category.padEnd(20)} ${fmt(spent).padStart(10)} / ${fmt(b.amount).padStart(10)}  ${pct.toFixed(0).padStart(4)}%  ${status}\n  ${" ".repeat(21)}[${"█".repeat(Math.min(20, Math.round(pct / 5))).padEnd(20)}]`;
  });

  return [
    `── Budget Status: ${m} ──`,
    ``,
    ...lines,
  ].join("\n");
}

async function generateReport({ from, to, title = "Financial Report", sections } = {}) {
  from = from ?? startOfMonth();
  to   = to   ?? today();
  const all = ["summary", "categories", "budgets", "anomalies", "trends", "transactions"];
  const include = sections ?? all;

  const parts = [`# ${title}\n**Period:** ${from} to ${to}\n`];

  if (include.includes("summary")) {
    parts.push(await getSpendingSummary({ from, to }));
  }
  if (include.includes("categories")) {
    parts.push("\n" + await getCategoryBreakdown({ from, to }));
  }
  if (include.includes("budgets")) {
    parts.push("\n" + await getBudgetStatus({ month: from.slice(0, 7) }));
  }
  if (include.includes("anomalies")) {
    parts.push("\n" + await findAnomalies({ from, to }));
  }
  if (include.includes("trends")) {
    parts.push("\n" + await getTrends({ months: 6 }));
  }

  return parts.join("\n");
}

async function getRecommendations({ months = 3, focus = "all" } = {}) {
  const trends = await monthlyTotals(months);
  const budgets = await getBudgets();
  const recs = [];

  if (!trends.length) return "Not enough data for recommendations. Import at least 1 month of transactions.";

  // Savings rate analysis
  const avgIncome = trends.reduce((s, r) => s + r.income, 0) / trends.length;
  const avgExpenses = Math.abs(trends.reduce((s, r) => s + r.expenses, 0) / trends.length);
  const savingsRate = avgIncome > 0 ? ((avgIncome - avgExpenses) / avgIncome) * 100 : 0;

  if (focus === "all" || focus === "savings") {
    if (savingsRate < 10) {
      recs.push(`💡 Your ${months}-month average savings rate is ${savingsRate.toFixed(1)}%. Financial advisors recommend 20%+. ` +
        `You'd need to reduce monthly expenses by ${fmt(avgExpenses - avgIncome * 0.8)} to reach 20%.`);
    } else if (savingsRate >= 20) {
      recs.push(`✅ Great savings rate! You're saving ${savingsRate.toFixed(1)}% on average. Consider investing the surplus.`);
    }
  }

  // Budget utilization
  if ((focus === "all" || focus === "budgeting") && budgets.length > 0) {
    const end = today();
    const start = (() => {
      const d = new Date();
      d.setMonth(d.getMonth() - months);
      return d.toISOString().slice(0, 10);
    })();
    const cats = await sumByCategory(start, end);
    const catMap = Object.fromEntries(cats.map((c) => [c.category?.toLowerCase(), Math.abs(c.total) / months]));
    for (const b of budgets) {
      const avgMonthly = catMap[b.category.toLowerCase()] ?? 0;
      if (avgMonthly > b.amount * 1.2) {
        recs.push(`⚠️  ${b.category}: you're spending ${fmt(avgMonthly)}/month on average vs budget of ${fmt(b.amount)}. Consider raising the budget or cutting spend.`);
      } else if (avgMonthly < b.amount * 0.5 && b.amount > 50) {
        recs.push(`💡 ${b.category}: budget of ${fmt(b.amount)} is twice your average spend (${fmt(avgMonthly)}). You could reallocate the surplus.`);
      }
    }
  }

  // Subscription detection
  if (focus === "all" || focus === "subscriptions") {
    const rows = await queryTransactions({ from: (() => {
      const d = new Date();
      d.setMonth(d.getMonth() - months);
      return d.toISOString().slice(0, 10);
    })() });
    const recurring = {};
    for (const r of rows.filter((r) => r.amount < 0)) {
      const key = `${Math.abs(r.amount).toFixed(2)}`;
      recurring[key] = recurring[key] ?? { count: 0, examples: [] };
      recurring[key].count++;
      if (recurring[key].examples.length < 2) recurring[key].examples.push(r.description.slice(0, 25));
    }
    const subs = Object.entries(recurring)
      .filter(([, v]) => v.count >= months)
      .sort((a, b) => parseFloat(b[0]) - parseFloat(a[0]));

    if (subs.length) {
      const subTotal = subs.reduce((s, [amt]) => s + parseFloat(amt), 0);
      recs.push(`📋 Detected ${subs.length} likely subscriptions totalling ${fmt(subTotal)}/month:\n` +
        subs.slice(0, 5).map(([amt, v]) => `   • ${fmt(parseFloat(amt))}/month — ${v.examples.join(", ")}`).join("\n"));
    }
  }

  if (!recs.length) return "✅ No specific recommendations at this time. Your finances look healthy!";

  return [`── Recommendations (last ${months} months) ──`, "", ...recs].join("\n");
}
