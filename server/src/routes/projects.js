const express = require("express");
const pool = require("../config/db");
const { requireAuth, requireRole } = require("../middleware/auth");
const { KINDS, KIND_LABELS, getProjectTerms, notifyUsers, loadProjectFor } = require("../services/supervision");

const router = express.Router();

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

const PERFORMANCE = ["poor", "average", "good", "excellent"];
const VISIT = ["pending", "visited", "not_visited"];

function text(value, max, label) {
  const s = typeof value === "string" ? value.trim() : "";
  if (s.length > max) throw new HttpError(400, `${label} is too long (${max} characters at most)`);
  return s || null;
}

function weekShape(w) {
  return {
    id: w.id,
    part: w.part,
    weekNo: w.week_no,
    meetingDate: w.meeting_date_text,
    visitStatus: w.visit_status,
    performance: w.performance,
    supervisorComment: w.supervisor_comment,
    reviewedAt: w.reviewed_at,
    report: {
      prevSummary: w.prev_summary,
      currentActivity: w.current_activity,
      nextPlan: w.next_plan || [],
      submittedAt: w.submitted_at,
      submittedBy: w.submitted_by_name || null,
    },
  };
}

async function projectCard(p, members, terms) {
  return {
    id: p.id,
    kind: p.kind,
    kindLabel: KIND_LABELS[p.kind],
    title: p.title,
    keyPoints: p.key_points,
    domains: p.domains,
    department: p.department,
    batch: p.session,
    part: p.part,
    term: terms[p.kind][p.part] || null,
    supervisor: { id: p.supervisor_id, name: p.supervisor_name, email: p.supervisor_email, position: p.supervisor_position },
    members: members.map((m) => ({ id: m.id, name: m.full_name, roll: m.roll })),
  };
}

/* ============================================================
 * What should the dashboard show me?
 * ============================================================ */

/** GET /api/projects/me */
router.get("/me", requireAuth, async (req, res) => {
  try {
    if (req.user.role === "faculty") {
      const kinds = await pool.query(`SELECT DISTINCT kind FROM supervisor_roles WHERE user_id = $1`, [req.user.id]);
      const supervised = await pool.query(`SELECT count(*)::int AS n FROM projects WHERE supervisor_id = $1`, [req.user.id]);
      return res.json({ supervisorKinds: kinds.rows.map((r) => r.kind), supervisedCount: supervised.rows[0].n, projectCount: 0, openForms: 0 });
    }
    if (req.user.role === "student") {
      const mine = await pool.query(`SELECT count(*)::int AS n FROM project_members WHERE student_user_id = $1`, [req.user.id]);
      const forms = await pool.query(
        `SELECT count(*)::int AS n FROM project_forms f JOIN users u ON u.id = $1
         WHERE f.department = u.department AND f.session = u.session AND f.is_open
           AND (f.deadline IS NULL OR f.deadline >= CURRENT_DATE)`,
        [req.user.id]
      );
      return res.json({ supervisorKinds: [], supervisedCount: 0, projectCount: mine.rows[0].n, openForms: forms.rows[0].n });
    }
    return res.json({ supervisorKinds: [], supervisedCount: 0, projectCount: 0, openForms: 0 });
  } catch (err) {
    return handle(res, err, "Could not load your project details");
  }
});

/* ============================================================
 * Student: project forms
 * ============================================================ */

