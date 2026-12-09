const express = require("express");
const crypto = require("crypto");
const path = require("path");
const multer = require("multer");
const pool = require("../config/db");
const { requireAuth, requireRole } = require("../middleware/auth");
const { notifyUsers } = require("../services/supervision");
const { medicalAssistantsOf } = require("../services/staffPositions");

const router = express.Router();

/**
 * Absence requests.
 *
 * Who gets what (all of it found from links the system already has — nothing is typed in by the student):
 *   department head   <- department_heads, by the student's department
 *   advisor           <- advisor_students, by the student
 *   medical assistant <- staff_positions, by the student's department
 *   course teachers   <- course_offering_teachers, by the courses the student picked
 *
 * The mail goes to the head and the advisor. Everyone in APPROVERS_NEEDED must approve; one decline
 * ends the request. When it is approved the course teachers are told. The medical assistant only
 * reviews the medical papers and never holds the teachers' notice back.
 */
const APPROVERS_NEEDED = "all"; // "all": head and advisor must both approve. Use "any" for: one approval is enough.

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function handle(res, err, fallback) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  console.error(err);
  return res.status(500).json({ error: fallback });
}

/* ----------------------------- uploads ----------------------------- */

const FILE_TYPES = { ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg" };
const MAX_FILES = 5;
const MAX_FILE_BYTES = 8 * 1024 * 1024;

function signatureMatches(ext, buf) {
  if (buf.length === 0) return false;
  if (ext === ".pdf") return buf.subarray(0, 5).toString("latin1") === "%PDF-";
  if (ext === ".png") return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff; // jpg / jpeg
}

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_BYTES, files: MAX_FILES } });

function uploadFiles(req, res, next) {
  upload.array("files", MAX_FILES)(req, res, (err) => {
    if (!err) return next();
    if (err.code === "LIMIT_FILE_SIZE") return res.status(413).json({ error: "Each file must be 8 MB or smaller" });
    if (err.code === "LIMIT_UNEXPECTED_FILE" || err.code === "LIMIT_FILE_COUNT") return res.status(400).json({ error: `Attach at most ${MAX_FILES} files` });
    return res.status(400).json({ error: err.message || "Upload failed" });
  });
}

/* ----------------------------- helpers ----------------------------- */

function text(value, max, label) {
  const s = typeof value === "string" ? value.trim() : "";
  if (s.length > max) throw new HttpError(400, `${label} is too long (${max} characters at most)`);
  return s || null;
}

