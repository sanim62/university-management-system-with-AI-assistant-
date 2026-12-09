const express = require("express");
const pool = require("../config/db");
const { requireAuth, requireRole } = require("../middleware/auth");
const { getActiveAssignment, requireClassRep, sameClass } = require("../services/classReps");

const router = express.Router();

const TYPES = {
  ct: "CT Notice",
  lab: "Lab Notice",
  project: "Project Notice",
  class: "Class Notice",
};

/** SQL: this notice `n` is meant for student `u` (their class, section and — if set — roll range). */
const NOTICE_IS_FOR_STUDENT = `
  n.department = u.department AND n.session = u.session AND n.term_code = u.year_semester
  AND (n.section IS NULL OR n.section = u.section)
  AND (n.roll_from IS NULL OR (CASE WHEN u.roll ~ '^[0-9]{1,18}$' THEN u.roll::bigint END) BETWEEN n.roll_from AND n.roll_to)`;

function shape(row, me, rep) {
  return {
    id: row.id,
    type: row.notice_type,
    typeLabel: TYPES[row.notice_type],
    title: row.title,
    body: row.body,
    courseCode: row.course_code,
    eventDate: row.event_date_text,
    section: row.section,
    rollFrom: row.roll_from === null ? null : Number(row.roll_from),
    rollTo: row.roll_to === null ? null : Number(row.roll_to),
    authorName: row.author_name,
    authorRoll: row.author_roll,
    authorPosition: row.author_position,
    createdAt: row.created_at,
    // The class's current CR / ACR (and the author) can remove a notice.
    canDelete: row.author_id === me || Boolean(rep && sameClass(rep, row)),
  };
}

function parseRoll(value, label) {
  if (value === undefined || value === null || String(value).trim() === "") return null;
  const raw = String(value).trim();
  if (!/^[0-9]{1,18}$/.test(raw)) throw Object.assign(new Error(`${label} must be a roll number (digits only)`), { status: 400 });
  return raw;
}

/**
 * POST /api/class-notices
 * CR / ACR only. body: { type, title, body, courseCode?, eventDate?, rollFrom?, rollTo? }
 * The audience is the CR / ACR's own class (and section) — it is read from their assignment on
 * the server, never from the request. rollFrom + rollTo optionally narrow it to a roll range,
 * e.g. one lab group.
 */
router.post("/", requireAuth, requireClassRep, async (req, res) => {
  try {
    const type = req.body.type;
    const title = String(req.body.title || "").trim();
    const body = String(req.body.body || "").trim();
    const courseCode = String(req.body.courseCode || "").trim() || null;
    const eventDate = String(req.body.eventDate || "").trim() || null;

    if (!TYPES[type]) return res.status(400).json({ error: `type must be one of: ${Object.keys(TYPES).join(", ")}` });
    if (!title || title.length > 150) return res.status(400).json({ error: "A title of up to 150 characters is required" });
    if (!body || body.length > 5000) return res.status(400).json({ error: "A message of up to 5000 characters is required" });
    if (courseCode && courseCode.length > 20) return res.status(400).json({ error: "Course code is too long" });
    if (eventDate && !/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) return res.status(400).json({ error: "Date must look like 2026-12-31" });

    const rollFrom = parseRoll(req.body.rollFrom, "Roll from");
    const rollTo = parseRoll(req.body.rollTo, "Roll to");
    if ((rollFrom === null) !== (rollTo === null)) {
      return res.status(400).json({ error: "Give both 'Roll from' and 'Roll to', or leave both empty to notify the whole class" });
    }
    if (rollFrom !== null && BigInt(rollFrom) > BigInt(rollTo)) {
      return res.status(400).json({ error: "'Roll from' must not be bigger than 'Roll to'" });
    }

    const rep = req.rep;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const inserted = await client.query(
        `INSERT INTO class_notices
           (notice_type, title, body, course_code, event_date, department, session, term_code, section,
            roll_from, roll_to, author_id, author_position)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         RETURNING id, created_at`,
        [type, title, body, courseCode, eventDate, rep.department, rep.session, rep.term_code, rep.section, rollFrom, rollTo, req.user.id, rep.position]
      );

      const author = await client.query(`SELECT full_name, roll FROM users WHERE id = $1`, [req.user.id]);
      const preview = body.length > 400 ? `${body.slice(0, 397)}...` : body;
      const when = eventDate ? ` Date: ${eventDate}.` : "";
      const course = courseCode ? ` (${courseCode})` : "";

      // One notification per student the notice is meant for (everyone in the class, or the roll range).
      const notified = await client.query(
        `INSERT INTO notifications (user_id, title, body, kind)
         SELECT u.id, $1, $2, 'class_notice'
         FROM users u
         WHERE u.role = 'student' AND u.student_status = 'active' AND u.id <> $3
           AND u.department = $4 AND u.session = $5 AND u.year_semester = $6
           AND ($7::text IS NULL OR u.section = $7)
           AND ($8::bigint IS NULL OR (CASE WHEN u.roll ~ '^[0-9]{1,18}$' THEN u.roll::bigint END) BETWEEN $8::bigint AND $9::bigint)`,
        [
          `[${TYPES[type]}] ${title}`,
          `${preview}${when}${course} — from ${rep.position} ${author.rows[0].full_name} (${author.rows[0].roll})`,
          req.user.id,
          rep.department,
          rep.session,
          rep.term_code,
          rep.section,
          rollFrom,
          rollTo,
        ]
      );
      await client.query("COMMIT");
      return res.status(201).json({ id: inserted.rows[0].id, createdAt: inserted.rows[0].created_at, notifiedCount: notified.rowCount });
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error(err);
    return res.status(500).json({ error: "Could not publish the notice" });
  }
});

