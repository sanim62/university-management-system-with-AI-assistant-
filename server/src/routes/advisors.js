const express = require("express");
const pool = require("../config/db");
const { requireAuth, requireRole, requireAdminLevel } = require("../middleware/auth");
const { blockedForDepartment } = require("../services/adminScope");
const { cgpaByRoll, notifyUsers } = require("../services/supervision");

const router = express.Router();

function clean(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Splits "2207001, 2207002\n2207003" into distinct rolls. */
function parseRolls(value) {
  const list = Array.isArray(value) ? value : String(value || "").split(/[\s,;]+/);
  return [...new Set(list.map((r) => String(r).trim()).filter(Boolean))];
}

function studentShape(row, cgpa) {
  return {
    userId: row.id,
    name: row.full_name,
    roll: row.roll,
    batch: row.session,
    term: row.year_semester,
    status: row.student_status,
    department: row.department,
    cgpa: cgpa[row.roll] ?? null,
  };
}

/* ============================================================
 * Department admin: promote advisors, place students under them
 * ============================================================ */

/** GET /api/advisors/admin/overview?department= — advisors of the department and the teachers who could become one. */
router.get("/admin/overview", requireAuth, requireAdminLevel("main", "department"), async (req, res) => {
  const department = clean(req.query.department);
  if (!department) return res.status(400).json({ error: "department is required" });
  if (blockedForDepartment(req, res, department)) return;
  try {
    const advisors = await pool.query(
      `SELECT a.id, a.user_id, u.full_name, u.position, u.email,
              (SELECT count(*) FROM advisor_students s WHERE s.advisor_user_id = a.user_id)::int AS advisee_count
       FROM advisors a JOIN users u ON u.id = a.user_id
       WHERE a.department = $1 ORDER BY u.full_name`,
      [department]
    );
    const candidates = await pool.query(
      `SELECT u.id, u.full_name, u.position, u.email FROM users u
       WHERE u.role = 'faculty' AND u.is_verified AND u.department = $1
         AND NOT EXISTS (SELECT 1 FROM advisors a WHERE a.user_id = u.id)
       ORDER BY u.full_name`,
      [department]
    );
    return res.json({
      advisors: advisors.rows.map((a) => ({
        id: a.id, userId: a.user_id, name: a.full_name, position: a.position, email: a.email, adviseeCount: a.advisee_count,
      })),
      candidates: candidates.rows.map((c) => ({ userId: c.id, name: c.full_name, position: c.position, email: c.email })),
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load advisors" });
  }
});

/** POST /api/advisors/admin/promote  body: { userId } — makes a teacher of the department an advisor. */
router.post("/admin/promote", requireAuth, requireAdminLevel("main", "department"), async (req, res) => {
  const userId = Number(req.body.userId);
  if (!Number.isInteger(userId)) return res.status(400).json({ error: "userId is required" });
  try {
    const found = await pool.query(`SELECT id, full_name, department, role, is_verified FROM users WHERE id = $1`, [userId]);
    const teacher = found.rows[0];
    if (!teacher || teacher.role !== "faculty") return res.status(404).json({ error: "That teacher was not found" });
    if (!teacher.is_verified) return res.status(400).json({ error: "This teacher has not verified their account yet" });
    if (blockedForDepartment(req, res, teacher.department)) return;

    await pool.query(`INSERT INTO advisors (user_id, department, assigned_by) VALUES ($1, $2, $3)`, [teacher.id, teacher.department, req.user.id]);
    await notifyUsers(pool, [teacher.id], "You are now an Advisor", "The department admin made you an advisor. Open My Advisees to see the students placed under you.");
    return res.status(201).json({ message: `${teacher.full_name} is now an advisor.` });
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: "This teacher is already an advisor" });
    console.error(err);
    return res.status(500).json({ error: "Could not promote this teacher" });
  }
});

/** POST /api/advisors/admin/demote  body: { id } — removes the advisor role; their students become unassigned. */
router.post("/admin/demote", requireAuth, requireAdminLevel("main", "department"), async (req, res) => {
  const id = Number(req.body.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: "id is required" });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const found = await client.query(`SELECT a.id, a.user_id, a.department, u.full_name FROM advisors a JOIN users u ON u.id = a.user_id WHERE a.id = $1 FOR UPDATE`, [id]);
    const advisor = found.rows[0];
    if (!advisor) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "That advisor no longer exists" });
    }
    if (blockedForDepartment(req, res, advisor.department)) {
      await client.query("ROLLBACK");
      return;
    }
    const released = await client.query(`DELETE FROM advisor_students WHERE advisor_user_id = $1 RETURNING student_user_id`, [advisor.user_id]);
    await client.query(`DELETE FROM advisors WHERE id = $1`, [id]);
    await notifyUsers(client, [advisor.user_id], "You are no longer an Advisor", "The department admin ended your advisor role.");
    await notifyUsers(client, released.rows.map((r) => r.student_user_id), "Your advisor changed", `${advisor.full_name} is no longer your advisor. The department admin will assign a new one.`);
    await client.query("COMMIT");
    return res.json({ message: `${advisor.full_name} is no longer an advisor.`, releasedStudents: released.rowCount });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error(err);
    return res.status(500).json({ error: "Could not remove this advisor" });
  } finally {
    client.release();
  }
});