/** GET /api/projects/student/forms — the open forms for MY department and batch, with what I already sent. */
router.get("/student/forms", requireAuth, requireRole("student"), async (req, res) => {
  try {
    const forms = await pool.query(
      `SELECT f.id, f.kind, f.title, f.instructions, to_char(f.deadline, 'YYYY-MM-DD') AS deadline,
              EXISTS (SELECT 1 FROM project_members m WHERE m.student_user_id = u.id AND m.kind = f.kind) AS placed
       FROM project_forms f JOIN users u ON u.id = $1
       WHERE f.department = u.department AND f.session = u.session AND f.is_open
         AND (f.deadline IS NULL OR f.deadline >= CURRENT_DATE)
       ORDER BY f.created_at DESC`,
      [req.user.id]
    );
    const ids = forms.rows.map((f) => f.id);
    const domains = await pool.query(`SELECT id, form_id, name FROM project_form_domains WHERE form_id = ANY($1::int[]) ORDER BY name`, [ids]);
    const mine = await pool.query(
      `SELECT s.id, s.form_id, s.title, s.key_points, s.partner_roll,
              COALESCE((SELECT array_agg(x.domain_id) FROM project_submission_domains x WHERE x.submission_id = s.id), '{}') AS domain_ids
       FROM project_submissions s WHERE s.student_user_id = $1 AND s.form_id = ANY($2::int[])`,
      [req.user.id, ids]
    );
    return res.json(
      forms.rows.map((f) => {
        const sub = mine.rows.find((s) => s.form_id === f.id);
        return {
          id: f.id, kind: f.kind, kindLabel: KIND_LABELS[f.kind], title: f.title, instructions: f.instructions, deadline: f.deadline,
          locked: f.placed, // already placed under a supervisor: the answer is final
          domains: domains.rows.filter((d) => d.form_id === f.id).map((d) => ({ id: d.id, name: d.name })),
          submission: sub ? { title: sub.title, keyPoints: sub.key_points, partnerRoll: sub.partner_roll, domainIds: sub.domain_ids } : null,
        };
      })
    );
  } catch (err) {
    return handle(res, err, "Could not load the forms");
  }
});

/**
 * PUT /api/projects/student/forms/:id/submission
 * body: { title, keyPoints, domainIds: [...], partnerRoll? }   (submitting again replaces the earlier answer)
 */
router.put("/student/forms/:id/submission", requireAuth, requireRole("student"), async (req, res) => {
  const client = await pool.connect();
  try {
    const title = text(req.body.title, 200, "The title");
    const keyPoints = text(req.body.keyPoints, 3000, "The key points");
    if (!title || !keyPoints) throw new HttpError(400, "A title and the key points of your project are required");
    const domainIds = [...new Set((Array.isArray(req.body.domainIds) ? req.body.domainIds : []).map(Number).filter(Number.isInteger))];
    if (domainIds.length === 0) throw new HttpError(400, "Choose at least one domain");
    const partnerRoll = text(req.body.partnerRoll, 30, "The partner roll");

    await client.query("BEGIN");
    const found = await client.query(
      `SELECT f.id, f.kind, f.is_open, f.deadline, f.department, f.session, u.id AS me, u.roll AS my_roll, u.department AS my_dept, u.session AS my_session,
              (f.deadline IS NULL OR f.deadline >= CURRENT_DATE) AS in_time,
              EXISTS (SELECT 1 FROM project_members m WHERE m.student_user_id = u.id AND m.kind = f.kind) AS placed
       FROM project_forms f JOIN users u ON u.id = $2 WHERE f.id = $1`,
      [req.params.id, req.user.id]
    );
    const form = found.rows[0];
    if (!form || form.department !== form.my_dept || form.session !== form.my_session) throw new HttpError(404, "This form is not for you");
    if (!form.is_open || !form.in_time) throw new HttpError(409, "This form is closed");
    if (form.placed) throw new HttpError(409, "You are already placed under a supervisor, so this answer is final");

    const okDomains = await client.query(`SELECT id FROM project_form_domains WHERE form_id = $1 AND id = ANY($2::int[])`, [form.id, domainIds]);
    if (okDomains.rowCount !== domainIds.length) throw new HttpError(400, "One of the chosen domains is not on this form");

    if (partnerRoll) {
      if (form.kind !== "sdp") throw new HttpError(400, "A thesis has no partner");
      if (partnerRoll === form.my_roll) throw new HttpError(400, "Your partner can't be you");
      const partner = await client.query(
        `SELECT 1 FROM users WHERE role = 'student' AND roll = $1 AND department = $2 AND session = $3`,
        [partnerRoll, form.department, form.session]
      );
      if (!partner.rows[0]) throw new HttpError(400, "No student of your department and batch has the partner roll you gave");
    }

    const sub = await client.query(
      `INSERT INTO project_submissions (form_id, student_user_id, title, key_points, partner_roll)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (form_id, student_user_id) DO UPDATE
         SET title = EXCLUDED.title, key_points = EXCLUDED.key_points, partner_roll = EXCLUDED.partner_roll, updated_at = now()
       RETURNING id`,
      [form.id, req.user.id, title, keyPoints, partnerRoll]
    );
    await client.query(`DELETE FROM project_submission_domains WHERE submission_id = $1`, [sub.rows[0].id]);
    await client.query(`INSERT INTO project_submission_domains (submission_id, domain_id) SELECT $1, unnest($2::int[])`, [sub.rows[0].id, domainIds]);
    await client.query("COMMIT");
    return res.json({ message: "Your answer was submitted. The department admin will place you under a supervisor." });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    return handle(res, err, "Could not submit the form");
  } finally {
    client.release();
  }
});

