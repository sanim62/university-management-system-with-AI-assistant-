const express = require("express");
const pool = require("../config/db");
const { requireAuth, requireAdminLevel } = require("../middleware/auth");
const { blockedForDepartment } = require("../services/adminScope");
const { KINDS, KIND_LABELS, getProjectTerms, notifyUsers } = require("../services/supervision");

const router = express.Router();
router.use(requireAuth, requireAdminLevel("main", "department"));

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function clean(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function parseRolls(value) {
  const list = Array.isArray(value) ? value : String(value || "").split(/[\s,;]+/);
  return [...new Set(list.map((r) => String(r).trim()).filter(Boolean))];
}

/** Distinct, trimmed names (domains), capped so a form stays readable. */
function parseNames(value, label, max = 30) {
  const list = Array.isArray(value) ? value : [];
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const name = String(raw || "").trim();
    if (!name) continue;
    if (name.length > 60) throw new HttpError(400, `${label} "${name.slice(0, 20)}..." is too long (60 characters at most)`);
    if (seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.push(name);
  }
  if (out.length > max) throw new HttpError(400, `Please use at most ${max} ${label.toLowerCase()}s`);
  return out;
}

function handle(res, err, fallback) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  console.error(err);
  return res.status(500).json({ error: fallback });
}

/* ============================================================
 * Terms the projects run in (per department)
 * ============================================================ */

/** GET /api/project-admin/settings?department= */
router.get("/settings", async (req, res) => {
  const department = clean(req.query.department);
  if (!department) return res.status(400).json({ error: "department is required" });
  if (blockedForDepartment(req, res, department)) return;
  try {
    const terms = await getProjectTerms(department);
    return res.json({ department, sdpTerm: terms.sdp[1], thesisPart1Term: terms.thesis[1], thesisPart2Term: terms.thesis[2] });
  } catch (err) {
    return handle(res, err, "Could not load the project terms");
  }
});

/** PUT /api/project-admin/settings  body: { department, sdpTerm, thesisPart1Term, thesisPart2Term } */
router.put("/settings", async (req, res) => {
  const department = clean(req.body.department);
  const { sdpTerm, thesisPart1Term, thesisPart2Term } = req.body;
  if (!department || !sdpTerm || !thesisPart1Term || !thesisPart2Term) {
    return res.status(400).json({ error: "department and all three terms are required" });
  }
  if (blockedForDepartment(req, res, department)) return;
  if (thesisPart1Term === thesisPart2Term) return res.status(400).json({ error: "Thesis part 1 and part 2 must run in different terms" });

  const client = await pool.connect();
  try {
    const known = await client.query(`SELECT code FROM terms WHERE code = ANY($1::text[])`, [[sdpTerm, thesisPart1Term, thesisPart2Term]]);
    if (known.rowCount !== new Set([sdpTerm, thesisPart1Term, thesisPart2Term]).size) {
      return res.status(400).json({ error: "One of the terms is not a valid term" });
    }
    await client.query("BEGIN");
    for (const [kind, part, term] of [["sdp", 1, sdpTerm], ["thesis", 1, thesisPart1Term], ["thesis", 2, thesisPart2Term]]) {
      await client.query(
        `INSERT INTO project_settings (department, kind, part, term_code) VALUES ($1, $2, $3, $4)
         ON CONFLICT (department, kind, part) DO UPDATE SET term_code = EXCLUDED.term_code`,
        [department, kind, part, term]
      );
    }
    await client.query("COMMIT");
    return res.json({ message: "Project terms saved." });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    return handle(res, err, "Could not save the project terms");
  } finally {
    client.release();
  }
});

/* ============================================================
 * Supervisors
 * ============================================================ */

