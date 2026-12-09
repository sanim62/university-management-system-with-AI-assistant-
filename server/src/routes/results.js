const express = require("express");
const { parse } = require("csv-parse/sync");
const pool = require("../config/db");
const { requireAuth, requireRole, requireAdminLevel } = require("../middleware/auth");
const { blockedForDepartment, denialMessage } = require("../services/adminScope");

/** True (and a 403 is sent) if a non-main admin tries to touch a result batch of another department. */
async function batchBlocked(req, res, id) {
  if (req.adminScope.level === "main") return false;
  if (!Number.isInteger(Number(id))) return false; // the handler reports a bad id itself
  try {
    const r = await pool.query(`SELECT department FROM result_batches WHERE id = $1`, [id]);
    if (r.rows.length === 0) return false; // the handler returns its usual "not found"
    return blockedForDepartment(req, res, r.rows[0].department);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Could not check access to this batch" });
    return true;
  }
}

/** True if another department already owns this course code (stops a department admin overwriting it). */
async function otherDepartmentOwnsCourse(req, courseCode, department) {
  if (req.adminScope.level === "main" || !courseCode) return false;
  try {
    const r = await pool.query(`SELECT department FROM courses WHERE course_code = $1`, [courseCode]);
    return r.rows.length > 0 && r.rows[0].department !== department;
  } catch (err) {
    console.error(err);
    return true; // can't prove it's safe -> don't allow
  }
}

const router = express.Router();

/* ============================================================
 * Curriculum: courses
 * ============================================================ */

/** POST /api/results/courses — admin only. Add a course to the curriculum. */
router.post("/courses", requireAuth, requireAdminLevel("main", "department"), async (req, res) => {
  const { courseCode, title, credit, courseType, department } = req.body;
  if (blockedForDepartment(req, res, department)) return;
  if (await otherDepartmentOwnsCourse(req, courseCode, department)) {
    return res.status(403).json({ error: `Course ${courseCode} belongs to another department and can't be changed from yours.` });
  }
  if (!courseCode || credit === undefined || !courseType || !department) {
    return res.status(400).json({ error: "courseCode, credit, courseType, and department are required" });
  }
  if (!["theory", "sessional", "other"].includes(courseType)) {
    return res.status(400).json({ error: "courseType must be one of: theory, sessional, other" });
  }

  try {
    const result = await pool.query(
      `INSERT INTO courses (course_code, title, credit, course_type, department)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (course_code) DO UPDATE SET title = EXCLUDED.title, credit = EXCLUDED.credit,
         course_type = EXCLUDED.course_type, department = EXCLUDED.department
       RETURNING id`,
      [courseCode, title || null, credit, courseType, department]
    );
    return res.status(201).json({ id: result.rows[0].id });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not save course" });
  }
});

