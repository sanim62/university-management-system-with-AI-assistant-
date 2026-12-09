/**
 * Class representatives (CR / ACR).
 *
 * A CR / ACR is a normal student plus a row in class_representatives. The row only
 * counts ("effective") while the student still belongs to the class it was made for:
 * same department, session, term and section, and still an active student. So when a
 * batch is promoted, or a student is moved to another section, the role stops working
 * by itself — there is no stale permission to forget about.
 */
const pool = require("../config/db");

const POSITIONS = ["CR", "ACR"];

/** SQL fragment: the student `u` still belongs to the class assignment `cr` was made for. */
const STILL_IN_CLASS = `
  u.role = 'student' AND u.student_status = 'active'
  AND u.department = cr.department AND u.session = cr.session
  AND u.year_semester = cr.term_code
  AND COALESCE(u.section, '') = COALESCE(cr.section, '')`;

/** The student's current, effective CR / ACR assignment, or null. */
async function getActiveAssignment(userId, db = pool) {
  const result = await db.query(
    `SELECT cr.id, cr.position, cr.department, cr.session, cr.term_code, cr.section, cr.assigned_at
     FROM class_representatives cr
     JOIN users u ON u.id = cr.user_id
     WHERE cr.user_id = $1 AND cr.ended_at IS NULL AND ${STILL_IN_CLASS}`,
    [userId]
  );
  return result.rows[0] || null;
}

/** Route guard: only a current CR / ACR passes. Sets req.rep. Use AFTER requireAuth. */
async function requireClassRep(req, res, next) {
  try {
    if (!req.user || req.user.role !== "student") {
      return res.status(403).json({ error: "Only a CR or ACR can do this" });
    }
    const rep = await getActiveAssignment(req.user.id);
    if (!rep) return res.status(403).json({ error: "You are not a CR or ACR of your class right now" });
    req.rep = rep;
    return next();
  } catch (err) {
    console.error("CR lookup failed:", err);
    return res.status(500).json({ error: "Could not verify your CR / ACR role" });
  }
}

/** True when two assignments / notices are for the same class section. */
function sameClass(a, b) {
  return (
    a.department === b.department &&
    a.session === b.session &&
    a.term_code === b.term_code &&
    (a.section || "") === (b.section || "")
  );
}

module.exports = { POSITIONS, STILL_IN_CLASS, getActiveAssignment, requireClassRep, sameClass };