/** GET /api/project-admin/supervisors?department= — promoted supervisors, and the teachers of the department. */
router.get("/supervisors", async (req, res) => {
  const department = clean(req.query.department);
  if (!department) return res.status(400).json({ error: "department is required" });
  if (blockedForDepartment(req, res, department)) return;
  try {
    const supervisors = await pool.query(
      `SELECT r.id, r.user_id, r.kind, u.full_name, u.position, u.email,
              (SELECT count(*) FROM projects p WHERE p.supervisor_id = r.user_id AND p.kind = r.kind)::int AS project_count
       FROM supervisor_roles r JOIN users u ON u.id = r.user_id
       WHERE r.department = $1 ORDER BY r.kind, u.full_name`,
      [department]
    );
    const teachers = await pool.query(
      `SELECT id, full_name, position, email FROM users WHERE role = 'faculty' AND is_verified AND department = $1 ORDER BY full_name`,
      [department]
    );
    return res.json({
      supervisors: supervisors.rows.map((r) => ({
        id: r.id, userId: r.user_id, kind: r.kind, name: r.full_name, position: r.position, email: r.email, projectCount: r.project_count,
      })),
      teachers: teachers.rows.map((t) => ({ userId: t.id, name: t.full_name, position: t.position, email: t.email })),
    });
  } catch (err) {
    return handle(res, err, "Could not load supervisors");
  }
});

/** POST /api/project-admin/supervisors/promote  body: { userId, kind } */
router.post("/supervisors/promote", async (req, res) => {
  const userId = Number(req.body.userId);
  const kind = req.body.kind;
  if (!Number.isInteger(userId) || !KINDS.includes(kind)) return res.status(400).json({ error: "userId and kind ('sdp' or 'thesis') are required" });
  try {
    const found = await pool.query(`SELECT id, full_name, department, role, is_verified FROM users WHERE id = $1`, [userId]);
    const teacher = found.rows[0];
    if (!teacher || teacher.role !== "faculty") return res.status(404).json({ error: "That teacher was not found" });
    if (!teacher.is_verified) return res.status(400).json({ error: "This teacher has not verified their account yet" });
    if (blockedForDepartment(req, res, teacher.department)) return;

    await pool.query(`INSERT INTO supervisor_roles (user_id, kind, department, assigned_by) VALUES ($1, $2, $3, $4)`, [teacher.id, kind, teacher.department, req.user.id]);
    await notifyUsers(pool, [teacher.id], `You are now a ${KIND_LABELS[kind]} supervisor`, "Open Supervised Projects to see the groups placed under you.");
    return res.status(201).json({ message: `${teacher.full_name} is now a ${KIND_LABELS[kind]} supervisor.` });
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: `This teacher is already a ${KIND_LABELS[kind]} supervisor` });
    return handle(res, err, "Could not promote this teacher");
  }
});

/** POST /api/project-admin/supervisors/demote  body: { id } — only when they supervise no project of that kind. */
router.post("/supervisors/demote", async (req, res) => {
  const id = Number(req.body.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: "id is required" });
  try {
    const found = await pool.query(
      `SELECT r.id, r.user_id, r.kind, r.department, u.full_name,
              (SELECT count(*) FROM projects p WHERE p.supervisor_id = r.user_id AND p.kind = r.kind)::int AS project_count
       FROM supervisor_roles r JOIN users u ON u.id = r.user_id WHERE r.id = $1`,
      [id]
    );
    const row = found.rows[0];
    if (!row) return res.status(404).json({ error: "That supervisor no longer exists" });
    if (blockedForDepartment(req, res, row.department)) return;
    if (row.project_count > 0) {
      return res.status(409).json({ error: `${row.full_name} still supervises ${row.project_count} ${KIND_LABELS[row.kind]} project(s). Move those to another supervisor first.` });
    }
    await pool.query(`DELETE FROM supervisor_roles WHERE id = $1`, [id]);
    await notifyUsers(pool, [row.user_id], `You are no longer a ${KIND_LABELS[row.kind]} supervisor`, "The department admin ended this role.");
    return res.json({ message: `${row.full_name} is no longer a ${KIND_LABELS[row.kind]} supervisor.` });
  } catch (err) {
    return handle(res, err, "Could not remove this supervisor");
  }
});