function parseDate(value, label) {
  const s = String(value || "").trim();
  const d = new Date(`${s}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) {
    throw new HttpError(400, `${label} must be a date like 2026-12-31`);
  }
  return { s, d };
}

function parseOfferingIds(value) {
  let list = value ?? [];
  if (typeof list === "string") {
    try {
      list = list.trim().startsWith("[") ? JSON.parse(list) : list.split(",");
    } catch {
      throw new HttpError(400, "The course list is not valid");
    }
  }
  return [...new Set([].concat(list).map(Number).filter(Number.isInteger))];
}

const ROLE_LABELS = { head: "Department head", advisor: "Advisor", head_advisor: "Department head and advisor" };

/** The student as the database knows them right now (never from the token). */
async function loadStudent(userId, db = pool) {
  const r = await db.query(
    `SELECT id, full_name, roll, department, session, year_semester, section FROM users WHERE id = $1 AND role = 'student'`,
    [userId]
  );
  const s = r.rows[0];
  if (!s) throw new HttpError(403, "Only students can send absence requests");
  if (!s.department || !s.session || !s.year_semester) throw new HttpError(400, "Your department, session and term are not set yet. Ask the department office.");
  return s;
}

/** The courses a student can pick: the offerings of his own department, session and term (newest exam year per course). */
async function offeringsFor(student, db = pool) {
  const r = await db.query(
    `SELECT DISTINCT ON (c.id) co.id AS offering_id, c.course_code, c.title, c.credit, c.course_type
     FROM course_offerings co JOIN courses c ON c.id = co.course_id
     WHERE co.department = $1 AND co.session = $2 AND co.term_code = $3
     ORDER BY c.id, co.examination_year DESC`,
    [student.department, student.session, student.year_semester]
  );
  const rows = r.rows.sort((a, b) => a.course_code.localeCompare(b.course_code));
  const teachers = await db.query(
    `SELECT cot.offering_id, cot.teacher_order, u.full_name FROM course_offering_teachers cot JOIN users u ON u.id = cot.teacher_user_id
     WHERE cot.offering_id = ANY($1::int[]) ORDER BY cot.teacher_order`,
    [rows.map((x) => x.offering_id)]
  );
  return rows.map((x) => ({
    offeringId: x.offering_id, courseCode: x.course_code, title: x.title, credit: Number(x.credit), courseType: x.course_type,
    teachers: teachers.rows.filter((t) => t.offering_id === x.offering_id).map((t) => t.full_name),
  }));
}

/**
 * Loads requests with everything the screens need. `mailVisible` is false for the medical assistant,
 * who reviews the papers but is not a reader of the mail.
 */
async function fetchRequests(whereSql, params, { mailVisible }) {
  const rows = await pool.query(
    `SELECT r.id, r.kind, r.student_name, r.department, r.session, r.term_code, r.message, r.status, r.decided_at, r.created_at,
            to_char(r.from_date, 'YYYY-MM-DD') AS from_date, to_char(r.to_date, 'YYYY-MM-DD') AS to_date,
            r.medical_status, r.medical_comment, r.medical_reviewed_at, mr.full_name AS medical_reviewer,
            s.full_name AS account_name, s.roll, s.section
     FROM absence_requests r
     JOIN users s ON s.id = r.student_user_id
     LEFT JOIN users mr ON mr.id = r.medical_reviewed_by
     WHERE ${whereSql} ORDER BY r.created_at DESC LIMIT 100`,
    params
  );
  const ids = rows.rows.map((r) => r.id);
  const [courses, approvals, files] = await Promise.all([
    pool.query(
      `SELECT ac.request_id, co.id AS offering_id, c.course_code, c.title FROM absence_courses ac
       JOIN course_offerings co ON co.id = ac.offering_id JOIN courses c ON c.id = co.course_id
       WHERE ac.request_id = ANY($1::int[]) ORDER BY c.course_code`,
      [ids]
    ),
    pool.query(
      `SELECT a.request_id, a.user_id, a.role, a.decision, a.comment, a.decided_at, u.full_name
       FROM absence_approvals a JOIN users u ON u.id = a.user_id WHERE a.request_id = ANY($1::int[]) ORDER BY a.id`,
      [ids]
    ),
    pool.query(`SELECT id, request_id, file_name, mime_type, size_bytes FROM absence_files WHERE request_id = ANY($1::int[]) ORDER BY id`, [ids]),
  ]);
  return rows.rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    kindLabel: r.kind === "medical" ? "Medical Absence" : "Other Absence Issue",
    studentName: r.student_name,
    accountName: r.account_name,
    roll: r.roll,
    department: r.department,
    batch: r.session,
    term: r.term_code,
    section: r.section,
    fromDate: r.from_date,
    toDate: r.to_date,
    message: mailVisible ? r.message : undefined,
    status: r.status,
    decidedAt: r.decided_at,
    createdAt: r.created_at,
    courses: courses.rows.filter((c) => c.request_id === r.id).map((c) => ({ offeringId: c.offering_id, courseCode: c.course_code, title: c.title })),
    approvals: mailVisible
      ? approvals.rows.filter((a) => a.request_id === r.id).map((a) => ({
          userId: a.user_id, name: a.full_name, role: a.role, roleLabel: ROLE_LABELS[a.role], decision: a.decision, comment: a.comment, decidedAt: a.decided_at,
        }))
      : undefined,
    medical: r.kind === "medical"
      ? { status: r.medical_status, comment: r.medical_comment, reviewedBy: r.medical_reviewer, reviewedAt: r.medical_reviewed_at }
      : null,
    files: files.rows.filter((f) => f.request_id === r.id).map((f) => ({ id: f.id, name: f.file_name, mimeType: f.mime_type, sizeBytes: f.size_bytes })),
  }));
}

/* ============================================================
 * Student
 * ============================================================ */

/** GET /api/absence/student/courses — the courses of MY department, session and term, with their teachers. */
router.get("/student/courses", requireAuth, requireRole("student"), async (req, res) => {
  try {
    const student = await loadStudent(req.user.id);
    return res.json({ student: { name: student.full_name, roll: student.roll, department: student.department, batch: student.session, term: student.year_semester }, courses: await offeringsFor(student) });
  } catch (err) {
    return handle(res, err, "Could not load your courses");
  }
});

/**
 * POST /api/absence/student/requests   (multipart/form-data)
 * fields: kind ('medical' | 'other'), name, offeringIds (array / JSON / comma list), fromDate, toDate, message
 * files:  'files' — 1 to 5 PDF / JPG / PNG medical papers, for a medical absence only
 */
router.post("/student/requests", requireAuth, requireRole("student"), uploadFiles, async (req, res) => {
  const client = await pool.connect();
  try {
    const kind = req.body.kind;
    if (!["medical", "other"].includes(kind)) throw new HttpError(400, "kind must be 'medical' or 'other'");
    const name = text(req.body.name, 100, "Your name");
    const message = text(req.body.message, 5000, "The mail");
    if (!name) throw new HttpError(400, "Write your name");
    if (!message) throw new HttpError(400, "Write the mail to your advisor and department head");

    const from = parseDate(req.body.fromDate, "The first day of absence");
    const to = parseDate(req.body.toDate, "The last day of absence");
    if (to.d < from.d) throw new HttpError(400, "The last day can't be before the first day");
    const days = (to.d - from.d) / 86400000;
    const todayMs = Date.now();
    if (days > 60) throw new HttpError(400, "An absence request can cover 60 days at most");
    if (from.d.getTime() < todayMs - 180 * 86400000) throw new HttpError(400, "That date is too far in the past");
    if (to.d.getTime() > todayMs + 30 * 86400000) throw new HttpError(400, "That date is too far in the future");

    const files = req.files || [];
    if (kind === "other" && files.length > 0) throw new HttpError(400, "An Other Absence Issue has no upload. Remove the file, or choose Medical Absence.");
    if (kind === "medical" && files.length === 0) throw new HttpError(400, "Upload your medical paper (PDF, JPG or PNG)");
    for (const f of files) {
      const ext = path.extname(f.originalname || "").toLowerCase();
      if (!FILE_TYPES[ext] || !signatureMatches(ext, f.buffer)) throw new HttpError(400, `"${f.originalname}" is not a valid PDF, JPG or PNG file`);
    }

    const student = await loadStudent(req.user.id, client);
    const offeringIds = parseOfferingIds(req.body.offeringIds);
    if (offeringIds.length === 0) throw new HttpError(400, "Choose the course you missed");
    const allowed = await offeringsFor(student, client);
    const chosen = allowed.filter((o) => offeringIds.includes(o.offeringId));
    if (chosen.length !== offeringIds.length) throw new HttpError(400, "One of the courses is not a course of your department, session and term");

    // Who must read the mail: the department head and the student's advisor.
    const head = await client.query(`SELECT h.user_id, u.full_name FROM department_heads h JOIN users u ON u.id = h.user_id WHERE h.department = $1`, [student.department]);
    const advisor = await client.query(
      `SELECT s.advisor_user_id AS user_id, u.full_name FROM advisor_students s JOIN users u ON u.id = s.advisor_user_id WHERE s.student_user_id = $1`,
      [student.id]
    );
    const headId = head.rows[0]?.user_id || null;
    const advisorId = advisor.rows[0]?.user_id || null;
    if (!headId && !advisorId) throw new HttpError(409, "Your department has no head and you have no advisor yet, so this request can't be routed. Please contact the department office.");
    const approvers = [];
    if (headId && advisorId && headId === advisorId) approvers.push({ userId: headId, name: head.rows[0].full_name, role: "head_advisor" });
    else {
      if (headId) approvers.push({ userId: headId, name: head.rows[0].full_name, role: "head" });
      if (advisorId) approvers.push({ userId: advisorId, name: advisor.rows[0].full_name, role: "advisor" });
    }

    const pending = await client.query(`SELECT count(*)::int AS n FROM absence_requests WHERE student_user_id = $1 AND status = 'pending'`, [student.id]);
    if (pending.rows[0].n >= 10) throw new HttpError(409, "You already have 10 requests waiting for a decision");

    await client.query("BEGIN");
    const created = await client.query(
      `INSERT INTO absence_requests (student_user_id, kind, student_name, department, session, term_code, from_date, to_date, message, medical_status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [student.id, kind, name, student.department, student.session, student.year_semester, from.s, to.s, message, kind === "medical" ? "pending" : null]
    );
    const requestId = created.rows[0].id;
    await client.query(`INSERT INTO absence_courses (request_id, offering_id) SELECT $1, unnest($2::int[])`, [requestId, offeringIds]);
    for (const a of approvers) {
      await client.query(`INSERT INTO absence_approvals (request_id, user_id, role) VALUES ($1,$2,$3)`, [requestId, a.userId, a.role]);
    }
    for (const f of files) {
      const ext = path.extname(f.originalname).toLowerCase();
      await client.query(
        `INSERT INTO absence_files (request_id, file_name, mime_type, size_bytes, sha256, data) VALUES ($1,$2,$3,$4,$5,$6)`,
        [requestId, path.basename(f.originalname).slice(0, 120), FILE_TYPES[ext], f.size, crypto.createHash("sha256").update(f.buffer).digest("hex"), f.buffer]
      );
    }

    const label = kind === "medical" ? "Medical absence" : "Absence";
    const dates = from.s === to.s ? from.s : `${from.s} to ${to.s}`;
    await notifyUsers(client, approvers.map((a) => a.userId), `${label} request: ${student.full_name} (${student.roll})`, `${dates} · ${chosen.map((c) => c.courseCode).join(", ")}. Open Absence Requests to read the mail and decide.`);
    const assistants = kind === "medical" ? await medicalAssistantsOf(student.department, client) : [];
    await notifyUsers(client, assistants.map((a) => a.user_id), `Medical paper: ${student.full_name} (${student.roll})`, `${dates} · ${chosen.map((c) => c.courseCode).join(", ")}. Open Medical Papers to review it.`);
    await client.query("COMMIT");

    return res.status(201).json({
      id: requestId,
      routedTo: approvers.map((a) => ({ name: a.name, role: ROLE_LABELS[a.role] })),
      medicalAssistants: assistants.length,
      message: `Sent to ${approvers.map((a) => `${a.name} (${ROLE_LABELS[a.role].toLowerCase()})`).join(" and ")}.${
        kind === "medical" ? (assistants.length ? " Your medical paper also went to the medical assistant." : " No medical assistant is assigned to your department yet; your paper will be reviewed when one is.") : ""}`,
    });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    return handle(res, err, "Could not send your request");
  } finally {
    client.release();
  }
});