/** GET /api/results/courses?department=X — list curriculum courses, for building offerings. */
router.get("/courses", requireAuth, requireRole("admin", "faculty"), async (req, res) => {
  let { department } = req.query;
  if (req.adminScope) {
    if (req.adminScope.level === "administrative") return res.status(403).json({ error: denialMessage(req.adminScope) });
    if (req.adminScope.level === "department") {
      if (department && department !== req.adminScope.department) {
        return res.status(403).json({ error: denialMessage(req.adminScope) });
      }
      department = req.adminScope.department; // a department admin only ever sees their own curriculum
    }
  }
  try {
    const result = await pool.query(
      department
        ? `SELECT id, course_code, title, credit, course_type, department FROM courses WHERE department = $1 ORDER BY course_code`
        : `SELECT id, course_code, title, credit, course_type, department FROM courses ORDER BY department, course_code`,
      department ? [department] : []
    );
    return res.json(result.rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not list courses" });
  }
});

/* ============================================================
 * Course offerings (a course, for a specific session/term/year,
 * with up to 2 assigned teachers)
 * ============================================================ */

/**
 * POST /api/results/offerings — admin only.
 * body: { courseCode, department, session, termCode, examinationYear, teacherEmails: [email1, email2?] }
 */
router.post("/offerings", requireAuth, requireAdminLevel("main", "department"), async (req, res) => {
  const { courseCode, department, session, termCode, examinationYear, teacherEmails } = req.body;
  if (blockedForDepartment(req, res, department)) return;
  if (!courseCode || !department || !session || !termCode || !examinationYear) {
    return res.status(400).json({
      error: "courseCode, department, session, termCode, and examinationYear are required",
    });
  }
  if (teacherEmails && teacherEmails.length > 2) {
    return res.status(400).json({ error: "At most 2 teachers can be assigned to one course offering" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const courseResult = await client.query(`SELECT id, department FROM courses WHERE course_code = $1`, [courseCode]);
    if (courseResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: `No course found with code "${courseCode}" — add it first` });
    }
    const courseId = courseResult.rows[0].id;
    if (req.adminScope.level !== "main") {
      const existing = await client.query(
        `SELECT department FROM course_offerings WHERE course_id = $1 AND session = $2 AND term_code = $3 AND examination_year = $4`,
        [courseId, session, termCode, examinationYear]
      );
      if (courseResult.rows[0].department !== department || (existing.rows.length > 0 && existing.rows[0].department !== department)) {
        await client.query("ROLLBACK");
        return res.status(403).json({ error: "That course belongs to another department and can't be offered from yours." });
      }
    }

    const offeringResult = await client.query(
      `INSERT INTO course_offerings (course_id, department, session, term_code, examination_year)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (course_id, session, term_code, examination_year) DO UPDATE SET department = EXCLUDED.department
       RETURNING id`,
      [courseId, department, session, termCode, examinationYear]
    );
    const offeringId = offeringResult.rows[0].id;

    // Replace any existing teacher assignments for this offering with the new list.
    await client.query(`DELETE FROM course_offering_teachers WHERE offering_id = $1`, [offeringId]);

    const assignedTeachers = [];
    for (let i = 0; i < (teacherEmails || []).length; i++) {
      const email = teacherEmails[i];
      if (!email) continue;
      const teacherResult = await client.query(
        `SELECT id, full_name FROM users WHERE email = $1 AND role = 'faculty'`,
        [email]
      );
      if (teacherResult.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: `No faculty account found with email "${email}"` });
      }
      await client.query(
        `INSERT INTO course_offering_teachers (offering_id, teacher_user_id, teacher_order) VALUES ($1,$2,$3)`,
        [offeringId, teacherResult.rows[0].id, i + 1]
      );
      assignedTeachers.push(teacherResult.rows[0].full_name);
    }

    await client.query("COMMIT");
    return res.status(201).json({ offeringId, assignedTeachers });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    return res.status(500).json({ error: "Could not create course offering" });
  } finally {
    client.release();
  }
});

