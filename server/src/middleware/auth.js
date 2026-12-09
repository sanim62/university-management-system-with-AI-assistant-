const jwt = require("jsonwebtoken");
const pool = require("../config/db");
const { LABELS, normalizeScope } = require("../services/adminScope");
require("dotenv").config();

/**
 * Verifies the JWT, then re-reads the account's CURRENT role and admin type
 * from the database. A token can live for days, so trusting the role inside
 * it would let a revoked admin keep admin powers (and make a newly granted
 * one wait for a re-login). One indexed lookup per request is the price.
 *
 * Sets req.user (token payload, with the live role) and, for admins,
 * req.adminScope = { level: 'main'|'department'|'administrative', department }.
 */
async function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;

  if (!token) {
    return res.status(401).json({ error: "Missing or invalid Authorization header" });
  }

  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch (err) {
    return res.status(401).json({ error: "Invalid or expired token" });
  }

  try {
    const result = await pool.query(
      `SELECT role, admin_level, admin_department FROM users WHERE id = $1`,
      [payload.id]
    );
    const row = result.rows[0];
    if (!row) return res.status(401).json({ error: "This account no longer exists" });

    // payload carries: id, role, roll, department, session, year_semester
    req.user = { ...payload, role: row.role };
    req.adminScope = row.role === "admin" ? normalizeScope(row) : null;
    return next();
  } catch (err) {
    console.error("Auth lookup failed:", err);
    return res.status(500).json({ error: "Could not verify your account" });
  }
}

/** Usage: requireRole('admin') or requireRole('admin', 'faculty') */
function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: "Not authenticated" });
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: "Insufficient role for this action" });
    }
    next();
  };
}

/**
 * Admin-only, and only for the listed admin types.
 * Usage: requireAdminLevel('main', 'department')
 */
function requireAdminLevel(...levels) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: "Not authenticated" });
    if (req.user.role !== "admin" || !req.adminScope) {
      return res.status(403).json({ error: "Insufficient role for this action" });
    }
    if (!levels.includes(req.adminScope.level)) {
      return res.status(403).json({
        error: `${LABELS[req.adminScope.level]}s can't do this. It is available to: ${levels.map((l) => LABELS[l]).join(", ")}.`,
      });
    }
    next();
  };
}

module.exports = { requireAuth, requireRole, requireAdminLevel };
