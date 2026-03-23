/**
 * tools.js — MCP tool definitions
 * All 14 tools with full input schemas and descriptions.
 */

export const tools = [
  // ── Ingestion ───────────────────────────────────────────────────────────────
  {
    name: "import_csv",
    description:
      "Import transactions from a CSV or Excel file exported from your bank. " +
      "Supports most bank formats — column mapping is auto-detected or can be specified. " +
      "Duplicate transactions are skipped.",
    inputSchema: {
      type: "object",
      properties: {
        file_path: {
          type: "string",
          description: "Absolute path to the CSV or .xlsx file to import.",
        },
        account_name: {
          type: "string",
          description: "Name of the account this file belongs to (e.g. 'Chase Checking').",
        },
        column_map: {
          type: "object",
          description:
            "Optional column name overrides. Keys: date, amount, description, category, balance. " +
            "Example: { \"date\": \"Transaction Date\", \"amount\": \"Debit\" }",
          additionalProperties: { type: "string" },
        },
        date_format: {
          type: "string",
          description: "Date format hint if auto-detection fails. E.g. 'MM/DD/YYYY' or 'YYYY-MM-DD'.",
        },
        currency: {
          type: "string",
          description: "ISO currency code for this file. Defaults to 'USD'.",
          default: "USD",
        },
      },
      required: ["file_path"],
    },
  },

  {
    name: "import_ofx",
    description:
      "Import transactions from an OFX or QFX file (Open Financial Exchange format). " +
      "Exported by most US banks — Quicken, Mint, Wells Fargo, Chase, Bank of America, etc. " +
      "Account info and transaction IDs are preserved for deduplication.",
    inputSchema: {
      type: "object",
      properties: {
        file_path: {
          type: "string",
          description: "Absolute path to the .ofx or .qfx file.",
        },
        account_name: {
          type: "string",
          description: "Optional display name override for this account.",
        },
      },
      required: ["file_path"],
    },
  },

  {
    name: "import_pdf",
    description:
      "Import transactions from a bank statement PDF. " +
      "Uses text extraction + pattern matching to parse tables — works best on digital (not scanned) PDFs. " +
      "Returns a preview of parsed transactions before saving.",
    inputSchema: {
      type: "object",
      properties: {
        file_path: {
          type: "string",
          description: "Absolute path to the bank statement PDF.",
        },
        account_name: {
          type: "string",
          description: "Name of the account for these transactions.",
        },
        preview_only: {
          type: "boolean",
          description: "If true, return parsed transactions without saving them.",
          default: false,
        },
        currency: {
          type: "string",
          description: "ISO currency code. Defaults to 'USD'.",
          default: "USD",
        },
      },
      required: ["file_path"],
    },
  },

  {
    name: "add_transaction",
    description:
      "Manually add a single transaction. Useful for cash purchases or transactions " +
      "not captured in any import file.",
    inputSchema: {
      type: "object",
      properties: {
        date: {
          type: "string",
          description: "Transaction date in YYYY-MM-DD format.",
        },
        amount: {
          type: "number",
          description:
            "Amount. Use negative for expenses (money out), positive for income.",
        },
        description: {
          type: "string",
          description: "Merchant name or transaction description.",
        },
        category: {
          type: "string",
          description: "Category label, e.g. 'Groceries', 'Transport', 'Dining'.",
        },
        account: {
          type: "string",
          description: "Account this transaction belongs to.",
        },
        currency: {
          type: "string",
          description: "ISO currency code.",
          default: "USD",
        },
        tags: {
          type: "array",
          items: { type: "string" },
          description: "Optional tags for custom grouping.",
        },
      },
      required: ["date", "amount", "description"],
    },
  },

  // ── Analysis ─────────────────────────────────────────────────────────────────
  {
    name: "get_spending_summary",
    description:
      "Get a high-level spending summary for a time period: total income, total expenses, " +
      "net savings, top merchants, and a savings rate.",
    inputSchema: {
      type: "object",
      properties: {
        from: {
          type: "string",
          description: "Start date YYYY-MM-DD. Defaults to start of current month.",
        },
        to: {
          type: "string",
          description: "End date YYYY-MM-DD. Defaults to today.",
        },
        account: {
          type: "string",
          description: "Filter to a specific account name.",
        },
        currency: {
          type: "string",
          description: "Currency code to display amounts in.",
          default: "USD",
        },
      },
    },
  },

  {
    name: "get_category_breakdown",
    description:
      "Break down spending by category for a period. Returns amounts, percentages, " +
      "transaction counts, and compares to the previous equivalent period.",
    inputSchema: {
      type: "object",
      properties: {
        from: {
          type: "string",
          description: "Start date YYYY-MM-DD.",
        },
        to: {
          type: "string",
          description: "End date YYYY-MM-DD.",
        },
        include_income: {
          type: "boolean",
          description: "Include income categories in the breakdown.",
          default: false,
        },
        top_n: {
          type: "integer",
          description: "Show only the top N categories by spend.",
          default: 10,
        },
      },
    },
  },

  {
    name: "find_anomalies",
    description:
      "Detect unusual transactions and spending patterns. Flags: " +
      "unusually large transactions, repeated charges (potential subscriptions), " +
      "spending spikes in a category vs historical baseline, and possible duplicates.",
    inputSchema: {
      type: "object",
      properties: {
        from: {
          type: "string",
          description: "Start date YYYY-MM-DD. Defaults to last 90 days.",
        },
        to: {
          type: "string",
          description: "End date YYYY-MM-DD. Defaults to today.",
        },
        sensitivity: {
          type: "string",
          enum: ["low", "medium", "high"],
          description:
            "Detection sensitivity. 'high' flags more edge cases; 'low' only flags obvious outliers.",
          default: "medium",
        },
      },
    },
  },

  {
    name: "get_trends",
    description:
      "Show month-over-month or week-over-week spending trends. " +
      "Returns a time series of income, expenses, and net per period, " +
      "plus trend direction (improving / worsening / stable).",
    inputSchema: {
      type: "object",
      properties: {
        months: {
          type: "integer",
          description: "Number of months of history to include.",
          default: 6,
        },
        category: {
          type: "string",
          description: "Narrow trends to a specific category.",
        },
        granularity: {
          type: "string",
          enum: ["monthly", "weekly"],
          description: "Bucketing interval.",
          default: "monthly",
        },
      },
    },
  },

  {
    name: "search_transactions",
    description:
      "Search and filter transactions by keyword, date range, amount range, category, " +
      "or account. Returns a paginated list of matching transactions.",
    inputSchema: {
      type: "object",
      properties: {
        search: {
          type: "string",
          description: "Keyword to search in description/merchant name.",
        },
        from: { type: "string", description: "Start date YYYY-MM-DD." },
        to:   { type: "string", description: "End date YYYY-MM-DD." },
        category: { type: "string", description: "Filter by category." },
        account:  { type: "string", description: "Filter by account name." },
        min_amount: {
          type: "number",
          description: "Minimum transaction amount (use negative for expenses).",
        },
        max_amount: {
          type: "number",
          description: "Maximum transaction amount.",
        },
        limit: {
          type: "integer",
          description: "Max number of results to return.",
          default: 50,
        },
      },
    },
  },

  {
    name: "get_net_worth_snapshot",
    description:
      "Compute current net worth across all tracked accounts. " +
      "Shows assets (positive balances), liabilities (negative balances), " +
      "and net worth total. Accounts are grouped by type.",
    inputSchema: {
      type: "object",
      properties: {
        include_untracked_warning: {
          type: "boolean",
          description: "Warn if some accounts have never been updated.",
          default: true,
        },
      },
    },
  },

  // ── Budget & Insights ─────────────────────────────────────────────────────
  {
    name: "set_budget",
    description:
      "Set a spending budget for a category. Supports monthly or weekly periods. " +
      "Use this to define limits before checking budget status.",
    inputSchema: {
      type: "object",
      properties: {
        category: {
          type: "string",
          description: "Category name to budget, e.g. 'Groceries'.",
        },
        amount: {
          type: "number",
          description: "Budget limit in your local currency (positive number).",
        },
        period: {
          type: "string",
          enum: ["monthly", "weekly"],
          description: "Reset period for the budget.",
          default: "monthly",
        },
      },
      required: ["category", "amount"],
    },
  },

  {
    name: "get_budget_status",
    description:
      "Check current spending against all budgets. Shows amount spent, remaining, " +
      "percentage used, and whether each budget is on track, at risk, or over.",
    inputSchema: {
      type: "object",
      properties: {
        month: {
          type: "string",
          description: "Month to check in YYYY-MM format. Defaults to current month.",
        },
        category: {
          type: "string",
          description: "Check only a specific category budget.",
        },
      },
    },
  },

  {
    name: "generate_report",
    description:
      "Generate a comprehensive financial report as markdown. Includes: " +
      "executive summary, income vs expenses chart data, category breakdown, " +
      "budget performance, anomalies, and month-over-month comparison.",
    inputSchema: {
      type: "object",
      properties: {
        from: { type: "string", description: "Report start date YYYY-MM-DD." },
        to:   { type: "string", description: "Report end date YYYY-MM-DD." },
        title: {
          type: "string",
          description: "Custom report title.",
          default: "Financial Report",
        },
        sections: {
          type: "array",
          items: {
            type: "string",
            enum: ["summary", "categories", "budgets", "anomalies", "trends", "transactions"],
          },
          description: "Sections to include. Defaults to all sections.",
        },
      },
    },
  },

  {
    name: "get_recommendations",
    description:
      "Get personalised financial recommendations based on your actual spending data. " +
      "Analyses patterns to suggest: budget adjustments, spending cuts, saving opportunities, " +
      "and recurring subscription alerts.",
    inputSchema: {
      type: "object",
      properties: {
        months: {
          type: "integer",
          description: "Months of history to analyse.",
          default: 3,
        },
        focus: {
          type: "string",
          enum: ["savings", "budgeting", "subscriptions", "all"],
          description: "Focus area for recommendations.",
          default: "all",
        },
      },
    },
  },
];