/** GET /api/results/offerings?department=&session=&termCode=&examinationYear= */
router.get("/offerings", requireAuth, requireRole("admin", "faculty"), async (req, res) => {
  const { department, session, termCode, examinationYear } = req.query;
  if (req.adminScope && (req.adminScope.level === "administrative" || blockedForDepartment(req, res, department))) {
    if (!res.headersSent) res.status(403).json({ error: denialMessage(req.adminScope) });
    return;
  }
  if (!department || !session || !termCode || !examinationYear) {
    return res.status(400).json({ error: "department, session, termCode, and examinationYear are required" });
  }
  try {
    const result = await pool.query(
      `SELECT co.id, c.course_code, c.title, c.credit, c.course_type,
              array_agg(u.full_name ORDER BY cot.teacher_order) FILTER (WHERE u.full_name IS NOT NULL) AS teachers
       FROM course_offerings co
       JOIN courses c ON c.id = co.course_id
       LEFT JOIN course_offering_teachers cot ON cot.offering_id = co.id
       LEFT JOIN users u ON u.id = cot.teacher_user_id
       WHERE co.department = $1 AND co.session = $2 AND co.term_code = $3 AND co.examination_year = $4
       GROUP BY co.id, c.course_code, c.title, c.credit, c.course_type
       ORDER BY c.course_code`,
      [department, session, termCode, examinationYear]
    );
    return res.json(result.rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not list course offerings" });
  }
});

/* ============================================================
 * Result batches (draft -> locked -> published)
 * ============================================================ */

/** POST /api/results/batches — admin only. Get-or-create a draft batch. */
router.post("/batches", requireAuth, requireAdminLevel("main", "department"), async (req, res) => {
  const { department, session, termCode, examinationYear } = req.body;
  if (blockedForDepartment(req, res, department)) return;
  if (!department || !session || !termCode || !examinationYear) {
    return res.status(400).json({ error: "department, session, termCode, and examinationYear are required" });
  }
  try {
    const result = await pool.query(
      `INSERT INTO result_batches (department, session, term_code, examination_year)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (department, session, term_code, examination_year) DO UPDATE SET department = EXCLUDED.department
       RETURNING id, status`,
      [department, session, termCode, examinationYear]
    );
    return res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not create/fetch result batch" });
  }
});

/** GET /api/results/batches — admin only. List all batches with status. */
router.get("/batches", requireAuth, requireAdminLevel("main", "department"), async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, department, session, term_code, examination_year, status, locked_at, published_at
       FROM result_batches
       WHERE ($1::text IS NULL OR department = $1)
       ORDER BY created_at DESC LIMIT 200`,
      [req.adminScope.level === "department" ? req.adminScope.department : null]
    );
    return res.json(result.rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not list result batches" });
  }
});

/**
 * POST /api/results/batches/:id/grades — admin only. Draft batches only.
 * body: { csv: "roll,courseCode,grade\n..." }
 */
router.post("/batches/:id/grades", requireAuth, requireAdminLevel("main", "department"), async (req, res) => {
  if (await batchBlocked(req, res, req.params.id)) return;
  const { csv } = req.body;
  if (!csv) return res.status(400).json({ error: "csv text is required" });

  let records;
  try {
    records = parse(csv, { columns: true, skip_empty_lines: true, trim: true });
  } catch (err) {
    return res.status(400).json({ error: `Could not parse CSV: ${err.message}` });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const batchResult = await client.query(
      `SELECT department, session, term_code, examination_year, status FROM result_batches WHERE id = $1`,
      [req.params.id]
    );
    if (batchResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Result batch not found" });
    }
    const batch = batchResult.rows[0];
    if (batch.status !== "draft") {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: `Batch is ${batch.status} — grades can only be entered while in draft` });
    }

    let inserted = 0;
    const skipped = [];

    for (const row of records) {
      const { roll, courseCode, grade } = row;
      if (!roll || !courseCode || !grade) continue;

      const offeringResult = await client.query(
        `SELECT co.id FROM course_offerings co JOIN courses c ON c.id = co.course_id
         WHERE c.course_code = $1 AND co.department = $2 AND co.session = $3
           AND co.term_code = $4 AND co.examination_year = $5`,
        [courseCode, batch.department, batch.session, batch.term_code, batch.examination_year]
      );
      if (offeringResult.rows.length === 0) {
        skipped.push(`${roll}/${courseCode}: no matching offering — create it first`);
        continue;
      }
      const gradeCheck = await client.query(`SELECT 1 FROM grade_scale WHERE letter_grade = $1`, [grade]);
      if (gradeCheck.rows.length === 0) {
        skipped.push(`${roll}/${courseCode}: unknown grade "${grade}"`);
        continue;
      }

      await client.query(
        `INSERT INTO student_results (batch_id, offering_id, roll, grade)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT (batch_id, offering_id, roll) DO UPDATE SET grade = EXCLUDED.grade`,
        [req.params.id, offeringResult.rows[0].id, roll, grade]
      );
      inserted += 1;
    }

    await client.query("COMMIT");
    return res.status(201).json({ inserted, skipped });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    return res.status(500).json({ error: "Grade upload failed" });
  } finally {
    client.release();
  }
});

/** PATCH /api/results/batches/:id/lock — admin (acting as Head of Department). */
router.patch("/batches/:id/lock", requireAuth, requireAdminLevel("main", "department"), async (req, res) => {
  if (await batchBlocked(req, res, req.params.id)) return;
  try {
    const result = await pool.query(
      `UPDATE result_batches SET status = 'locked', locked_by = $1, locked_at = now()
       WHERE id = $2 AND status = 'draft'
       RETURNING id, status`,
      [req.user.id, req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(400).json({ error: "Batch not found, or not currently in draft status" });
    }
    return res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not lock batch" });
  }
});

/**
 * PATCH /api/results/batches/:id/publish — admin only. Locked batches only.
 * Notifies every student who has a result in this batch, with their
 * term GPA included.
 */
router.patch("/batches/:id/publish", requireAuth, requireAdminLevel("main", "department"), async (req, res) => {
  if (await batchBlocked(req, res, req.params.id)) return;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const updateResult = await client.query(
      `UPDATE result_batches SET status = 'published', published_by = $1, published_at = now()
       WHERE id = $2 AND status = 'locked'
       RETURNING department, session, term_code, examination_year`,
      [req.user.id, req.params.id]
    );
    if (updateResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "Batch not found, or not currently locked" });
    }
    const batch = updateResult.rows[0];

    // Per-student term GPA for this batch, to include in the notification.
    const gpaResult = await client.query(
      `SELECT sr.roll, u.id AS user_id,
              ROUND(SUM(c.credit * gs.grade_point) / NULLIF(SUM(c.credit), 0), 2) AS gpa
       FROM student_results sr
       JOIN course_offerings co ON co.id = sr.offering_id
       JOIN courses c ON c.id = co.course_id
       JOIN grade_scale gs ON gs.letter_grade = sr.grade
       LEFT JOIN users u ON u.roll = sr.roll AND u.department = $1
       WHERE sr.batch_id = $2
       GROUP BY sr.roll, u.id`,
      [batch.department, req.params.id]
    );

    let notified = 0;
    for (const row of gpaResult.rows) {
      if (!row.user_id) continue; // no matching student account — result still stored, just not notified
      await client.query(
        `INSERT INTO notifications (user_id, title, body, kind)
         VALUES ($1, $2, $3, 'result')`,
        [
          row.user_id,
          `Result published: Term ${batch.term_code}`,
          `Your result for Term ${batch.term_code} (${batch.examination_year}) has been published. GPA: ${row.gpa}. Check your results page for the full breakdown.`,
        ]
      );
      notified += 1;
    }

    await client.query("COMMIT");
    return res.json({ message: "Batch published", notified });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    return res.status(500).json({ error: "Could not publish batch" });
  } finally {
    client.release();
  }
});

/* ============================================================
 * Student view: full transcript, computed term-by-term with
 * cumulative CGPA — scoped to the logged-in student's own roll only.
 * ============================================================ */

router.get("/me", requireAuth, requireRole("student"), async (req, res) => {
  try {
    const roll = req.user.roll;

    const courseRows = await pool.query(
      `SELECT rb.term_code, rb.examination_year, t.order_index,
              c.course_code, c.title, c.credit, c.course_type, sr.grade, gs.grade_point
       FROM student_results sr
       JOIN result_batches rb ON rb.id = sr.batch_id AND rb.status = 'published'
       JOIN course_offerings co ON co.id = sr.offering_id
       JOIN courses c ON c.id = co.course_id
       JOIN grade_scale gs ON gs.letter_grade = sr.grade
       JOIN terms t ON t.code = rb.term_code
       WHERE sr.roll = $1
       ORDER BY rb.examination_year, t.order_index, c.course_code`,
      [roll]
    );

    const statsResult = await pool.query(
      `WITH my_results AS (
         SELECT rb.term_code, rb.examination_year, t.order_index, c.credit, gs.grade_point
         FROM student_results sr
         JOIN result_batches rb ON rb.id = sr.batch_id AND rb.status = 'published'
         JOIN course_offerings co ON co.id = sr.offering_id
         JOIN courses c ON c.id = co.course_id
         JOIN grade_scale gs ON gs.letter_grade = sr.grade
         JOIN terms t ON t.code = rb.term_code
         WHERE sr.roll = $1
       ),
       term_stats AS (
         SELECT term_code, examination_year, order_index,
                SUM(credit) AS credits_attempted,
                SUM(credit) FILTER (WHERE grade_point > 0) AS earned_credit,
                SUM(credit * grade_point) AS weighted_gp
         FROM my_results
         GROUP BY term_code, examination_year, order_index
       )
       SELECT term_code, examination_year,
              credits_attempted, earned_credit, weighted_gp,
              ROUND(weighted_gp / NULLIF(credits_attempted, 0), 2) AS gpa,
              SUM(earned_credit) OVER (ORDER BY examination_year, order_index ROWS UNBOUNDED PRECEDING) AS total_earned_credit,
              ROUND(
                SUM(weighted_gp) OVER (ORDER BY examination_year, order_index ROWS UNBOUNDED PRECEDING)
                / NULLIF(SUM(credits_attempted) OVER (ORDER BY examination_year, order_index ROWS UNBOUNDED PRECEDING), 0),
                2
              ) AS cgpa
       FROM term_stats
       ORDER BY examination_year, order_index`,
      [roll]
    );

    // Assemble: each term's stats, with its course list attached.
    const terms = statsResult.rows.map((term) => ({
      termCode: term.term_code,
      examinationYear: term.examination_year,
      earnedCredit: Number(term.earned_credit),
      weightedGp: Number(term.weighted_gp),
      gpa: term.gpa !== null ? Number(term.gpa) : null,
      totalEarnedCredit: Number(term.total_earned_credit),
      cgpa: term.cgpa !== null ? Number(term.cgpa) : null,
      courses: courseRows.rows
        .filter((c) => c.term_code === term.term_code && c.examination_year === term.examination_year)
        .map((c) => ({
          courseCode: c.course_code,
          title: c.title,
          credit: Number(c.credit),
          courseType: c.course_type,
          grade: c.grade,
          gradePoint: Number(c.grade_point),
        })),
    }));

    return res.json({ terms });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not fetch results" });
  }
});

module.exports = router;