/* ============================================================
 * My projects (student) and supervised projects (teacher)
 * ============================================================ */

/** GET /api/projects/student/projects */
router.get("/student/projects", requireAuth, requireRole("student"), async (req, res) => {
  try {
    const ids = await pool.query(`SELECT project_id FROM project_members WHERE student_user_id = $1`, [req.user.id]);
    const cards = [];
    for (const { project_id } of ids.rows) {
      const loaded = await loadProjectFor(project_id, req.user.id);
      if (!loaded) continue;
      cards.push(await projectCard(loaded.project, loaded.members, await getProjectTerms(loaded.project.department)));
    }
    return res.json(cards);
  } catch (err) {
    return handle(res, err, "Could not load your projects");
  }
});

/** GET /api/projects/supervisor/projects — every group I supervise, with how many reports wait for my review. */
router.get("/supervisor/projects", requireAuth, requireRole("faculty"), async (req, res) => {
  try {
    const rows = await pool.query(
      `SELECT p.id,
              (SELECT count(*) FROM weekly_records w WHERE w.project_id = p.id AND w.part = p.part)::int AS week_count,
              (SELECT count(*) FROM weekly_records w WHERE w.project_id = p.id AND w.submitted_at IS NOT NULL AND w.reviewed_at IS NULL)::int AS waiting
       FROM projects p WHERE p.supervisor_id = $1 ORDER BY p.kind, p.session, p.id`,
      [req.user.id]
    );
    const cards = [];
    for (const r of rows.rows) {
      const loaded = await loadProjectFor(r.id, req.user.id);
      const card = await projectCard(loaded.project, loaded.members, await getProjectTerms(loaded.project.department));
      cards.push({ ...card, weekCount: r.week_count, waitingForReview: r.waiting });
    }
    return res.json(cards);
  } catch (err) {
    return handle(res, err, "Could not load your projects");
  }
});

/* ============================================================
 * One project: the weekly sheet
 * ============================================================ */

async function weekOfProject(projectId, weekId, db = pool) {
  const found = await db.query(`SELECT * FROM weekly_records WHERE id = $1 AND project_id = $2`, [weekId, projectId]);
  if (!found.rows[0]) throw new HttpError(404, "Week not found");
  return found.rows[0];
}

/** GET /api/projects/:id — the project and every week of it (older thesis parts included). */
router.get("/:id", requireAuth, async (req, res) => {
  try {
    const loaded = await loadProjectFor(Number(req.params.id), req.user.id);
    if (!loaded) throw new HttpError(404, "Project not found");
    const weeks = await pool.query(
      `SELECT w.*, to_char(w.meeting_date, 'YYYY-MM-DD') AS meeting_date_text, sb.full_name AS submitted_by_name FROM weekly_records w
       LEFT JOIN users sb ON sb.id = w.submitted_by
       WHERE w.project_id = $1 ORDER BY w.part, w.week_no`,
      [loaded.project.id]
    );
    const terms = await getProjectTerms(loaded.project.department);
    return res.json({
      role: loaded.role,
      project: await projectCard(loaded.project, loaded.members, terms),
      partTerms: terms[loaded.project.kind],
      weeks: weeks.rows.map(weekShape),
    });
  } catch (err) {
    return handle(res, err, "Could not load the project");
  }
});