/** GET /api/absence/student/requests — my requests and where each one stands. */
router.get("/student/requests", requireAuth, requireRole("student"), async (req, res) => {
  try {
    return res.json(await fetchRequests(`r.student_user_id = $1`, [req.user.id], { mailVisible: true }));
  } catch (err) {
    return handle(res, err, "Could not load your requests");
  }
});

/* ============================================================
 * Department head and advisor: read the mail, approve or decline
 * ============================================================ */

/** GET /api/absence/approver/requests?status=pending|decided */
router.get("/approver/requests", requireAuth, requireRole("faculty"), async (req, res) => {
  try {
    const status = req.query.status === "decided" ? "decided" : "pending";
    const where = status === "pending"
      ? `r.status = 'pending' AND EXISTS (SELECT 1 FROM absence_approvals a WHERE a.request_id = r.id AND a.user_id = $1 AND a.decision = 'pending')`
      : `EXISTS (SELECT 1 FROM absence_approvals a WHERE a.request_id = r.id AND a.user_id = $1) AND NOT (r.status = 'pending' AND EXISTS (SELECT 1 FROM absence_approvals a WHERE a.request_id = r.id AND a.user_id = $1 AND a.decision = 'pending'))`;
    const list = await fetchRequests(where, [req.user.id], { mailVisible: true });
    return res.json(list.map((r) => ({ ...r, myDecision: r.approvals.find((a) => a.userId === req.user.id)?.decision })));
  } catch (err) {
    return handle(res, err, "Could not load the requests");
  }
});

