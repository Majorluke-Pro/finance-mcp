/**
 * parsers/ofx.js — OFX / QFX parser
 *
 * OFX is a semi-structured text format. We use regex-based parsing rather
 * than a full XML parser because older OFX files (1.x) are not valid XML.
 */

import fs from "fs/promises";
import crypto from "crypto";

function extractTag(text, tag) {
  const m = new RegExp(`<${tag}>([^<\\n]+)`, "i").exec(text);
  return m ? m[1].trim() : null;
}

function extractBlock(text, tag) {
  const m = new RegExp(`<${tag}>[\\s\\S]*?<\\/${tag}>`, "gi").exec(text);
  return m ? m[0] : null;
}

function extractAllBlocks(text, tag) {
  const re = new RegExp(`<${tag}>[\\s\\S]*?<\\/${tag}>`, "gi");
  return [...text.matchAll(re)].map((m) => m[0]);
}

function parseOFXDate(raw) {
  if (!raw) return null;
  // Format: YYYYMMDDHHMMSS[.mmm][+offset]
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(raw.trim());
  if (!m) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

export async function parseOFX(filePath) {
  const raw = await fs.readFile(filePath, "utf8");

  // Strip OFX 1.x headers (everything before first <OFX> tag)
  const ofxStart = raw.indexOf("<OFX>");
  const content  = ofxStart >= 0 ? raw.slice(ofxStart) : raw;

  // Account info
  const acctBlock = extractBlock(content, "BANKACCTFROM") ?? extractBlock(content, "CCACCTFROM");
  const account = acctBlock ? {
    id:          extractTag(acctBlock, "ACCTID") ?? "unknown",
    type:        extractTag(acctBlock, "ACCTTYPE") ?? "CHECKING",
    description: extractTag(acctBlock, "BANKID") ?? extractTag(acctBlock, "ACCTID") ?? "Unknown",
    currency:    extractTag(content, "CURDEF") ?? "USD",
    balance:     parseFloat(extractTag(extractBlock(content, "LEDGERBAL") ?? "", "BALAMT") ?? "0"),
  } : null;

  // Transactions
  const txBlocks = extractAllBlocks(content, "STMTTRN");
  const transactions = txBlocks.map((block) => {
    const id     = extractTag(block, "FITID");
    const type   = extractTag(block, "TRNTYPE") ?? "OTHER";
    const rawAmt = extractTag(block, "TRNAMT") ?? "0";
    let amount   = parseFloat(rawAmt);
    // Some banks flip sign for debits
    if (type === "DEBIT" && amount > 0) amount = -amount;

    const date = parseOFXDate(extractTag(block, "DTPOSTED") ?? extractTag(block, "DTUSER") ?? "");
    const description = [
      extractTag(block, "NAME"),
      extractTag(block, "MEMO"),
    ].filter(Boolean).join(" — ") || "Unknown";

    return {
      id: id ?? crypto.createHash("md5").update(`${date}|${amount}|${description}`).digest("hex"),
      date,
      amount,
      description,
      category: null,
    };
  }).filter((t) => t.date != null);

  return { transactions, account };
}
