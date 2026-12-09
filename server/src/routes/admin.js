const express = require("express");
const pool = require("../config/db");
const { requireAuth, requireAdminLevel } = require("../middleware/auth");
const { CAPABILITIES, LABELS, blockedForDepartment } = require("../services/adminScope");

const router = express.Router();

/**
 * Who may create a record for whom:
 *   main            anyone
 *   department      only people of their own department
 *   administrative  only university-level staff (no department, never a student)
 */
function preVerificationDenied(scope, { role, department }) {
  if (scope.level === "main") return null;
  if (scope.level === "department") {
    return department === scope.department
      ? null
      : `Department admins can only add records for their own department (${scope.department}).`;
  }
  if (role === "student" || department) {
    return "Administrative admins can only add university-level staff records (no department). Records for a department are added by that department's admin.";
  }
  return null;
}

/**
 * POST /api/admin/pre-verifications
 * Admin-only. Seeds an identity record BEFORE the person registers.
 * Deliberately accepts NO email field — email is only ever attached
 * by the person themselves at registration time.
 *
 * Student body:  { role: 'student', fullName, roll, hallName, mobile, department, session, yearSemester }
 * Faculty body:  { role: 'faculty'|'other', fullName, position, department }
 */
router.post("/pre-verifications", requireAuth, requireAdminLevel("main", "department", "administrative"), async (req, res) => {
  const { role, fullName, roll, hallName, mobile, position, department, session, yearSemester, section } =
    req.body;
  const denied = preVerificationDenied(req.adminScope, { role, department: department || null });
  if (denied) return res.status(403).json({ error: denied });

  if (!role || !fullName) {
    return res.status(400).json({ error: "role and fullName are required" });
  }
  if (!["student", "faculty", "other"].includes(role)) {
    return res.status(400).json({ error: "role must be one of: student, faculty, other" });
  }
  if (role === "student" && !roll) {
    return res.status(400).json({ error: "roll is required for student pre-verification records" });
  }
  if (role !== "student" && !position) {
    return res
      .status(400)
      .json({ error: "position is required for faculty/other pre-verification records" });
  }

  try {
    const result = await pool.query(
      `INSERT INTO pre_verifications
        (role, full_name, roll, hall_name, mobile, position, department, session, year_semester, section)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       RETURNING id, role, full_name, roll, position, used, created_at`,
      [
        role,
        fullName,
        roll || null,
        hallName || null,
        mobile || null,
        position || null,
        department || null,
        session || null,
        yearSemester || null,
        section || null,
      ]
    );
    return res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not create pre-verification record" });
  }
});

/** GET /api/admin/pre-verifications — list, with used/unused status. */
router.get("/pre-verifications", requireAuth, requireAdminLevel("main", "department", "administrative"), async (req, res) => {
  try {
    // Department admins see only their department's records; administrative admins only university-level staff.
    const { level, department } = req.adminScope;
    const result = await pool.query(
      `SELECT id, role, full_name, roll, position, department, used, created_at
       FROM pre_verifications
       WHERE $1 = 'main'
          OR ($1 = 'department' AND department = $2)
          OR ($1 = 'administrative' AND department IS NULL AND role <> 'student')
       ORDER BY created_at DESC LIMIT 200`,
      [level, department]
    );
    return res.json(result.rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not list pre-verification records" });
  }
});

/** POST /api/admin/pre-verifications/bulk — CSV-style bulk insert for a whole batch (e.g. a full class list). */
router.post("/pre-verifications/bulk", requireAuth, requireAdminLevel("main", "department", "administrative"), async (req, res) => {
  const { records } = req.body; // array of the same shape as the single-insert body
  if (!Array.isArray(records) || records.length === 0) {
    return res.status(400).json({ error: "records must be a non-empty array" });
  }
  // Check EVERY record before inserting any: a bulk import never half-applies across departments.
  for (const r of records) {
    const denied = preVerificationDenied(req.adminScope, { role: r.role, department: r.department || null });
    if (denied) return res.status(403).json({ error: denied });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    let inserted = 0;
    for (const r of records) {
      if (!r.role || !r.fullName) continue;
      await client.query(
        `INSERT INTO pre_verifications
          (role, full_name, roll, hall_name, mobile, position, department, session, year_semester, section)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          r.role,
          r.fullName,
          r.roll || null,
          r.hallName || null,
          r.mobile || null,
          r.position || null,
          r.department || null,
          r.session || null,
          r.yearSemester || null,
          r.section || null,
        ]
      );
      inserted += 1;
    }
    await client.query("COMMIT");
    return res.status(201).json({ inserted });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    return res.status(500).json({ error: "Bulk insert failed" });
  } finally {
    client.release();
  }
});

/**
 * GET /api/admin/equipment-demand
 * NEW. Lists equipment students have searched for but weren't found,
 * ranked by how many unique students asked — this is the "count how many
 * students actually search for that thing" view.
 */
router.get("/equipment-demand", requireAuth, requireAdminLevel("main", "administrative"), async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, query_text, search_count, status, created_at, fulfilled_at
       FROM equipment_demand
       ORDER BY status ASC, search_count DESC, created_at DESC
       LIMIT 100`
    );
    return res.json(result.rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not list equipment demand" });
  }
});

/**
 * PATCH /api/admin/students/:roll/status
 * Admin-only. Marks a student active/inactive (e.g. they left KUET for
 * another university). Inactive students are excluded from every future
 * attendance roster, but their historical records are kept untouched.
 * body: { department, status: 'active' | 'inactive' }
 */
router.patch("/students/:roll/status", requireAuth, requireAdminLevel("main", "department"), async (req, res) => {
  const { department, status } = req.body;
  if (blockedForDepartment(req, res, department)) return;
  if (!department || !["active", "inactive"].includes(status)) {
    return res.status(400).json({ error: "department and status ('active' or 'inactive') are required" });
  }

  try {
    const result = await pool.query(
      `UPDATE users SET student_status = $1
       WHERE role = 'student' AND roll = $2 AND department = $3
       RETURNING id, full_name, roll, student_status`,
      [status, req.params.roll, department]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "No student found with that roll in that department" });
    }
    return res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not update student status" });
  }
});

/**
 * GET /api/admin/students/:roll?department=X
 * Admin-only. Looks up an already-registered student's current record —
 * used so admin can see their current section/status before editing it.
 */
router.get("/students/:roll", requireAuth, requireAdminLevel("main", "department"), async (req, res) => {
  const { department } = req.query;
  if (blockedForDepartment(req, res, department)) return;
  if (!department) return res.status(400).json({ error: "department query param is required" });

  try {
    const result = await pool.query(
      `SELECT id, full_name, roll, department, session, year_semester, section, student_status, is_verified
       FROM users WHERE role = 'student' AND roll = $1 AND department = $2`,
      [req.params.roll, department]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "No student found with that roll in that department" });
    }
    return res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not look up student" });
  }
});