/** POST /api/projects/:id/weeks — "Add week": the next week number of the current part. Supervisor or a member. */
router.post("/:id/weeks", requireAuth, async (req, res) => {
  try {
    const loaded = await loadProjectFor(Number(req.params.id), req.user.id);
    if (!loaded) throw new HttpError(404, "Project not found");
    const { project } = loaded;
    const created = await pool.query(
      `INSERT INTO weekly_records (project_id, part, week_no, meeting_date, created_by)
       SELECT $1, $2, COALESCE(MAX(week_no), 0) + 1, CURRENT_DATE, $3 FROM weekly_records WHERE project_id = $1 AND part = $2
       RETURNING *, to_char(meeting_date, 'YYYY-MM-DD') AS meeting_date_text`,
      [project.id, project.part, req.user.id]
    );
    return res.status(201).json(weekShape(created.rows[0]));
  } catch (err) {
    // Two people pressing "Add week" at the same moment: the second one gets the next number on retry.
    if (err.code === "23505") return res.status(409).json({ error: "A week was just added by someone else. Please try again." });
    return handle(res, err, "Could not add a week");
  }
});

/**
 * PUT /api/projects/:id/weeks/:weekId/report — the students' weekly progress report.
 * body: { prevSummary, currentActivity, nextPlan: [..up to 3..] }
 * Locked once the supervisor has reviewed the week (the supervisor can reopen it).
 */
router.put("/:id/weeks/:weekId/report", requireAuth, async (req, res) => {
  try {
    const loaded = await loadProjectFor(Number(req.params.id), req.user.id);
    if (!loaded) throw new HttpError(404, "Project not found");
    if (loaded.role !== "member") throw new HttpError(403, "Only the students of this project write the report");
    const week = await weekOfProject(loaded.project.id, req.params.weekId);
    if (week.reviewed_at) throw new HttpError(409, "The supervisor has already reviewed this week. Ask them to reopen it to make changes.");

    const prevSummary = text(req.body.prevSummary, 4000, "Summary of the previous week");
    const currentActivity = text(req.body.currentActivity, 4000, "Current week's activity");
    const nextPlan = (Array.isArray(req.body.nextPlan) ? req.body.nextPlan : []).map((p) => String(p || "").trim()).filter(Boolean);
    if (nextPlan.length > 3 || nextPlan.some((p) => p.length > 1000)) throw new HttpError(400, "Give up to 3 planned works, each under 1000 characters");
    if (!currentActivity) throw new HttpError(400, "Describe what you did this week");

    const updated = await pool.query(
      `UPDATE weekly_records SET prev_summary = $2, current_activity = $3, next_plan = $4, submitted_by = $5, submitted_at = now()
       WHERE id = $1 RETURNING *, to_char(meeting_date, 'YYYY-MM-DD') AS meeting_date_text`,
      [week.id, prevSummary, currentActivity, nextPlan, req.user.id]
    );
    if (!week.submitted_at) {
      await notifyUsers(pool, [loaded.project.supervisor_id], `Weekly report: ${loaded.project.title}`, `Week ${week.week_no}${week.part === 2 ? " (part 2)" : ""} report is ready for your review.`);
    }
    return res.json(weekShape(updated.rows[0]));
  } catch (err) {
    return handle(res, err, "Could not save the report");
  }
});

/**
 * PUT /api/projects/:id/weeks/:weekId/review — the supervisor's side of the sheet.
 * body: { visitStatus: 'pending'|'visited'|'not_visited', meetingDate?, performance?, comment? }
 *       or { reopen: true } to let the students edit the report again.
 */