/**
 * POST /api/absence/approver/requests/:id/decision   body: { decision: 'approved' | 'declined', comment? }
 * A decline needs a comment. When the last required approval comes in, the course teachers are told.
 */
router.post("/approver/requests/:id/decision", requireAuth, requireRole("faculty"), async (req, res) => {
  const client = await pool.connect();
  try {
    const decision = req.body.decision;
    if (!["approved", "declined"].includes(decision)) throw new HttpError(400, "decision must be 'approved' or 'declined'");
    const comment = text(req.body.comment, 2000, "The comment");
    if (decision === "declined" && !comment) throw new HttpError(400, "Write a short reason for declining so the student knows why");

    await client.query("BEGIN");
    const found = await client.query(
      `SELECT r.*, s.full_name AS account_name, s.roll, s.id AS student_id, to_char(r.from_date, 'YYYY-MM-DD') AS from_text, to_char(r.to_date, 'YYYY-MM-DD') AS to_text
       FROM absence_requests r JOIN users s ON s.id = r.student_user_id WHERE r.id = $1 FOR UPDATE OF r`,
      [req.params.id]
    );
    const request = found.rows[0];
    const mine = request && (await client.query(`SELECT id, role, decision FROM absence_approvals WHERE request_id = $1 AND user_id = $2`, [request.id, req.user.id])).rows[0];
    if (!request || !mine) throw new HttpError(404, "Request not found");
    if (request.status !== "pending") throw new HttpError(409, `This request is already ${request.status}`);
    if (mine.decision !== "pending") throw new HttpError(409, "You have already decided on this request");

    await client.query(`UPDATE absence_approvals SET decision = $2, comment = $3, decided_at = now() WHERE id = $1`, [mine.id, decision, comment]);
    const all = await client.query(
      `SELECT a.user_id, a.role, a.decision, u.full_name FROM absence_approvals a JOIN users u ON u.id = a.user_id WHERE a.request_id = $1`,
      [request.id]
    );
    const me = all.rows.find((a) => a.user_id === req.user.id);
    const anyDeclined = all.rows.some((a) => a.decision === "declined");
    const approvedCount = all.rows.filter((a) => a.decision === "approved").length;
    const done = anyDeclined || (APPROVERS_NEEDED === "all" ? approvedCount === all.rows.length : approvedCount >= 1);

    let finalStatus = "pending";
    if (done) {
      finalStatus = anyDeclined ? "declined" : "approved";
      await client.query(`UPDATE absence_requests SET status = $2, decided_at = now() WHERE id = $1`, [request.id, finalStatus]);
    }

    const dates = request.from_text === request.to_text ? request.from_text : `${request.from_text} to ${request.to_text}`;
    if (finalStatus === "declined") {
      await notifyUsers(client, [request.student_id], `Absence request declined by ${me.full_name}`, `${ROLE_LABELS[me.role]}: ${comment}`);
    } else if (finalStatus === "approved") {
      const who = all.rows.map((a) => `${a.full_name} (${ROLE_LABELS[a.role].toLowerCase()})`).join(" and ");
      await notifyUsers(client, [request.student_id], "Your absence request was approved", `Approved by ${who}. Your course teachers have been told.`);
      const teachers = await client.query(
        `SELECT cot.teacher_user_id, array_agg(DISTINCT c.course_code || ' ' || c.title ORDER BY c.course_code || ' ' || c.title) AS courses
         FROM absence_courses ac
         JOIN course_offerings co ON co.id = ac.offering_id JOIN courses c ON c.id = co.course_id
         JOIN course_offering_teachers cot ON cot.offering_id = co.id
         WHERE ac.request_id = $1 GROUP BY cot.teacher_user_id`,
        [request.id]
      );
      for (const t of teachers.rows) {
        await notifyUsers(
          client, [t.teacher_user_id], `Absence approved: roll ${request.roll}`,
          `${request.account_name} (roll ${request.roll}) was absent ${dates} (${request.kind === "medical" ? "medical" : "other reason"}) in ${t.courses.join("; ")}. Permission approved by ${who}.`
        );
      }
    } else {
      await notifyUsers(client, [request.student_id], `${me.full_name} ${decision} your absence request`, "The other person who has to decide is still reading it.");
    }
    await client.query("COMMIT");
    return res.json({ status: finalStatus, message: finalStatus === "approved" ? "Approved. The course teachers were notified." : finalStatus === "declined" ? "Declined. The student was told why." : "Your decision was saved. The request is still waiting for the other approver." });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    return handle(res, err, "Could not save your decision");
  } finally {
    client.release();
  }
});

