const express = require("express");
const pool = require("../config/db");
const { requireAuth, requireRole, requireAdminLevel } = require("../middleware/auth");
const { blockedForDepartment } = require("../services/adminScope");
const { POSITIONS, STILL_IN_CLASS, getActiveAssignment, requireClassRep } = require("../services/classReps");

const router = express.Router();

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const PHONE_RE = /^\+?[0-9]{8,15}$/;
const GMAIL_RE = /^[A-Za-z0-9._%+-]+@gmail\.com$/i;

function clean(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function describeClass(c) {
  return `${c.department}, session ${c.session}, term ${c.term_code}${c.section ? `, section ${c.section}` : ""}`;
}

async function notify(db, userId, title, body) {
  await db.query(`INSERT INTO notifications (user_id, title, body, kind) VALUES ($1, $2, $3, 'general')`, [userId, title, body]);
}

/* ============================================================
 * Department admin: promote / demote
 * ============================================================ */

/**
 * GET /api/class-reps/admin/batch?department=&session=&term=
 * Who is CR / ACR of each section of one class, and which seats are still vacant.
 * A class with no sections has a single group; with sections A and B it has one group each.
 */
router.get("/admin/batch", requireAuth, requireAdminLevel("main", "department"), async (req, res) => {
  const department = clean(req.query.department);
  const session = clean(req.query.session);
  const term = clean(req.query.term);
  if (!department || !session || !term) {
    return res.status(400).json({ error: "department, session and term are required" });
  }
  if (blockedForDepartment(req, res, department)) return;

  try {
    const termOk = await pool.query(`SELECT 1 FROM terms WHERE code = $1`, [term]);
    if (termOk.rows.length === 0) return res.status(400).json({ error: `Unknown term "${term}"` });

    const students = await pool.query(
      `SELECT section, count(*)::int AS n FROM users
       WHERE role = 'student' AND student_status = 'active' AND department = $1 AND session = $2 AND year_semester = $3
       GROUP BY section`,
      [department, session, term]
    );
    const reps = await pool.query(
      `SELECT cr.id, cr.position, cr.section, cr.assigned_at,
              u.id AS user_id, u.full_name, u.roll, u.mobile, u.whatsapp, u.contact_email,
              (${STILL_IN_CLASS}) AS effective
       FROM class_representatives cr
       JOIN users u ON u.id = cr.user_id
       WHERE cr.ended_at IS NULL AND cr.department = $1 AND cr.session = $2 AND cr.term_code = $3`,
      [department, session, term]
    );

    const sectioned = students.rows.filter((r) => r.section).sort((a, b) => a.section.localeCompare(b.section));
    const unsectionedCount = students.rows.filter((r) => !r.section).reduce((sum, r) => sum + r.n, 0);
    const studentCount = students.rows.reduce((sum, r) => sum + r.n, 0);

    let groups = [];
    if (studentCount > 0) {
      groups = sectioned.length > 0 ? sectioned.map((r) => ({ section: r.section, studentCount: r.n })) : [{ section: null, studentCount }];
    }
    const holder = (r) => ({
      assignmentId: r.id,
      userId: r.user_id,
      name: r.full_name,
      roll: r.roll,
      mobile: r.mobile,
      whatsapp: r.whatsapp,
      email: r.contact_email,
      assignedAt: r.assigned_at,
    });
    for (const g of groups) {
      for (const position of POSITIONS) {
        const match = reps.rows.find((r) => r.effective && r.position === position && (r.section || "") === (g.section || ""));
        g[position.toLowerCase()] = match ? holder(match) : null;
      }
    }
    // Holders who no longer belong to this class (moved section, went inactive...). Their seat counts as vacant.
    const lapsed = reps.rows.filter((r) => !r.effective).map((r) => ({ ...holder(r), position: r.position, section: r.section }));

    return res.json({ department, session, term, studentCount, unsectionedCount, groups, lapsed });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load class representatives" });
  }
});

/**
 * POST /api/class-reps/admin/promote
 * body: { roll, department, position: 'CR' | 'ACR' }
 * The class and section are taken from the student's own record, so an admin can't promote
 * someone into a class they aren't in.
 */
router.post("/admin/promote", requireAuth, requireAdminLevel("main", "department"), async (req, res) => {
  const roll = clean(req.body.roll);
  const department = clean(req.body.department);
  const position = req.body.position;
  if (!roll || !department || !POSITIONS.includes(position)) {
    return res.status(400).json({ error: "roll, department and position ('CR' or 'ACR') are required" });
  }
  if (blockedForDepartment(req, res, department)) return;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const found = await client.query(
      `SELECT id, full_name, roll, department, session, year_semester, section, student_status, is_verified
       FROM users WHERE role = 'student' AND roll = $1 AND department = $2 FOR UPDATE`,
      [roll, department]
    );
    const student = found.rows[0];
    if (!student) throw new HttpError(404, "No registered student with that roll in that department. The student must have registered an account first.");
    if (!student.is_verified) throw new HttpError(400, "This student has not verified their account yet.");
    if (student.student_status !== "active") throw new HttpError(400, "This student is marked inactive.");
    if (!student.session || !student.year_semester) {
      throw new HttpError(400, "This student has no session or term set. Set it first from Edit Student.");
    }
    if (!student.section) {
      const sectioned = await client.query(
        `SELECT 1 FROM users WHERE role = 'student' AND student_status = 'active' AND department = $1 AND session = $2
           AND year_semester = $3 AND section IS NOT NULL LIMIT 1`,
        [student.department, student.session, student.year_semester]
      );
      if (sectioned.rows.length > 0) {
        throw new HttpError(400, "This class is split into sections but this student has no section. Set their section first from Edit Student.");
      }
    }

    // The student may already hold a seat: block it if it is still valid, clear it if it has lapsed.
    const mine = await client.query(
      `SELECT cr.id, cr.position, cr.department, cr.session, cr.term_code, cr.section, (${STILL_IN_CLASS}) AS effective
       FROM class_representatives cr JOIN users u ON u.id = cr.user_id
       WHERE cr.user_id = $1 AND cr.ended_at IS NULL`,
      [student.id]
    );
    if (mine.rows[0]?.effective) {
      throw new HttpError(409, `${student.full_name} is already the ${mine.rows[0].position} of ${describeClass(mine.rows[0])}. Demote them first.`);
    }
    if (mine.rows[0]) {
      await client.query(
        `UPDATE class_representatives SET ended_at = now(), ended_by = $2, ended_reason = 'lapsed' WHERE id = $1`,
        [mine.rows[0].id, req.user.id]
      );
    }

    // A previous holder of this seat who has since left the class must not block the new one.
    await client.query(
      `UPDATE class_representatives cr SET ended_at = now(), ended_by = $6, ended_reason = 'lapsed'
       FROM users u
       WHERE u.id = cr.user_id AND cr.ended_at IS NULL
         AND cr.department = $1 AND cr.session = $2 AND cr.term_code = $3
         AND COALESCE(cr.section, '') = $4 AND cr.position = $5
         AND NOT (${STILL_IN_CLASS})`,
      [student.department, student.session, student.year_semester, student.section || "", position, req.user.id]
    );

    await client.query(
      `INSERT INTO class_representatives (user_id, position, department, session, term_code, section, assigned_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [student.id, position, student.department, student.session, student.year_semester, student.section, req.user.id]
    );

    await notify(
      client,
      student.id,
      `You are now the ${position} of your class`,
      `The department admin made you ${position === "CR" ? "Class Representative (CR)" : "Assistant Class Representative (ACR)"} for ${describeClass({
        department: student.department,
        session: student.session,
        term_code: student.year_semester,
        section: student.section,
      })}. You can now publish class notices and update your contact details from the sidebar.`
    );

    await client.query("COMMIT");
    return res.status(201).json({
      message: `${student.full_name} (${student.roll}) is now the ${position}.`,
      student: { name: student.full_name, roll: student.roll, section: student.section, term: student.year_semester },
    });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    if (err.code === "23505") {
      // The seat is taken by a current holder — say who, so the admin knows what to demote.
      const taken = await pool
        .query(
          `SELECT u.full_name, u.roll, cr.section FROM class_representatives cr JOIN users u ON u.id = cr.user_id
           JOIN users s ON s.roll = $1 AND s.role = 'student'
           WHERE cr.ended_at IS NULL AND cr.position = $2 AND cr.department = s.department AND cr.session = s.session
             AND cr.term_code = s.year_semester AND COALESCE(cr.section, '') = COALESCE(s.section, '')`,
          [roll, position]
        )
        .catch(() => ({ rows: [] }));
      const who = taken.rows[0];
      return res.status(409).json({
        error: who
          ? `${who.section ? `Section ${who.section}` : "This class"} already has a ${position}: ${who.full_name} (${who.roll}). Demote them first.`
          : `That ${position} seat is already filled. Demote the current ${position} first.`,
      });
    }
    console.error(err);
    return res.status(500).json({ error: "Could not promote this student" });
  } finally {
    client.release();
  }
});

/** POST /api/class-reps/admin/demote  body: { id } — returns one CR / ACR to a normal student. */
router.post("/admin/demote", requireAuth, requireAdminLevel("main", "department"), async (req, res) => {
  const id = Number(req.body.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: "id is required" });

  try {
    const found = await pool.query(
      `SELECT cr.id, cr.user_id, cr.position, cr.department, cr.session, cr.term_code, cr.section, u.full_name, u.roll
       FROM class_representatives cr JOIN users u ON u.id = cr.user_id
       WHERE cr.id = $1 AND cr.ended_at IS NULL`,
      [id]
    );
    const row = found.rows[0];
    if (!row) return res.status(404).json({ error: "That assignment no longer exists" });
    if (blockedForDepartment(req, res, row.department)) return;

    await pool.query(`UPDATE class_representatives SET ended_at = now(), ended_by = $2, ended_reason = 'demoted' WHERE id = $1`, [id, req.user.id]);
    await notify(pool, row.user_id, `You are no longer the ${row.position}`, `The department admin ended your ${row.position} role. Thank you for serving your class.`);
    return res.json({ message: `${row.full_name} (${row.roll}) is a normal student again.` });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not demote" });
  }
});

/** POST /api/class-reps/admin/demote-batch  body: { department, session, term } — end of the semester. */
router.post("/admin/demote-batch", requireAuth, requireAdminLevel("main", "department"), async (req, res) => {
  const department = clean(req.body.department);
  const session = clean(req.body.session);
  const term = clean(req.body.term);
  if (!department || !session || !term) return res.status(400).json({ error: "department, session and term are required" });
  if (blockedForDepartment(req, res, department)) return;

  try {
    const ended = await pool.query(
      `UPDATE class_representatives SET ended_at = now(), ended_by = $4, ended_reason = 'batch_demoted'
       WHERE ended_at IS NULL AND department = $1 AND session = $2 AND term_code = $3
       RETURNING user_id, position`,
      [department, session, term, req.user.id]
    );
    for (const r of ended.rows) {
      await notify(pool, r.user_id, `You are no longer the ${r.position}`, `The term has ended, so your ${r.position} role is over. Thank you for serving your class.`);
    }
    return res.json({ demotedCount: ended.rows.length, message: `${ended.rows.length} CR / ACR returned to normal students.` });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not demote this class" });
  }
});

/* ============================================================
 * Teacher: who are the CR / ACR of the classes I teach
 * ============================================================ */

/**
 * GET /api/class-reps/teacher
 * Faculty only. For every class (department + session + term) the teacher is assigned to, the
 * CR and ACR of each section with their contact details. Vacant seats are listed too.
 */
router.get("/teacher", requireAuth, requireRole("faculty"), async (req, res) => {
  try {
    const batches = await pool.query(
      `SELECT DISTINCT co.department, co.session, co.term_code, tm.order_index, tm.label AS term_label
       FROM course_offering_teachers cot
       JOIN course_offerings co ON co.id = cot.offering_id
       LEFT JOIN terms tm ON tm.code = co.term_code
       WHERE cot.teacher_user_id = $1
         AND EXISTS (SELECT 1 FROM users s WHERE s.role = 'student' AND s.student_status = 'active'
                       AND s.department = co.department AND s.session = co.session AND s.year_semester = co.term_code)
       ORDER BY co.department, co.session, tm.order_index`,
      [req.user.id]
    );
    if (batches.rows.length === 0) return res.json([]);

    const dep = batches.rows.map((b) => b.department);
    const ses = batches.rows.map((b) => b.session);
    const trm = batches.rows.map((b) => b.term_code);

    const sections = await pool.query(
      `SELECT b.department, b.session, b.term_code, array_agg(DISTINCT s.section ORDER BY s.section) FILTER (WHERE s.section IS NOT NULL) AS sections
       FROM unnest($1::text[], $2::text[], $3::text[]) AS b(department, session, term_code)
       JOIN users s ON s.role = 'student' AND s.student_status = 'active'
        AND s.department = b.department AND s.session = b.session AND s.year_semester = b.term_code
       GROUP BY b.department, b.session, b.term_code`,
      [dep, ses, trm]
    );
    const reps = await pool.query(
      `SELECT cr.department, cr.session, cr.term_code, cr.position, cr.section,
              u.full_name, u.roll, u.mobile, u.whatsapp, u.contact_email
       FROM class_representatives cr
       JOIN users u ON u.id = cr.user_id
       JOIN unnest($1::text[], $2::text[], $3::text[]) AS b(department, session, term_code)
         ON b.department = cr.department AND b.session = cr.session AND b.term_code = cr.term_code
       WHERE cr.ended_at IS NULL AND ${STILL_IN_CLASS}`,
      [dep, ses, trm]
    );

    const key = (o) => `${o.department}|${o.session}|${o.term_code}`;
    const out = batches.rows.map((b) => {
      const secRow = sections.rows.find((s) => key(s) === key(b));
      const sectionList = secRow?.sections?.length ? secRow.sections : [null];
      return {
        department: b.department,
        session: b.session,
        term: b.term_code,
        termLabel: b.term_label,
        sections: sectionList.map((section) => ({
          section,
          seats: POSITIONS.map((position) => {
            const r = reps.rows.find((x) => key(x) === key(b) && x.position === position && (x.section || "") === (section || ""));
            return {
              position,
              rep: r ? { name: r.full_name, roll: r.roll, section: r.section, mobile: r.mobile, whatsapp: r.whatsapp, email: r.contact_email } : null,
            };
          }),
        })),
      };
    });
    return res.json(out);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load class representatives" });
  }
});

/* ============================================================
 * CR / ACR: my role and my contact details
 * ============================================================ */

/**
 * GET /api/class-reps/me
 * Anyone logged in. { isRep: false } for everyone except a current CR / ACR — the dashboard
 * uses this to decide whether to show the CR menu (so a newly promoted student sees it
 * without logging in again).
 */
router.get("/me", requireAuth, async (req, res) => {
  try {
    if (req.user.role !== "student") return res.json({ isRep: false });
    const rep = await getActiveAssignment(req.user.id);
    if (!rep) return res.json({ isRep: false });

    const profile = await pool.query(
      `SELECT full_name, roll, department, session, year_semester, section, mobile, whatsapp, contact_email FROM users WHERE id = $1`,
      [req.user.id]
    );
    const audience = await pool.query(
      `SELECT count(*)::int AS n FROM users
       WHERE role = 'student' AND student_status = 'active' AND department = $1 AND session = $2 AND year_semester = $3
         AND ($4::text IS NULL OR section = $4)`,
      [rep.department, rep.session, rep.term_code, rep.section]
    );
    const partner = await pool.query(
      `SELECT cr.position, u.full_name, u.roll
       FROM class_representatives cr JOIN users u ON u.id = cr.user_id
       WHERE cr.ended_at IS NULL AND cr.id <> $1 AND cr.department = $2 AND cr.session = $3 AND cr.term_code = $4
         AND COALESCE(cr.section, '') = $5 AND ${STILL_IN_CLASS}`,
      [rep.id, rep.department, rep.session, rep.term_code, rep.section || ""]
    );
    const p = profile.rows[0];
    return res.json({
      isRep: true,
      position: rep.position,
      department: rep.department,
      session: rep.session,
      term: rep.term_code,
      section: rep.section,
      studentsInClass: audience.rows[0].n,
      partner: partner.rows[0] ? { position: partner.rows[0].position, name: partner.rows[0].full_name, roll: partner.rows[0].roll } : null,
      profile: { fullName: p.full_name, roll: p.roll, mobile: p.mobile, whatsapp: p.whatsapp, contactEmail: p.contact_email },
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load your CR / ACR details" });
  }
});

/**
 * PATCH /api/class-reps/me/contact
 * body: { mobile?, whatsapp?, contactEmail? } — an empty string clears a field.
 * Name, roll, department and section are not editable here: they come from the university record.
 */
router.patch("/me/contact", requireAuth, requireClassRep, async (req, res) => {
  const fields = [];
  const params = [];
  let i = 1;

  const phone = (key, column, label) => {
    if (req.body[key] === undefined) return null;
    const raw = String(req.body[key] || "").replace(/[\s\-()]/g, "");
    if (raw && !PHONE_RE.test(raw)) return `${label} must be 8–15 digits, optionally starting with +`;
    fields.push(`${column} = $${i++}`);
    params.push(raw || null);
    return null;
  };
  const problem =
    phone("mobile", "mobile", "Mobile number") ||
    phone("whatsapp", "whatsapp", "WhatsApp number") ||
    (() => {
      if (req.body.contactEmail === undefined) return null;
      const raw = String(req.body.contactEmail || "").trim();
      if (raw && !GMAIL_RE.test(raw)) return "Gmail must be a valid @gmail.com address";
      fields.push(`contact_email = $${i++}`);
      params.push(raw ? raw.toLowerCase() : null);
      return null;
    })();
  if (problem) return res.status(400).json({ error: problem });
  if (fields.length === 0) return res.status(400).json({ error: "Nothing to update" });

  try {
    params.push(req.user.id);
    const result = await pool.query(
      `UPDATE users SET ${fields.join(", ")} WHERE id = $${i} RETURNING mobile, whatsapp, contact_email`,
      params
    );
    const r = result.rows[0];
    return res.json({ mobile: r.mobile, whatsapp: r.whatsapp, contactEmail: r.contact_email });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not save your contact details" });
  }
});

module.exports = router;