/**
 * GET /api/admin/students-search?roll=X
 * Admin-only. Finds a student by roll WITHOUT requiring an exact
 * department match — for students whose stored department is an old
 * free-text value that no longer matches the canonical dropdown list
 * (e.g. registered before departments.sql existed). Returns every
 * matching row so admin can see exactly what's stored and correct it.
 */
router.get("/students-search", requireAuth, requireAdminLevel("main", "department"), async (req, res) => {
  const { roll } = req.query;
  if (!roll) return res.status(400).json({ error: "roll query param is required" });

  try {
    const result = await pool.query(
      `SELECT id, full_name, roll, department, session, year_semester, section, student_status, is_verified
       FROM users WHERE role = 'student' AND roll = $1 AND ($2::text IS NULL OR department = $2)`,
      [roll, req.adminScope.level === "department" ? req.adminScope.department : null]
    );
    return res.json(result.rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not search for student" });
  }
});

/**
 * PATCH /api/admin/students/:roll/department
 * Admin-only. Corrects a student's stored department string — e.g. an
 * old free-text value entered before the canonical department list
 * existed. Scoped by the CURRENT stored value (not the new one), since
 * that's the only reliable way to identify the exact row when the
 * canonical dropdown can't find it.
 * body: { currentDepartment, newDepartment }
 */
router.patch("/students/:roll/department", requireAuth, requireAdminLevel("main"), async (req, res) => {
  const { currentDepartment, newDepartment } = req.body;
  if (!currentDepartment || !newDepartment) {
    return res.status(400).json({ error: "currentDepartment and newDepartment are required" });
  }

  try {
    const result = await pool.query(
      `UPDATE users SET department = $1
       WHERE role = 'student' AND roll = $2 AND department = $3
       RETURNING id, full_name, roll, department`,
      [newDepartment, req.params.roll, currentDepartment]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "No student found with that roll and current department value" });
    }
    return res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not update student department" });
  }
});

/**
 * PATCH /api/admin/students/:roll/section
 * Admin-only. Sets/corrects an ALREADY-REGISTERED student's section
 * directly — needed because section is normally only copied in once,
 * at registration time, from the admin's pre-verification record.
 * Students who registered before a section was set (or before this
 * field existed) would otherwise be stuck with section = NULL forever.
 * body: { department, section: 'A' | 'B' | null }
 */
router.patch("/students/:roll/section", requireAuth, requireAdminLevel("main", "department"), async (req, res) => {
  const { department, section } = req.body;
  if (blockedForDepartment(req, res, department)) return;
  if (!department) return res.status(400).json({ error: "department is required" });

  try {
    const result = await pool.query(
      `UPDATE users SET section = $1
       WHERE role = 'student' AND roll = $2 AND department = $3
       RETURNING id, full_name, roll, section`,
      [section || null, req.params.roll, department]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "No student found with that roll in that department" });
    }
    return res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not update student section" });
  }
});