/* ============================================================
 * Medical assistant: review the papers
 * ============================================================ */

async function myMedicalDepartments(userId) {
  const r = await pool.query(`SELECT DISTINCT department FROM staff_positions WHERE user_id = $1 AND kind = 'medical_assistant'`, [userId]);
  return r.rows.map((x) => x.department);
}

/** GET /api/absence/medical/requests?status=pending|reviewed — medical absences of my department(s), without the mail. */
router.get("/medical/requests", requireAuth, requireRole("other"), async (req, res) => {
  try {
    const departments = await myMedicalDepartments(req.user.id);
    if (departments.length === 0) return res.status(403).json({ error: "You are not a medical assistant" });
    const reviewed = req.query.status === "reviewed";
    return res.json(
      await fetchRequests(`r.kind = 'medical' AND r.department = ANY($1::text[]) AND r.medical_status ${reviewed ? "<>" : "="} 'pending'`, [departments], { mailVisible: false })
    );
  } catch (err) {
    return handle(res, err, "Could not load the medical papers");
  }
});

/** POST /api/absence/medical/requests/:id/review   body: { decision: 'approved' | 'declined', comment? } */
router.post("/medical/requests/:id/review", requireAuth, requireRole("other"), async (req, res) => {
  const client = await pool.connect();
  try {
    const decision = req.body.decision;
    if (!["approved", "declined"].includes(decision)) throw new HttpError(400, "decision must be 'approved' or 'declined'");
    const comment = text(req.body.comment, 2000, "The comment");
    if (decision === "declined" && !comment) throw new HttpError(400, "Write the reason for declining the paper");

    await client.query("BEGIN");
    const found = await client.query(`SELECT * FROM absence_requests WHERE id = $1 AND kind = 'medical' FOR UPDATE`, [req.params.id]);
    const request = found.rows[0];
    const allowed = request && (await client.query(`SELECT 1 FROM staff_positions WHERE user_id = $1 AND kind = 'medical_assistant' AND department = $2`, [req.user.id, request.department])).rows[0];
    if (!request || !allowed) throw new HttpError(404, "Request not found");
    if (request.medical_status !== "pending") throw new HttpError(409, `This paper was already ${request.medical_status}`);

    await client.query(
      `UPDATE absence_requests SET medical_status = $2, medical_comment = $3, medical_reviewed_by = $4, medical_reviewed_at = now() WHERE id = $1`,
      [request.id, decision, comment, req.user.id]
    );
    const who = (await client.query(`SELECT full_name FROM users WHERE id = $1`, [req.user.id])).rows[0].full_name;
    await notifyUsers(client, [request.student_user_id], `Your medical paper was ${decision}`, `${who} (medical assistant)${comment ? `: ${comment}` : ""}`);
    await client.query("COMMIT");
    return res.json({ message: `Paper ${decision}.` });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    return handle(res, err, "Could not save the review");
  } finally {
    client.release();
  }
});

