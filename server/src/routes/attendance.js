const express = require("express");
const pool = require("../config/db");
const { requireAuth, requireRole } = require("../middleware/auth");
const { blockedForDepartment, denialMessage } = require("../services/adminScope");
const { checkAndNotifyBands } = require("../services/attendanceNotifier");

const router = express.Router();

const REQUIRED_CLASSES = 19;
const PASS_THRESHOLD_PERCENT = 60;

/** Confirms the logged-in teacher actually owns this offering_teacher_id before letting them act on it. */
async function assertOwnsOfferingTeacher(offeringTeacherId, userId) {
  const result = await pool.query(
    `SELECT 1 FROM course_offering_teachers WHERE id = $1 AND teacher_user_id = $2`,
    [offeringTeacherId, userId]
  );
  return result.rows.length > 0;
}

/**
 * GET /api/attendance/my-offerings
 * Faculty only. Lists the course-offering "parts" this teacher is
 * assigned to, each tracked independently (own 19-class count, own
 * roster), with how many non-extra classes have been held so far.
 */
router.get("/my-offerings", requireAuth, requireRole("faculty"), async (req, res) => {
  try {
    // One row per duty. A teacher can hold many at once: different batches (sessions),
    // different terms, and both theory and lab/sessional courses.
    const result = await pool.query(
      `SELECT cot.id AS offering_teacher_id, cot.teacher_order,
              (SELECT count(*) FROM course_offering_teachers p WHERE p.offering_id = co.id) AS parts,
              c.course_code, c.title, c.credit, c.course_type,
              co.department, co.session, co.term_code, co.examination_year,
              tm.order_index AS term_order, tm.label AS term_label,
              (SELECT count(*) FROM attendance_classes ac
               WHERE ac.offering_teacher_id = cot.id AND ac.is_extra = FALSE) AS classes_held,
              (SELECT max(ac.class_date)::text FROM attendance_classes ac
               WHERE ac.offering_teacher_id = cot.id) AS last_class_date,
              (SELECT count(*) FROM users u
               WHERE u.role = 'student' AND u.department = co.department AND u.session = co.session
                 AND u.year_semester = co.term_code AND u.student_status = 'active') AS student_count,
              (SELECT coalesce(array_agg(DISTINCT u.section ORDER BY u.section) FILTER (WHERE u.section IS NOT NULL), '{}')
               FROM users u
               WHERE u.role = 'student' AND u.department = co.department AND u.session = co.session
                 AND u.year_semester = co.term_code AND u.student_status = 'active') AS sections
       FROM course_offering_teachers cot
       JOIN course_offerings co ON co.id = cot.offering_id
       JOIN courses c ON c.id = co.course_id
       LEFT JOIN terms tm ON tm.code = co.term_code
       WHERE cot.teacher_user_id = $1
       ORDER BY co.examination_year DESC, tm.order_index, c.course_type, c.course_code`,
      [req.user.id]
    );
    return res.json(result.rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not list your course offerings" });
  }
});

/**
 * GET /api/attendance/roster?offeringTeacherId=&section=
 * Faculty only, must own the offering. Returns active students for
 * that offering's department+session, optionally narrowed by section,
 * excluding inactive students and anyone already marked "dropped" for
 * THIS course part.
 */
router.get("/roster", requireAuth, requireRole("faculty"), async (req, res) => {
  const { offeringTeacherId, section } = req.query;
  if (!offeringTeacherId) return res.status(400).json({ error: "offeringTeacherId is required" });

  if (!(await assertOwnsOfferingTeacher(offeringTeacherId, req.user.id))) {
    return res.status(403).json({ error: "You are not assigned to this course offering" });
  }

  try {
    const offeringResult = await pool.query(
      `SELECT co.department, co.session, co.term_code FROM course_offering_teachers cot
       JOIN course_offerings co ON co.id = cot.offering_id WHERE cot.id = $1`,
      [offeringTeacherId]
    );
    const { department, session, term_code } = offeringResult.rows[0];

    // Matched on department + session (admission batch) + CURRENT term —
    // a student only appears for the term they're actually in right now,
    // not every term their batch has ever passed through (important for
    // students repeating a term, who shouldn't appear on a term they've
    // already moved past).
    const result = await pool.query(
      `SELECT roll, full_name, section FROM users
       WHERE role = 'student' AND department = $1 AND session = $2 AND year_semester = $3
         AND student_status = 'active'
         AND ($4::text IS NULL OR section = $4)
         AND roll NOT IN (
           SELECT ar.roll FROM attendance_records ar
           JOIN attendance_classes ac ON ac.id = ar.class_id
           WHERE ac.offering_teacher_id = $5 AND ar.status = 'dropped'
         )
       ORDER BY roll`,
      [department, session, term_code, section || null, offeringTeacherId]
    );
    return res.json(result.rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load roster" });
  }
});

/**
 * POST /api/attendance/classes
 * Faculty only, must own the offering. Creates one class session and
 * all its attendance records in one go.
 * body: { offeringTeacherId, classDate, isExtra, records: [{roll, status}] }
 * status is one of: present, absent, dropped
 */
router.post("/classes", requireAuth, requireRole("faculty"), async (req, res) => {
  const { offeringTeacherId, classDate, isExtra, records } = req.body;
  if (!offeringTeacherId || !classDate || !Array.isArray(records) || records.length === 0) {
    return res.status(400).json({ error: "offeringTeacherId, classDate, and records[] are required" });
  }

  if (!(await assertOwnsOfferingTeacher(offeringTeacherId, req.user.id))) {
    return res.status(403).json({ error: "You are not assigned to this course offering" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const classResult = await client.query(
      `INSERT INTO attendance_classes (offering_teacher_id, class_date, is_extra, created_by)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (offering_teacher_id, class_date)
       DO UPDATE SET is_extra = EXCLUDED.is_extra
       RETURNING id`,
      [offeringTeacherId, classDate, !!isExtra, req.user.id]
    );
    const classId = classResult.rows[0].id;

    for (const r of records) {
      if (!r.roll || !["present", "absent", "dropped"].includes(r.status)) continue;
      await client.query(
        `INSERT INTO attendance_records (class_id, roll, status)
         VALUES ($1,$2,$3)
         ON CONFLICT (class_id, roll) DO UPDATE SET status = EXCLUDED.status`,
        [classId, r.roll, r.status]
      );
    }

    await client.query("COMMIT");

    let notifyResult = { checked: false };
    if (!isExtra) {
      notifyResult = await checkAndNotifyBands(offeringTeacherId);
    }

    const classesHeldResult = await pool.query(
      `SELECT count(*) AS n FROM attendance_classes WHERE offering_teacher_id = $1 AND is_extra = FALSE`,
      [offeringTeacherId]
    );

    return res.status(201).json({
      classId,
      classesHeld: Number(classesHeldResult.rows[0].n),
      requiredClasses: REQUIRED_CLASSES,
      notifications: notifyResult,
    });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    return res.status(500).json({ error: "Could not save attendance" });
  } finally {
    client.release();
  }
});

/** GET /api/attendance/classes?offeringTeacherId= — review classes held so far for one part. */
router.get("/classes", requireAuth, requireRole("faculty"), async (req, res) => {
  const { offeringTeacherId } = req.query;
  if (!offeringTeacherId) return res.status(400).json({ error: "offeringTeacherId is required" });
  if (!(await assertOwnsOfferingTeacher(offeringTeacherId, req.user.id))) {
    return res.status(403).json({ error: "You are not assigned to this course offering" });
  }

  try {
    const result = await pool.query(
      `SELECT ac.id, ac.class_date::text AS class_date, ac.is_extra,
              count(*) FILTER (WHERE ar.status = 'present') AS present_count,
              count(*) FILTER (WHERE ar.status = 'absent') AS absent_count,
              count(*) FILTER (WHERE ar.status = 'dropped') AS dropped_count
       FROM attendance_classes ac
       LEFT JOIN attendance_records ar ON ar.class_id = ac.id
       WHERE ac.offering_teacher_id = $1
       GROUP BY ac.id, ac.class_date, ac.is_extra
       ORDER BY ac.class_date`,
      [offeringTeacherId]
    );
    return res.json(result.rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not list classes" });
  }
});

/**
 * GET /api/attendance/summary?offeringTeacherId=
 * Faculty (own offering) or admin. Per-student attendance % for one
 * course part, with exam eligibility flagged.
 */
router.get("/summary", requireAuth, requireRole("faculty", "admin"), async (req, res) => {
  const { offeringTeacherId } = req.query;
  if (!offeringTeacherId) return res.status(400).json({ error: "offeringTeacherId is required" });

  if (req.user.role === "faculty" && !(await assertOwnsOfferingTeacher(offeringTeacherId, req.user.id))) {
    return res.status(403).json({ error: "You are not assigned to this course offering" });
  }
  if (req.adminScope && req.adminScope.level !== "main") {
    // Department admins see their own department's courses; administrative admins have no part in this.
    if (req.adminScope.level === "administrative") return res.status(403).json({ error: denialMessage(req.adminScope) });
    if (Number.isInteger(Number(offeringTeacherId))) {
      try {
        const o = await pool.query(
          `SELECT co.department FROM course_offering_teachers cot JOIN course_offerings co ON co.id = cot.offering_id WHERE cot.id = $1`,
          [offeringTeacherId]
        );
        if (o.rows.length > 0 && blockedForDepartment(req, res, o.rows[0].department)) return;
      } catch (err) {
        console.error(err);
        return res.status(500).json({ error: "Could not check access to this course" });
      }
    }
  }

  try {
    const classesHeldResult = await pool.query(
      `SELECT count(*) AS n FROM attendance_classes WHERE offering_teacher_id = $1 AND is_extra = FALSE`,
      [offeringTeacherId]
    );
    const classesHeld = Number(classesHeldResult.rows[0].n);

    const result = await pool.query(
      `SELECT ar.roll, u.full_name,
              count(*) FILTER (WHERE ar.status = 'present' AND ac.is_extra = FALSE) AS present_count,
              bool_or(ar.status = 'dropped') AS dropped
       FROM attendance_records ar
       JOIN attendance_classes ac ON ac.id = ar.class_id
       LEFT JOIN users u ON u.roll = ar.roll AND u.role = 'student'
       WHERE ac.offering_teacher_id = $1
       GROUP BY ar.roll, u.full_name
       ORDER BY ar.roll`,
      [offeringTeacherId]
    );

    const students = result.rows.map((r) => {
      const percentage = classesHeld > 0 ? (Number(r.present_count) / classesHeld) * 100 : 0;
      return {
        roll: r.roll,
        fullName: r.full_name,
        presentCount: Number(r.present_count),
        percentage: Number(percentage.toFixed(1)),
        dropped: r.dropped,
        eligibleForExam: !r.dropped && percentage >= PASS_THRESHOLD_PERCENT,
      };
    });

    return res.json({ classesHeld, requiredClasses: REQUIRED_CLASSES, students });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load attendance summary" });
  }
});

/**
 * GET /api/attendance/me
 * Student only. Every course part offered to the student's department + admission
 * session for each term up to their CURRENT term (the courses come from what the
 * admin has set up as course offerings), plus anything they already have attendance
 * records in (e.g. a term they are repeating). Courses with no class held yet are
 * included, with classesHeld = 0. Always scoped to the logged-in student's own
 * roll — never a request parameter. The student's department, session and current
 * term are read live from the database, not from the token, so a promotion shows
 * up straight away.
 */
router.get("/me", requireAuth, requireRole("student"), async (req, res) => {
  try {
    const me = await pool.query(
      `SELECT department, session, year_semester FROM users WHERE id = $1`,
      [req.user.id]
    );
    const { department, session, year_semester: currentTerm } = me.rows[0] || {};

    const termRows = (await pool.query(`SELECT code, label, order_index FROM terms ORDER BY order_index`)).rows;
    const currentOrder = termRows.find((t) => t.code === currentTerm)?.order_index ?? null;

    const result = await pool.query(
      `SELECT cot.id AS offering_teacher_id, cot.teacher_order,
              (SELECT count(*) FROM course_offering_teachers p WHERE p.offering_id = co.id) AS parts,
              t.full_name AS teacher_name,
              c.course_code, c.title, c.credit, c.course_type,
              co.term_code, co.examination_year, tm.order_index AS term_order,
              (SELECT count(*) FROM attendance_classes a
               WHERE a.offering_teacher_id = cot.id AND a.is_extra = FALSE) AS classes_held,
              (SELECT max(a.class_date)::text FROM attendance_classes a
               WHERE a.offering_teacher_id = cot.id) AS last_class_date,
              (SELECT count(*) FROM attendance_records ar JOIN attendance_classes a ON a.id = ar.class_id
               WHERE a.offering_teacher_id = cot.id AND ar.roll = $1
                 AND ar.status = 'present' AND a.is_extra = FALSE) AS present_count,
              EXISTS (SELECT 1 FROM attendance_records ar JOIN attendance_classes a ON a.id = ar.class_id
                      WHERE a.offering_teacher_id = cot.id AND ar.roll = $1 AND ar.status = 'dropped') AS dropped
       FROM course_offering_teachers cot
       JOIN course_offerings co ON co.id = cot.offering_id
       JOIN courses c ON c.id = co.course_id
       JOIN terms tm ON tm.code = co.term_code
       LEFT JOIN users t ON t.id = cot.teacher_user_id
       WHERE (co.department = $2 AND co.session = $3 AND tm.order_index <= $4)
          OR EXISTS (SELECT 1 FROM attendance_records ar JOIN attendance_classes a ON a.id = ar.class_id
                     WHERE a.offering_teacher_id = cot.id AND ar.roll = $1)
       ORDER BY tm.order_index DESC, c.course_type, c.course_code, cot.teacher_order`,
      [req.user.roll, department || null, session || null, currentOrder]
    );

    const courses = result.rows.map((r) => {
      const classesHeld = Number(r.classes_held);
      const percentage = classesHeld > 0 ? (Number(r.present_count) / classesHeld) * 100 : 0;
      return {
        offeringTeacherId: r.offering_teacher_id,
        courseCode: r.course_code,
        title: r.title,
        credit: r.credit == null ? null : Number(r.credit),
        courseType: r.course_type,
        teacherPart: r.teacher_order,
        parts: Number(r.parts),
        teacherName: r.teacher_name,
        termCode: r.term_code,
        examinationYear: r.examination_year,
        classesHeld,
        requiredClasses: REQUIRED_CLASSES,
        presentCount: Number(r.present_count),
        percentage: Number(percentage.toFixed(1)),
        lastClassDate: r.last_class_date,
        dropped: r.dropped,
        eligibleForExam: !r.dropped && classesHeld > 0 && percentage >= PASS_THRESHOLD_PERCENT,
      };
    });

    // Terms the student can pick: their current term plus every earlier term that has courses.
    const present = new Set(courses.map((c) => c.termCode));
    if (currentTerm) present.add(currentTerm);
    const terms = termRows
      .filter((t) => present.has(t.code))
      .map((t) => ({ code: t.code, label: t.label, isCurrent: t.code === currentTerm }));

    return res.json({ currentTerm: currentTerm || null, passThreshold: PASS_THRESHOLD_PERCENT, terms, courses });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not fetch attendance" });
  }
});

module.exports = router;