/**
 * PATCH /api/admin/students/:roll/academic-info
 * Admin-only. Sets/corrects an already-registered student's session
 * (admission batch) and/or current term — the same gap that caused
 * session and year_semester to be NULL for every student until now
 * (the pre-verification form never collected them). Scoped by the
 * student's CURRENT department, since that's reliably unique per roll.
 * body: { department, session?, yearSemester? }
 */
router.patch("/students/:roll/academic-info", requireAuth, requireAdminLevel("main", "department"), async (req, res) => {
  const { department, session, yearSemester } = req.body;
  if (blockedForDepartment(req, res, department)) return;
  if (!department) return res.status(400).json({ error: "department is required to identify the student" });
  if (session === undefined && yearSemester === undefined) {
    return res.status(400).json({ error: "Provide session and/or yearSemester to update" });
  }

  const sets = [];
  const params = [];
  let i = 1;
  if (session !== undefined) {
    sets.push(`session = $${i++}`);
    params.push(session || null);
  }
  if (yearSemester !== undefined) {
    sets.push(`year_semester = $${i++}`);
    params.push(yearSemester || null);
  }
  params.push(req.params.roll, department);

  try {
    const result = await pool.query(
      `UPDATE users SET ${sets.join(", ")}
       WHERE role = 'student' AND roll = $${i++} AND department = $${i}
       RETURNING id, full_name, roll, session, year_semester`,
      params
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "No student found with that roll in that department" });
    }
    return res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not update student academic info" });
  }
});

/**
 * POST /api/admin/promote-students
 * Admin-only. Bulk-promotes every active student in a department +
 * session (admission batch) + current term to the NEXT term in
 * sequence (e.g. 1-1 -> 1-2), once admin decides that cohort has
 * finished its exams for the current term. Blocks with a clear error
 * if fromTerm is already the final term (4-2) — there is no "next".
 * body: { department, session, fromTerm }
 */