/* ============================================================
 * Medical papers: who may open them, and what the dashboard shows
 * ============================================================ */

/** GET /api/absence/files/:id — the student, the head / advisor of that request, or a medical assistant of the department. */
router.get("/files/:id", requireAuth, async (req, res) => {
  try {
    const found = await pool.query(
      `SELECT f.file_name, f.mime_type, f.data, r.student_user_id, r.department, r.id AS request_id
       FROM absence_files f JOIN absence_requests r ON r.id = f.request_id WHERE f.id = $1`,
      [req.params.id]
    );
    const file = found.rows[0];
    let ok = false;
    if (file) {
      if (file.student_user_id === req.user.id) ok = true;
      else if ((await pool.query(`SELECT 1 FROM absence_approvals WHERE request_id = $1 AND user_id = $2`, [file.request_id, req.user.id])).rows[0]) ok = true;
      else if ((await pool.query(`SELECT 1 FROM staff_positions WHERE user_id = $1 AND kind = 'medical_assistant' AND department = $2`, [req.user.id, file.department])).rows[0]) ok = true;
    }
    if (!ok) return res.status(404).json({ error: "File not found" });
    res.setHeader("Content-Type", file.mime_type);
    res.setHeader("Content-Disposition", `inline; filename="${file.file_name.replace(/[^\w.\- ]/g, "_")}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    return res.send(Buffer.from(file.data)); // bytea comes back as a Buffer from pg; Buffer.from keeps it binary either way
  } catch (err) {
    return handle(res, err, "Could not open the file");
  }
});

/** GET /api/absence/me — which absence menus this person needs. */
router.get("/me", requireAuth, async (req, res) => {
  try {
    const out = { isApprover: false, pendingApprovals: 0, isMedicalAssistant: false, pendingMedical: 0 };
    if (req.user.role === "faculty") {
      const roles = await pool.query(
        `SELECT (EXISTS (SELECT 1 FROM department_heads WHERE user_id = $1) OR EXISTS (SELECT 1 FROM advisors WHERE user_id = $1)
                 OR EXISTS (SELECT 1 FROM absence_approvals WHERE user_id = $1)) AS is_approver,
                (SELECT count(*) FROM absence_approvals a JOIN absence_requests r ON r.id = a.request_id
                  WHERE a.user_id = $1 AND a.decision = 'pending' AND r.status = 'pending')::int AS pending`,
        [req.user.id]
      );
      out.isApprover = roles.rows[0].is_approver;
      out.pendingApprovals = roles.rows[0].pending;
    }
    if (req.user.role === "other") {
      const departments = await myMedicalDepartments(req.user.id);
      out.isMedicalAssistant = departments.length > 0;
      if (departments.length) {
        const n = await pool.query(`SELECT count(*)::int AS n FROM absence_requests WHERE kind = 'medical' AND medical_status = 'pending' AND department = ANY($1::text[])`, [departments]);
        out.pendingMedical = n.rows[0].n;
      }
    }
    return res.json(out);
  } catch (err) {
    return handle(res, err, "Could not load your absence details");
  }
});

module.exports = router;