router.put("/:id/weeks/:weekId/review", requireAuth, async (req, res) => {
  try {
    const loaded = await loadProjectFor(Number(req.params.id), req.user.id);
    if (!loaded) throw new HttpError(404, "Project not found");
    if (loaded.role !== "supervisor") throw new HttpError(403, "Only the supervisor can review");
    const week = await weekOfProject(loaded.project.id, req.params.weekId);
    const memberIds = loaded.members.map((m) => m.id);
    const label = `Week ${week.week_no}${week.part === 2 ? " (part 2)" : ""}`;

    if (req.body.reopen) {
      const reopened = await pool.query(`UPDATE weekly_records SET reviewed_at = NULL WHERE id = $1 RETURNING *, to_char(meeting_date, 'YYYY-MM-DD') AS meeting_date_text`, [week.id]);
      await notifyUsers(pool, memberIds, `${label} reopened`, `Your supervisor reopened ${label} of "${loaded.project.title}" so you can edit the report.`);
      return res.json(weekShape(reopened.rows[0]));
    }

    const visitStatus = req.body.visitStatus;
    if (!VISIT.includes(visitStatus)) throw new HttpError(400, "visitStatus must be pending, visited or not_visited");
    const performance = req.body.performance ? String(req.body.performance).toLowerCase() : null;
    if (performance && !PERFORMANCE.includes(performance)) throw new HttpError(400, "Performance must be poor, average, good or excellent");
    const comment = text(req.body.comment, 3000, "The comment");
    const meetingDate = req.body.meetingDate ? String(req.body.meetingDate).trim() : null;
    if (meetingDate && !/^\d{4}-\d{2}-\d{2}$/.test(meetingDate)) throw new HttpError(400, "Date must look like 2026-12-31");
    if (performance && visitStatus === "not_visited") throw new HttpError(400, "A group that did not visit can't be given a performance score");

    const reviewed = visitStatus !== "pending" || performance || comment;
    const updated = await pool.query(
      `UPDATE weekly_records
       SET visit_status = $2, performance = $3, supervisor_comment = $4, meeting_date = $5,
           reviewed_at = CASE WHEN $6::boolean THEN now() ELSE NULL END
       WHERE id = $1 RETURNING *, to_char(meeting_date, 'YYYY-MM-DD') AS meeting_date_text`,
      [week.id, visitStatus, performance, comment, meetingDate, Boolean(reviewed)]
    );
    if (reviewed) {
      const summary = visitStatus === "not_visited" ? "marked as not visited" : performance ? `rated ${performance}` : "reviewed";
      await notifyUsers(pool, memberIds, `${label} ${summary}`, comment ? `Supervisor's comment: ${comment.length > 300 ? `${comment.slice(0, 297)}...` : comment}` : `Open Projects to see your supervisor's review of "${loaded.project.title}".`);
    }
    return res.json(weekShape(updated.rows[0]));
  } catch (err) {
    return handle(res, err, "Could not save the review");
  }
});

/** DELETE /api/projects/:id/weeks/:weekId — the supervisor removes a week added by mistake (nothing written yet). */
router.delete("/:id/weeks/:weekId", requireAuth, async (req, res) => {
  try {
    const loaded = await loadProjectFor(Number(req.params.id), req.user.id);
    if (!loaded) throw new HttpError(404, "Project not found");
    if (loaded.role !== "supervisor") throw new HttpError(403, "Only the supervisor can remove a week");
    const week = await weekOfProject(loaded.project.id, req.params.weekId);
    if (week.submitted_at || week.reviewed_at) throw new HttpError(409, "This week already has a report or a review, so it can't be removed");
    await pool.query(`DELETE FROM weekly_records WHERE id = $1`, [week.id]);
    return res.json({ message: "Week removed" });
  } catch (err) {
    return handle(res, err, "Could not remove the week");
  }
});

module.exports = router;