router.post("/promote-students", requireAuth, requireAdminLevel("main", "department"), async (req, res) => {
  const { department, session, fromTerm } = req.body;
  if (blockedForDepartment(req, res, department)) return;
  if (!department || !session || !fromTerm) {
    return res.status(400).json({ error: "department, session, and fromTerm are required" });
  }

  try {
    const currentTermResult = await pool.query(`SELECT order_index FROM terms WHERE code = $1`, [fromTerm]);
    if (currentTermResult.rows.length === 0) {
      return res.status(400).json({ error: `Unknown term code "${fromTerm}"` });
    }
    const currentOrder = currentTermResult.rows[0].order_index;

    const nextTermResult = await pool.query(`SELECT code FROM terms WHERE order_index = $1`, [currentOrder + 1]);
    if (nextTermResult.rows.length === 0) {
      return res.status(400).json({
        error: `"${fromTerm}" is the final term — there is no next term to promote to. Update these students' status manually if they've graduated.`,
      });
    }
    const nextTerm = nextTermResult.rows[0].code;

    // The term is over, so this batch's CR / ACR roles end with it (they would stop counting
    // anyway once the students move on — this just keeps the records tidy).
    const repsEnded = await pool.query(
      `UPDATE class_representatives SET ended_at = now(), ended_by = $4, ended_reason = 'term_promotion'
       WHERE ended_at IS NULL AND department = $1 AND session = $2 AND term_code = $3`,
      [department, session, fromTerm, req.user.id]
    );

    const result = await pool.query(
      `UPDATE users SET year_semester = $1
       WHERE role = 'student' AND department = $2 AND session = $3 AND year_semester = $4
         AND student_status = 'active'
       RETURNING roll, full_name`,
      [nextTerm, department, session, fromTerm]
    );

    return res.json({
      promotedCount: result.rows.length,
      fromTerm,
      toTerm: nextTerm,
      students: result.rows,
      repsEnded: repsEnded.rowCount,
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not promote students" });
  }
});

/* ============================================================
 * Admin types — who am I, and who else is an admin
 * ============================================================ */

/** GET /api/admin/scope — the logged-in admin's type and capabilities (drives what the Admin tab shows). */
router.get("/scope", requireAuth, requireAdminLevel("main", "department", "administrative"), (req, res) => {
  const { level, department } = req.adminScope;
  return res.json({ level, label: LABELS[level], department, capabilities: CAPABILITIES[level] });
});

/** GET /api/admin/accounts — every admin account. Main admin only. */
router.get("/accounts", requireAuth, requireAdminLevel("main"), async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, full_name, email, position, previous_role,
              COALESCE(admin_level, 'main') AS admin_level, admin_department, created_at
       FROM users WHERE role = 'admin'
       ORDER BY CASE COALESCE(admin_level, 'main') WHEN 'main' THEN 0 WHEN 'administrative' THEN 1 ELSE 2 END,
                admin_department NULLS FIRST, full_name`
    );
    return res.json(result.rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not list admin accounts" });
  }
});

/**
 * GET /api/admin/accounts/candidates?q= — existing verified faculty/staff
 * accounts that could be made an admin. Main admin only. Students can never
 * become admins.
 */
router.get("/accounts/candidates", requireAuth, requireAdminLevel("main"), async (req, res) => {
  const q = String(req.query.q || "").trim();
  if (q.length < 2) return res.json([]);
  try {
    const escaped = q.replace(/[\\%_]/g, "\\$&"); // treat %, _ and \ literally
    const result = await pool.query(
      `SELECT id, full_name, email, role, position, department
       FROM users
       WHERE role IN ('faculty', 'other') AND is_verified = TRUE
         AND (full_name ILIKE $1 OR email ILIKE $1)
       ORDER BY full_name LIMIT 15`,
      [`%${escaped}%`]
    );
    return res.json(result.rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not search accounts" });
  }
});

/**
 * POST /api/admin/accounts — make an existing account a department or
 * administrative admin. Main admin only. body: { userId, level, department? }
 * The account's role becomes 'admin' (its old role is remembered so revoking
 * restores it). Faculty-only features (e.g. taking attendance) are not
 * available while the account is an admin.
 */
router.post("/accounts", requireAuth, requireAdminLevel("main"), async (req, res) => {
  const userId = Number(req.body.userId);
  const level = req.body.level;
  const department = req.body.department ? String(req.body.department).trim() : null;

  if (!Number.isInteger(userId) || userId <= 0) return res.status(400).json({ error: "A valid userId is required" });
  if (!["department", "administrative"].includes(level)) {
    return res.status(400).json({ error: "level must be 'department' or 'administrative'" });
  }
  if (level === "department" && !department) {
    return res.status(400).json({ error: "A department admin needs a department" });
  }
  if (level === "administrative" && department) {
    return res.status(400).json({ error: "An administrative admin isn't tied to a department" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    if (department) {
      const dep = await client.query(`SELECT 1 FROM departments WHERE name = $1`, [department]);
      if (dep.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: `"${department}" is not a recognised department name` });
      }
    }

    const found = await client.query(
      `SELECT id, full_name, role, is_verified FROM users WHERE id = $1 FOR UPDATE`,
      [userId]
    );
    const user = found.rows[0];
    if (!user) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Account not found" });
    }
    if (user.role === "admin") {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: `${user.full_name} is already an admin` });
    }
    if (!["faculty", "other"].includes(user.role) || !user.is_verified) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "Only verified faculty or staff accounts can be made admins (never students)" });
    }

    await client.query(
      `UPDATE users SET previous_role = role, role = 'admin', admin_level = $1, admin_department = $2 WHERE id = $3`,
      [level, department, userId]
    );
    await client.query("COMMIT");
    return res.status(201).json({
      id: userId,
      fullName: user.full_name,
      level,
      department,
      note: "They are an admin from their next request; the Admin tab appears after they log out and back in.",
    });
  } catch (err) {
    await client.query("ROLLBACK");
    if (err.code === "23505") {
      return res.status(409).json({ error: `${department} already has an admin. Remove them first to appoint someone else.` });
    }
    console.error(err);
    return res.status(500).json({ error: "Could not grant admin access" });
  } finally {
    client.release();
  }
});

/**
 * DELETE /api/admin/accounts/:id — take admin access away from a department
 * or administrative admin; the account returns to its previous role.
 * Main admin accounts can't be changed here.
 */
router.delete("/accounts/:id", requireAuth, requireAdminLevel("main"), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "Invalid account id" });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const found = await client.query(
      `SELECT id, full_name, role, COALESCE(admin_level, 'main') AS level, previous_role FROM users WHERE id = $1 FOR UPDATE`,
      [id]
    );
    const user = found.rows[0];
    if (!user || user.role !== "admin") {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "That account is not an admin" });
    }
    if (user.level === "main") {
      await client.query("ROLLBACK");
      return res.status(403).json({ error: "Main admin accounts can't be changed from here" });
    }
    const restoredRole = user.previous_role || "other";
    await client.query(
      `UPDATE users SET role = $1, admin_level = NULL, admin_department = NULL, previous_role = NULL WHERE id = $2`,
      [restoredRole, id]
    );
    await client.query("COMMIT");
    return res.json({ message: `${user.full_name} is no longer an admin`, restoredRole });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    return res.status(500).json({ error: "Could not remove admin access" });
  } finally {
    client.release();
  }
});

module.exports = router;