/* ============================================================
 * Forms
 * ============================================================ */

/**
 * POST /api/project-admin/forms
 * body: { department, session, kind, title, instructions?, deadline?, notifyTerm?, domains: [...] }
 * Releases the form and notifies the active students of that batch. notifyTerm limits the notice
 * to students currently in that term — use it in the term break, when the students are still in
 * the previous term and about to be promoted.
 */
router.post("/forms", async (req, res) => {
  try {
    const department = clean(req.body.department);
    const session = clean(req.body.session);
    const kind = req.body.kind;
    const title = clean(req.body.title);
    const instructions = clean(req.body.instructions);
    const deadline = clean(req.body.deadline);
    const notifyTerm = clean(req.body.notifyTerm);
    if (!department || !session || !KINDS.includes(kind) || !title) {
      throw new HttpError(400, "department, batch, kind and title are required");
    }
    if (title.length > 150) throw new HttpError(400, "The title is too long");
    if (deadline && !/^\d{4}-\d{2}-\d{2}$/.test(deadline)) throw new HttpError(400, "Deadline must look like 2026-12-31");
    if (blockedForDepartment(req, res, department)) return;
    const domains = parseNames(req.body.domains, "Domain");
    if (domains.length === 0) throw new HttpError(400, "Add at least one domain students can choose from");

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const form = await client.query(
        `INSERT INTO project_forms (department, session, kind, title, instructions, deadline, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [department, session, kind, title, instructions, deadline, req.user.id]
      );
      const formId = form.rows[0].id;
      await client.query(`INSERT INTO project_form_domains (form_id, name) SELECT $1, unnest($2::text[])`, [formId, domains]);

      const notified = await client.query(
        `INSERT INTO notifications (user_id, title, body, kind)
         SELECT u.id, $1, $2, 'general' FROM users u
         WHERE u.role = 'student' AND u.student_status = 'active' AND u.department = $3 AND u.session = $4
           AND ($5::text IS NULL OR u.year_semester = $5)`,
        [
          `${KIND_LABELS[kind]} form: ${title}`,
          `Submit your project title, key points and domain from the Projects menu${deadline ? ` before ${deadline}` : ""}.`,
          department, session, notifyTerm,
        ]
      );
      await client.query("COMMIT");
      return res.status(201).json({ id: formId, notifiedCount: notified.rowCount });
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    return handle(res, err, "Could not release the form");
  }
});

/** GET /api/project-admin/forms?department=&session=&kind= */
router.get("/forms", async (req, res) => {
  const department = clean(req.query.department);
  const session = clean(req.query.session);
  const kind = clean(req.query.kind);
  if (!department) return res.status(400).json({ error: "department is required" });
  if (blockedForDepartment(req, res, department)) return;
  try {
    const forms = await pool.query(
      `SELECT f.id, f.session, f.kind, f.title, f.instructions, to_char(f.deadline, 'YYYY-MM-DD') AS deadline, f.is_open, f.created_at,
              (SELECT count(*) FROM project_submissions s WHERE s.form_id = f.id)::int AS submission_count,
              (SELECT count(*) FROM project_submissions s JOIN project_members m
                 ON m.student_user_id = s.student_user_id AND m.kind = f.kind WHERE s.form_id = f.id)::int AS assigned_count
       FROM project_forms f
       WHERE f.department = $1 AND ($2::text IS NULL OR f.session = $2) AND ($3::text IS NULL OR f.kind = $3)
       ORDER BY f.created_at DESC`,
      [department, session, kind]
    );
    const domains = await pool.query(
      `SELECT d.id, d.form_id, d.name, (SELECT count(*) FROM project_submission_domains x WHERE x.domain_id = d.id)::int AS uses
       FROM project_form_domains d WHERE d.form_id = ANY($1::int[]) ORDER BY d.id`,
      [forms.rows.map((f) => f.id)]
    );
    return res.json(
      forms.rows.map((f) => ({
        id: f.id, session: f.session, kind: f.kind, title: f.title, instructions: f.instructions,
        deadline: f.deadline, isOpen: f.is_open, createdAt: f.created_at,
        submissionCount: f.submission_count, assignedCount: f.assigned_count,
        domains: domains.rows.filter((d) => d.form_id === f.id).map((d) => ({ id: d.id, name: d.name, uses: d.uses })),
      }))
    );
  } catch (err) {
    return handle(res, err, "Could not load the forms");
  }
});

async function loadFormForAdmin(req, res, formId) {
  const found = await pool.query(`SELECT * FROM project_forms WHERE id = $1`, [formId]);
  const form = found.rows[0];
  if (!form) {
    res.status(404).json({ error: "Form not found" });
    return null;
  }
  if (blockedForDepartment(req, res, form.department)) return null;
  return form;
}

/** POST /api/project-admin/forms/:id/domains  body: { name } — add a domain to a form that is already out. */
router.post("/forms/:id/domains", async (req, res) => {
  try {
    const form = await loadFormForAdmin(req, res, Number(req.params.id));
    if (!form) return;
    const [name] = parseNames([req.body.name], "Domain");
    if (!name) throw new HttpError(400, "A domain name is required");
    const inserted = await pool.query(`INSERT INTO project_form_domains (form_id, name) VALUES ($1, $2) RETURNING id, name`, [form.id, name]);
    return res.status(201).json({ id: inserted.rows[0].id, name: inserted.rows[0].name, uses: 0 });
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: "This domain is already on the form" });
    return handle(res, err, "Could not add the domain");
  }
});

/** DELETE /api/project-admin/forms/:id/domains/:domainId — only a domain no student has chosen. */
router.delete("/forms/:id/domains/:domainId", async (req, res) => {
  try {
    const form = await loadFormForAdmin(req, res, Number(req.params.id));
    if (!form) return;
    const used = await pool.query(`SELECT count(*)::int AS n FROM project_submission_domains WHERE domain_id = $1`, [req.params.domainId]);
    if (used.rows[0].n > 0) return res.status(409).json({ error: "Students have already chosen this domain, so it can't be removed" });
    const deleted = await pool.query(`DELETE FROM project_form_domains WHERE id = $1 AND form_id = $2`, [req.params.domainId, form.id]);
    if (deleted.rowCount === 0) return res.status(404).json({ error: "Domain not found" });
    return res.json({ message: "Domain removed" });
  } catch (err) {
    return handle(res, err, "Could not remove the domain");
  }
});

/** POST /api/project-admin/forms/:id/status  body: { isOpen } — close or reopen a form. */
router.post("/forms/:id/status", async (req, res) => {
  try {
    const form = await loadFormForAdmin(req, res, Number(req.params.id));
    if (!form) return;
    await pool.query(`UPDATE project_forms SET is_open = $2 WHERE id = $1`, [form.id, Boolean(req.body.isOpen)]);
    return res.json({ message: req.body.isOpen ? "Form reopened" : "Form closed" });
  } catch (err) {
    return handle(res, err, "Could not update the form");
  }
});

/** GET /api/project-admin/forms/:id/submissions — what the students sent in, and who is already placed. */
router.get("/forms/:id/submissions", async (req, res) => {
  try {
    const form = await loadFormForAdmin(req, res, Number(req.params.id));
    if (!form) return;
    const rows = await pool.query(
      `SELECT s.id, s.title, s.key_points, s.partner_roll, s.created_at, s.updated_at,
              u.id AS student_id, u.full_name, u.roll, u.session, u.year_semester,
              COALESCE((SELECT array_agg(d.name ORDER BY d.name) FROM project_submission_domains x
                         JOIN project_form_domains d ON d.id = x.domain_id WHERE x.submission_id = s.id), '{}') AS domains,
              m.project_id
       FROM project_submissions s
       JOIN users u ON u.id = s.student_user_id
       LEFT JOIN project_members m ON m.student_user_id = s.student_user_id AND m.kind = $2
       WHERE s.form_id = $1 ORDER BY u.roll`,
      [form.id, form.kind]
    );
    return res.json({
      form: { id: form.id, kind: form.kind, title: form.title, department: form.department, session: form.session },
      submissions: rows.rows.map((r) => ({
        id: r.id, title: r.title, keyPoints: r.key_points, partnerRoll: r.partner_roll, domains: r.domains,
        studentName: r.full_name, roll: r.roll, batch: r.session, term: r.year_semester,
        submittedAt: r.updated_at, projectId: r.project_id,
      })),
    });
  } catch (err) {
    return handle(res, err, "Could not load the submissions");
  }
});

/* ============================================================
 * Projects: put students under a supervisor
 * ============================================================ */

async function projectsWithPeople(where, params) {
  const projects = await pool.query(
    `SELECT p.id, p.kind, p.department, p.session, p.title, p.key_points, p.domains, p.part, p.created_at,
            p.supervisor_id, s.full_name AS supervisor_name,
            (SELECT count(*) FROM weekly_records w WHERE w.project_id = p.id)::int AS week_count
     FROM projects p JOIN users s ON s.id = p.supervisor_id
     WHERE ${where} ORDER BY p.created_at DESC`,
    params
  );
  const members = await pool.query(
    `SELECT m.project_id, u.id, u.full_name, u.roll FROM project_members m JOIN users u ON u.id = m.student_user_id
     WHERE m.project_id = ANY($1::int[]) ORDER BY u.roll`,
    [projects.rows.map((p) => p.id)]
  );
  const termCache = {};
  const out = [];
  for (const p of projects.rows) {
    termCache[p.department] ||= await getProjectTerms(p.department);
    out.push({
      id: p.id, kind: p.kind, department: p.department, batch: p.session, title: p.title, keyPoints: p.key_points,
      domains: p.domains, part: p.part, term: termCache[p.department][p.kind][p.part] || null,
      supervisorId: p.supervisor_id, supervisorName: p.supervisor_name, weekCount: p.week_count,
      members: members.rows.filter((m) => m.project_id === p.id).map((m) => ({ id: m.id, name: m.full_name, roll: m.roll })),
    });
  }
  return out;
}

/** GET /api/project-admin/projects?department=&session=&kind= */
router.get("/projects", async (req, res) => {
  const department = clean(req.query.department);
  const session = clean(req.query.session);
  const kind = clean(req.query.kind);
  if (!department) return res.status(400).json({ error: "department is required" });
  if (blockedForDepartment(req, res, department)) return;
  try {
    return res.json(
      await projectsWithPeople(`p.department = $1 AND ($2::text IS NULL OR p.session = $2) AND ($3::text IS NULL OR p.kind = $3)`, [department, session, kind])
    );
  } catch (err) {
    return handle(res, err, "Could not load the projects");
  }
});

/**
 * POST /api/project-admin/projects
 * body: { kind, department, session, rolls, supervisorId, title, keyPoints?, domains?, submissionId? }
 * Thesis: exactly one student. SDP: one or two students (a group of two is the normal case).
 * Every roll must belong to an active student of that department AND batch, and the supervisor
 * must have been promoted for this kind in this department.
 */
router.post("/projects", async (req, res) => {
  const client = await pool.connect();
  try {
    const kind = req.body.kind;
    const department = clean(req.body.department);
    const session = clean(req.body.session);
    const rolls = parseRolls(req.body.rolls);
    const supervisorId = Number(req.body.supervisorId);
    const title = clean(req.body.title);
    const keyPoints = clean(req.body.keyPoints);
    const submissionId = req.body.submissionId ? Number(req.body.submissionId) : null;
    if (!KINDS.includes(kind) || !department || !session || !Number.isInteger(supervisorId) || !title) {
      throw new HttpError(400, "kind, department, batch, supervisor and title are required");
    }
    if (title.length > 200) throw new HttpError(400, "The title is too long");
    if (kind === "thesis" && rolls.length !== 1) throw new HttpError(400, "A thesis has exactly one student");
    if (kind === "sdp" && (rolls.length < 1 || rolls.length > 2)) throw new HttpError(400, "A system development project group has one or two students (two is the normal group)");
    if (blockedForDepartment(req, res, department)) return;
    const domains = parseNames(req.body.domains, "Domain");

    await client.query("BEGIN");

    const supervisor = await client.query(
      `SELECT r.user_id, u.full_name FROM supervisor_roles r JOIN users u ON u.id = r.user_id
       WHERE r.user_id = $1 AND r.kind = $2 AND r.department = $3`,
      [supervisorId, kind, department]
    );
    if (!supervisor.rows[0]) throw new HttpError(400, `That teacher is not a ${KIND_LABELS[kind]} supervisor of ${department}. Promote them first.`);

    const students = await client.query(
      `SELECT id, roll, full_name, student_status FROM users
       WHERE role = 'student' AND roll = ANY($1::text[]) AND department = $2 AND session = $3 FOR UPDATE`,
      [rolls, department, session]
    );
    const missing = rolls.filter((r) => !students.rows.some((s) => s.roll === r));
    if (missing.length) throw new HttpError(400, `No registered student in ${department}, batch ${session} with roll: ${missing.join(", ")}`);
    const inactive = students.rows.filter((s) => s.student_status !== "active");
    if (inactive.length) throw new HttpError(400, `Inactive student(s): ${inactive.map((s) => s.roll).join(", ")}`);

    const taken = await client.query(
      `SELECT u.roll FROM project_members m JOIN users u ON u.id = m.student_user_id WHERE m.kind = $1 AND m.student_user_id = ANY($2::int[])`,
      [kind, students.rows.map((s) => s.id)]
    );
    if (taken.rows.length) throw new HttpError(409, `Already in a ${KIND_LABELS[kind]} group: ${taken.rows.map((r) => r.roll).join(", ")}`);

    if (submissionId) {
      const sub = await client.query(
        `SELECT f.kind, f.department, f.session FROM project_submissions s JOIN project_forms f ON f.id = s.form_id WHERE s.id = $1`,
        [submissionId]
      );
      if (!sub.rows[0] || sub.rows[0].kind !== kind || sub.rows[0].department !== department || sub.rows[0].session !== session) {
        throw new HttpError(400, "That submission doesn't belong to this kind, department and batch");
      }
    }

    const project = await client.query(
      `INSERT INTO projects (kind, department, session, title, key_points, domains, supervisor_id, submission_id, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [kind, department, session, title, keyPoints, domains, supervisorId, submissionId, req.user.id]
    );
    const projectId = project.rows[0].id;
    await client.query(
      `INSERT INTO project_members (project_id, student_user_id, kind) SELECT $1, unnest($2::int[]), $3`,
      [projectId, students.rows.map((s) => s.id), kind]
    );

    const names = students.rows.map((s) => `${s.full_name} (${s.roll})`).join(" and ");
    await notifyUsers(client, students.rows.map((s) => s.id), `Your ${KIND_LABELS[kind]} supervisor`, `${supervisor.rows[0].full_name} is your supervisor for "${title}". Open Projects to submit your weekly report.`);
    await notifyUsers(client, [supervisorId], `New ${KIND_LABELS[kind]} group`, `${names} — "${title}" — were placed under you.`);
    await client.query("COMMIT");
    return res.status(201).json({ id: projectId, message: `Placed ${names} under ${supervisor.rows[0].full_name}.` });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    if (err.code === "23505") return res.status(409).json({ error: "One of these students is already in a group of this kind" });
    return handle(res, err, "Could not create the project");
  } finally {
    client.release();
  }
});

/** PATCH /api/project-admin/projects/:id  body: { supervisorId } — hand the group to another supervisor. */
router.patch("/projects/:id", async (req, res) => {
  try {
    const supervisorId = Number(req.body.supervisorId);
    if (!Number.isInteger(supervisorId)) throw new HttpError(400, "supervisorId is required");
    const found = await pool.query(`SELECT id, kind, department, title, supervisor_id FROM projects WHERE id = $1`, [req.params.id]);
    const project = found.rows[0];
    if (!project) throw new HttpError(404, "Project not found");
    if (blockedForDepartment(req, res, project.department)) return;
    const sup = await pool.query(
      `SELECT u.full_name FROM supervisor_roles r JOIN users u ON u.id = r.user_id WHERE r.user_id = $1 AND r.kind = $2 AND r.department = $3`,
      [supervisorId, project.kind, project.department]
    );
    if (!sup.rows[0]) throw new HttpError(400, `That teacher is not a ${KIND_LABELS[project.kind]} supervisor of ${project.department}`);
    await pool.query(`UPDATE projects SET supervisor_id = $2 WHERE id = $1`, [project.id, supervisorId]);
    const members = await pool.query(`SELECT student_user_id FROM project_members WHERE project_id = $1`, [project.id]);
    await notifyUsers(pool, members.rows.map((m) => m.student_user_id), "Your supervisor changed", `${sup.rows[0].full_name} is now your supervisor for "${project.title}".`);
    await notifyUsers(pool, [supervisorId], `New ${KIND_LABELS[project.kind]} group`, `"${project.title}" was handed to you.`);
    return res.json({ message: `Now supervised by ${sup.rows[0].full_name}.` });
  } catch (err) {
    return handle(res, err, "Could not change the supervisor");
  }
});

/** DELETE /api/project-admin/projects/:id — only while no weekly record exists (a mistake, not a history). */
router.delete("/projects/:id", async (req, res) => {
  try {
    const found = await pool.query(
      `SELECT p.id, p.department, (SELECT count(*) FROM weekly_records w WHERE w.project_id = p.id)::int AS weeks FROM projects p WHERE p.id = $1`,
      [req.params.id]
    );
    const project = found.rows[0];
    if (!project) throw new HttpError(404, "Project not found");
    if (blockedForDepartment(req, res, project.department)) return;
    if (project.weeks > 0) throw new HttpError(409, "This group already has weekly records, so it can't be deleted. Change its supervisor instead.");
    await pool.query(`DELETE FROM projects WHERE id = $1`, [project.id]);
    return res.json({ message: "Group removed. The students are free to be placed again." });
  } catch (err) {
    return handle(res, err, "Could not delete the project");
  }
});

/** POST /api/project-admin/thesis/advance  body: { department, session } — thesis part 1 → part 2 (the next term). */
router.post("/thesis/advance", async (req, res) => {
  try {
    const department = clean(req.body.department);
    const session = clean(req.body.session);
    if (!department || !session) throw new HttpError(400, "department and batch are required");
    if (blockedForDepartment(req, res, department)) return;
    const advanced = await pool.query(
      `UPDATE projects SET part = 2 WHERE kind = 'thesis' AND part = 1 AND department = $1 AND session = $2 RETURNING id, title`,
      [department, session]
    );
    const terms = await getProjectTerms(department);
    if (advanced.rows.length) {
      const members = await pool.query(`SELECT student_user_id FROM project_members WHERE project_id = ANY($1::int[])`, [advanced.rows.map((p) => p.id)]);
      await notifyUsers(pool, members.rows.map((m) => m.student_user_id), "Thesis part 2 has started", `Your thesis moved to part 2 (${terms.thesis[2]}). Weekly reports now count from week 1 again.`);
    }
    return res.json({ advancedCount: advanced.rowCount, message: `${advanced.rowCount} thesis project(s) moved to part 2 (${terms.thesis[2]}).` });
  } catch (err) {
    return handle(res, err, "Could not move the thesis projects");
  }
});

module.exports = router;
