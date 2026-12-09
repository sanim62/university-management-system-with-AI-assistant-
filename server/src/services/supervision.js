/**
 * Shared helpers for advisors, supervisors and projects.
 */
const pool = require("../config/db");

const KINDS = ["sdp", "thesis"];
const KIND_LABELS = { sdp: "System Development Project", thesis: "Thesis" };

/** Where each project (part) runs unless the department has chosen otherwise. */
const DEFAULT_TERMS = { sdp: { 1: "3-2" }, thesis: { 1: "4-1", 2: "4-2" } };

/** The terms the department's projects run in: { sdp: {1}, thesis: {1, 2} }. */
async function getProjectTerms(department, db = pool) {
  const result = await db.query(`SELECT kind, part, term_code FROM project_settings WHERE department = $1`, [department]);
  const terms = { sdp: { ...DEFAULT_TERMS.sdp }, thesis: { ...DEFAULT_TERMS.thesis } };
  for (const r of result.rows) terms[r.kind][r.part] = r.term_code;
  return terms;
}

/** Current CGPA (published results only) for a set of rolls: { roll: number } — rolls with no results are absent. */
async function cgpaByRoll(rolls, db = pool) {
  if (rolls.length === 0) return {};
  const result = await db.query(
    `SELECT sr.roll,
            ROUND(SUM(c.credit * gs.grade_point) / NULLIF(SUM(c.credit), 0), 2) AS cgpa
     FROM student_results sr
     JOIN result_batches rb ON rb.id = sr.batch_id AND rb.status = 'published'
     JOIN course_offerings co ON co.id = sr.offering_id
     JOIN courses c ON c.id = co.course_id
     JOIN grade_scale gs ON gs.letter_grade = sr.grade
     WHERE sr.roll = ANY($1::text[])
     GROUP BY sr.roll`,
    [rolls]
  );
  return Object.fromEntries(result.rows.filter((r) => r.cgpa !== null).map((r) => [r.roll, Number(r.cgpa)]));
}

async function notifyUsers(db, userIds, title, body) {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (ids.length === 0) return;
  await db.query(
    `INSERT INTO notifications (user_id, title, body, kind) SELECT unnest($1::int[]), $2, $3, 'general'`,
    [ids, title, body]
  );
}

/**
 * Loads a project and works out who the caller is to it.
 * Returns { project, members, role } with role 'supervisor' or 'member', or null if the
 * project doesn't exist or the caller has nothing to do with it.
 */
async function loadProjectFor(projectId, userId, db = pool) {
  const found = await db.query(
    `SELECT p.*, s.full_name AS supervisor_name, s.email AS supervisor_email, s.position AS supervisor_position
     FROM projects p JOIN users s ON s.id = p.supervisor_id WHERE p.id = $1`,
    [projectId]
  );
  const project = found.rows[0];
  if (!project) return null;
  const members = await db.query(
    `SELECT u.id, u.full_name, u.roll, u.session, u.year_semester
     FROM project_members m JOIN users u ON u.id = m.student_user_id
     WHERE m.project_id = $1 ORDER BY u.roll`,
    [projectId]
  );
  let role = null;
  if (project.supervisor_id === userId) role = "supervisor";
  else if (members.rows.some((m) => m.id === userId)) role = "member";
  if (!role) return null;
  return { project, members: members.rows, role };
}

module.exports = { KINDS, KIND_LABELS, DEFAULT_TERMS, getProjectTerms, cgpaByRoll, notifyUsers, loadProjectFor };