/** GET /api/advisors/admin/advisees?advisorUserId= — the students under one advisor. */
router.get("/admin/advisees", requireAuth, requireAdminLevel("main", "department"), async (req, res) => {
  const advisorUserId = Number(req.query.advisorUserId);
  if (!Number.isInteger(advisorUserId)) return res.status(400).json({ error: "advisorUserId is required" });
  try {
    const advisor = await pool.query(`SELECT department FROM advisors WHERE user_id = $1`, [advisorUserId]);
    if (!advisor.rows[0]) return res.status(404).json({ error: "That advisor no longer exists" });
    if (blockedForDepartment(req, res, advisor.rows[0].department)) return;

    const students = await pool.query(
      `SELECT u.id, u.full_name, u.roll, u.session, u.year_semester, u.student_status, u.department
       FROM advisor_students s JOIN users u ON u.id = s.student_user_id
       WHERE s.advisor_user_id = $1 ORDER BY u.session, u.roll`,
      [advisorUserId]
    );
    const cgpa = await cgpaByRoll(students.rows.map((s) => s.roll));
    return res.json(students.rows.map((s) => studentShape(s, cgpa)));
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load advisees" });
  }
});

/**
 * POST /api/advisors/admin/assign
 * body: { advisorUserId, department, session, rolls }  (rolls: array, or text separated by spaces / commas / lines)
 * Each roll must belong to a student of that department AND batch. A student already under
 * another advisor is moved. The reply says what happened to every roll.
 */
router.post("/admin/assign", requireAuth, requireAdminLevel("main", "department"), async (req, res) => {
  const advisorUserId = Number(req.body.advisorUserId);
  const department = clean(req.body.department);
  const session = clean(req.body.session);
  const rolls = parseRolls(req.body.rolls);
  if (!Number.isInteger(advisorUserId) || !department || !session || rolls.length === 0) {
    return res.status(400).json({ error: "advisor, department, batch and at least one roll are required" });
  }
  if (rolls.length > 200) return res.status(400).json({ error: "Please assign at most 200 students at a time" });
  if (blockedForDepartment(req, res, department)) return;

  const client = await pool.connect();
  try {
    const advisor = await client.query(`SELECT a.department, u.full_name FROM advisors a JOIN users u ON u.id = a.user_id WHERE a.user_id = $1`, [advisorUserId]);
    if (!advisor.rows[0]) return res.status(404).json({ error: "Promote this teacher to advisor first" });
    if (advisor.rows[0].department !== department) {
      return res.status(400).json({ error: `This advisor belongs to ${advisor.rows[0].department}, not ${department}` });
    }

    await client.query("BEGIN");
    const results = [];
    const placed = [];
    for (const roll of rolls) {
      const found = await client.query(
        `SELECT u.id, u.full_name, s.advisor_user_id AS current_advisor
         FROM users u LEFT JOIN advisor_students s ON s.student_user_id = u.id
         WHERE u.role = 'student' AND u.roll = $1 AND u.department = $2 AND u.session = $3`,
        [roll, department, session]
      );
      const student = found.rows[0];
      if (!student) {
        results.push({ roll, ok: false, message: `No registered student with this roll in ${department}, batch ${session}` });
        continue;
      }
      if (student.current_advisor === advisorUserId) {
        results.push({ roll, name: student.full_name, ok: true, message: "Already under this advisor" });
        continue;
      }
      await client.query(
        `INSERT INTO advisor_students (advisor_user_id, student_user_id, assigned_by) VALUES ($1, $2, $3)
         ON CONFLICT (student_user_id) DO UPDATE SET advisor_user_id = EXCLUDED.advisor_user_id, assigned_by = EXCLUDED.assigned_by, assigned_at = now()`,
        [advisorUserId, student.id, req.user.id]
      );
      placed.push(student.id);
      results.push({ roll, name: student.full_name, ok: true, message: student.current_advisor ? "Moved from another advisor" : "Assigned" });
    }
    await notifyUsers(client, placed, "You have an advisor", `${advisor.rows[0].full_name} is your advisor.`);
    await client.query("COMMIT");
    return res.json({ assignedCount: placed.length, results });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error(err);
    return res.status(500).json({ error: "Could not assign students" });
  } finally {
    client.release();
  }
});