/**
 * GET /api/class-notices?type=
 * Students (CR / ACR included): the notices meant for ME — my department, session, term, section
 * and roll. The match is made from my current record in the database, not from the token.
 */
router.get("/", requireAuth, requireRole("student"), async (req, res) => {
  try {
    const type = req.query.type;
    if (type && !TYPES[type]) return res.status(400).json({ error: "Unknown notice type" });

    const result = await pool.query(
      `SELECT n.*, to_char(n.event_date, 'YYYY-MM-DD') AS event_date_text, a.full_name AS author_name, a.roll AS author_roll
       FROM class_notices n
       JOIN users u ON u.id = $1
       JOIN users a ON a.id = n.author_id
       WHERE ${NOTICE_IS_FOR_STUDENT} AND ($2::text IS NULL OR n.notice_type = $2)
       ORDER BY n.created_at DESC
       LIMIT 100`,
      [req.user.id, type || null]
    );
    const rep = await getActiveAssignment(req.user.id);
    return res.json(result.rows.map((row) => shape(row, req.user.id, rep)));
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load notices" });
  }
});

/**
 * GET /api/class-notices/posted?type=
 * CR / ACR only: every notice posted for MY class section (by me or by my CR / ACR partner),
 * so the two can see what has already been announced.
 */
router.get("/posted", requireAuth, requireClassRep, async (req, res) => {
  try {
    const type = req.query.type;
    if (type && !TYPES[type]) return res.status(400).json({ error: "Unknown notice type" });
    const rep = req.rep;
    const result = await pool.query(
      `SELECT n.*, to_char(n.event_date, 'YYYY-MM-DD') AS event_date_text, a.full_name AS author_name, a.roll AS author_roll
       FROM class_notices n JOIN users a ON a.id = n.author_id
       WHERE n.department = $1 AND n.session = $2 AND n.term_code = $3 AND COALESCE(n.section, '') = $4
         AND ($5::text IS NULL OR n.notice_type = $5)
       ORDER BY n.created_at DESC
       LIMIT 100`,
      [rep.department, rep.session, rep.term_code, rep.section || "", type || null]
    );
    return res.json(result.rows.map((row) => shape(row, req.user.id, rep)));
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load posted notices" });
  }
});

/** DELETE /api/class-notices/:id — the author, or the CR / ACR of the same class section. */
router.delete("/:id", requireAuth, requireClassRep, async (req, res) => {
  try {
    const found = await pool.query(
      `SELECT id, author_id, department, session, term_code, section FROM class_notices WHERE id = $1`,
      [req.params.id]
    );
    const notice = found.rows[0];
    if (!notice) return res.status(404).json({ error: "Notice not found" });
    if (notice.author_id !== req.user.id && !sameClass(req.rep, notice)) {
      return res.status(403).json({ error: "You can only remove notices of your own class" });
    }
    await pool.query(`DELETE FROM class_notices WHERE id = $1`, [notice.id]);
    return res.json({ message: "Notice removed" });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not remove the notice" });
  }
});

module.exports = router;
