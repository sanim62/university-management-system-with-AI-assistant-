const crypto = require("crypto");
require("dotenv").config();

/**
 * Tamper-evidence for document approvals.
 *
 * When a reviewer approves a document we compute an HMAC-SHA256 "seal" over
 * the facts that make the approval meaningful: which request, which exact
 * file (by SHA-256), who decided, what they decided, and when. The seal is
 * stored with the row. Anyone can later ask the server to re-verify a
 * verification code: the server recomputes the seal from the stored fields
 * and re-hashes the stored file. If someone edits the database row (a
 * different reviewer, a different date) or swaps the file, the seal or the
 * file hash stops matching and the document is reported as NOT intact.
 *
 * The HMAC key never leaves the server, so a seal cannot be forged by
 * someone who only has database write access.
 */

function getSecret() {
  const secret = process.env.VERIFICATION_SEAL_SECRET || process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("VERIFICATION_SEAL_SECRET (or JWT_SECRET) must be set to seal document approvals");
  }
  return secret;
}

function sha256Hex(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

/**
 * @param {object} p
 * @param {number} p.requestId
 * @param {string} p.fileSha256
 * @param {number} p.reviewerId
 * @param {string} p.decision      'approved'
 * @param {Date|string} p.decidedAt
 * @param {string} p.title
 */
function computeSeal({ requestId, fileSha256, reviewerId, decision, decidedAt, title }) {
  const iso = decidedAt instanceof Date ? decidedAt.toISOString() : new Date(decidedAt).toISOString();
  // JSON array: unambiguous encoding, so field boundaries can't be shifted
  // (e.g. a title that contains the delimiter).
  const payload = JSON.stringify([requestId, fileSha256, reviewerId, decision, iso, title]);
  return crypto.createHmac("sha256", getSecret()).update(payload).digest("hex");
}

/** Constant-time comparison of two hex digests. */
function sealsMatch(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const ba = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  if (ba.length === 0 || ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// No I, O, 0, 1 — avoids characters people misread when copying a code by hand.
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** Human-friendly, unguessable code, e.g. KUET-7F3K-9QXD-M2RA (32^12 ≈ 1.2e18 possibilities). */
function generateVerificationCode() {
  const chars = [];
  for (let i = 0; i < 12; i++) chars.push(CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]);
  const s = chars.join("");
  return `KUET-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
}

function normalizeCode(input) {
  return String(input || "").trim().toUpperCase();
}

module.exports = { sha256Hex, computeSeal, sealsMatch, generateVerificationCode, normalizeCode };
