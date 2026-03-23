/**
 * parsers/pdf.js — bank statement PDF parser
 *
 * Strategy: extract all text, then run a set of pattern matchers that
 * cover common bank statement table formats.
 */

import fs from "fs/promises";

// Transaction row patterns (date, amount, description in various orders)
const PATTERNS = [
  // DATE  DESCRIPTION  AMOUNT  (most common US bank format)
  /(\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{2,4})\s{2,}(.+?)\s{2,}(-?\$?[\d,]+\.\d{2})/g,
  // DATE  AMOUNT  DESCRIPTION
  /(\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{2,4})\s+(-?\$?[\d,]+\.\d{2})\s+(.+)/g,
  // ISO DATE  DESCRIPTION  AMOUNT
  /(\d{4}-\d{2}-\d{2})\s{2,}(.+?)\s{2,}(-?\$?[\d,]+\.\d{2})/g,
];

function parseDate(raw) {
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const parts = raw.split(/[\/\-\.]/);
  if (parts.length === 3) {
    let [a, b, c] = parts.map(Number);
    // Year last
    if (c > 31) {
      const month = a <= 12 ? a : b;
      const day   = a <= 12 ? b : a;
      return `${c}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
    // Year first
    if (a > 31) {
      return `${a}-${String(b).padStart(2, "0")}-${String(c).padStart(2, "0")}`;
    }
    // Assume MM/DD/YY
    const year = c < 100 ? (c < 50 ? 2000 + c : 1900 + c) : c;
    return `${year}-${String(a).padStart(2, "0")}-${String(b).padStart(2, "0")}`;
  }
  return null;
}

function parseAmount(raw) {
  const cleaned = String(raw).replace(/[$,\s]/g, "");
  return parseFloat(cleaned);
}

export async function parsePDF(filePath) {
  let text;
  try {
    const { default: pdfParse } = await import("pdf-parse");
    const buf = await fs.readFile(filePath);
    const result = await pdfParse(buf);
    text = result.text;
  } catch (err) {
    throw new Error(`Failed to read PDF: ${err.message}. Make sure the file is a digital (not scanned) PDF.`);
  }

  const transactions = [];
  const seen = new Set();

  for (const pattern of PATTERNS) {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(text)) !== null) {
      const [, field1, field2, field3] = match;

      // Determine which field is date, description, amount
      let date, description, amount;

      const amtTest = /^-?\$?[\d,]+\.\d{2}$/;
      if (amtTest.test(field3)) {
        // DATE DESCRIPTION AMOUNT or DATE AMOUNT DESCRIPTION
        date = parseDate(field1);
        if (amtTest.test(field2)) {
          amount = parseAmount(field2);
          description = field3.trim();
        } else {
          description = field2.trim();
          amount = parseAmount(field3);
        }
      } else {
        continue;
      }

      if (!date || isNaN(amount)) continue;
      const key = `${date}|${amount}|${description.slice(0, 20)}`;
      if (seen.has(key)) continue;
      seen.add(key);

      transactions.push({ date, amount, description });
    }
  }

  // Sort by date
  transactions.sort((a, b) => b.date.localeCompare(a.date));
  return transactions;
}