/** POST /api/advisors/admin/unassign  body: { studentUserId } */
router.post("/admin/unassign", requireAuth, requireAdminLevel("main", "department"), async (req, res) => {
  const studentUserId = Number(req.body.studentUserId);
  if (!Number.isInteger(studentUserId)) return res.status(400).json({ error: "studentUserId is required" });
  try {
    const found = await pool.query(
      `SELECT u.department, u.full_name FROM advisor_students s JOIN users u ON u.id = s.student_user_id WHERE s.student_user_id = $1`,
      [studentUserId]
    );
    if (!found.rows[0]) return res.status(404).json({ error: "This student has no advisor" });
    if (blockedForDepartment(req, res, found.rows[0].department)) return;
    await pool.query(`DELETE FROM advisor_students WHERE student_user_id = $1`, [studentUserId]);
    return res.json({ message: `${found.rows[0].full_name} no longer has an advisor.` });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not remove this student" });
  }
});

/* ============================================================
 * Teacher: my advisees
 * ============================================================ */

/** GET /api/advisors/me — is this teacher an advisor? (the dashboard decides whether to show the menu) */
router.get("/me", requireAuth, async (req, res) => {
  try {
    if (req.user.role !== "faculty") return res.json({ isAdvisor: false });
    const result = await pool.query(
      `SELECT a.id, (SELECT count(*) FROM advisor_students s WHERE s.advisor_user_id = a.user_id)::int AS advisee_count
       FROM advisors a WHERE a.user_id = $1`,
      [req.user.id]
    );
    return res.json({ isAdvisor: result.rows.length > 0, adviseeCount: result.rows[0]?.advisee_count || 0 });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load advisor details" });
  }
});

/**
 * GET /api/advisors/me/advisees?roll=
 * An advisor sees only the students placed under them. With ?roll= it searches for that one
 * student; otherwise it lists them all. Each row: name, roll, batch, current term, status, current CGPA.
 */
router.get("/me/advisees", requireAuth, requireRole("faculty"), async (req, res) => {
  try {
    const advisor = await pool.query(`SELECT 1 FROM advisors WHERE user_id = $1`, [req.user.id]);
    if (!advisor.rows[0]) return res.status(403).json({ error: "You are not an advisor" });

    const roll = clean(req.query.roll);
    const students = await pool.query(
      `SELECT u.id, u.full_name, u.roll, u.session, u.year_semester, u.student_status, u.department
       FROM advisor_students s JOIN users u ON u.id = s.student_user_id
       WHERE s.advisor_user_id = $1 AND ($2::text IS NULL OR u.roll = $2)
       ORDER BY u.session, u.roll`,
      [req.user.id, roll]
    );
    if (roll && students.rows.length === 0) {
      return res.status(404).json({ error: "This roll is not one of your advisees" });
    }
    const cgpa = await cgpaByRoll(students.rows.map((s) => s.roll));
    return res.json(students.rows.map((s) => studentShape(s, cgpa)));
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load your advisees" });
  }
});

module.exports = router;
