const express = require("express");
const multer = require("multer");
const path = require("path");
const pool = require("../config/db");
const { requireAuth, requireRole, requireAdminLevel } = require("../middleware/auth");
const { canActOnDepartment, denialMessage } = require("../services/adminScope");
const { extractText } = require("../utils/textExtractor");
const { ingestDocumentRecord, VALID_DOC_TYPES } = require("../services/documentIngestion");
const { findReviewer, resolveReviewer, REVIEWER_ROLES } = require("../services/documentRouter");
const {
  sha256Hex,
  computeSeal,
  sealsMatch,
  generateVerificationCode,
  normalizeCode,
} = require("../services/verificationSeal");

const router = express.Router();

/* ============================================================
 * Document verification — category-based routing.
 *
 * Flow:
 *   1. An administrator submits a document for a department (or for the
 *      whole university).                          POST /requests
 *   2. It is routed automatically to that DEPARTMENT'S HEAD (assigned under
 *      /department-heads). University-wide documents, and departments with
 *      no head yet, fall back to the category routing rules.
 *   3. The head opens it from their own Review Queue and clicks Verify
 *      (or rejects it with a reason).   POST /requests/:id/approve | reject
 *   4. Verifying seals the decision (HMAC), issues a public verification
 *      code, and PUBLISHES the document: the department's students are
 *      notified and can see it under Official Documents; other departments'
 *      students cannot.
 *   5. Anyone can check a code.                   GET  /verify/:code
 * ============================================================ */

const STAFF_ROLES = REVIEWER_ROLES; // admin, faculty, other — everyone who can act as a reviewer
const VALID_VISIBILITY = ["all", "student", "faculty", "admin"];
const VALID_SECTIONS = ["A", "B"];

// Allowed upload types. The MIME type is derived from the extension (never
// from the client-supplied header) and the file's leading bytes are checked,
// so a renamed executable can't be passed off as a PDF.
const FILE_TYPES = {
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".txt": "text/plain; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
};

function signatureMatches(ext, buf) {
  if (buf.length === 0) return false;
  switch (ext) {
    case ".pdf":
      return buf.subarray(0, 5).toString("latin1") === "%PDF-";
    case ".docx":
      return buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04; // "PK\x03\x04" (zip)
    case ".png":
      return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    case ".jpg":
    case ".jpeg":
      return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    case ".txt":
      return !buf.subarray(0, 8000).includes(0); // no NUL bytes => plausibly text
    default:
      return false;
  }
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }, // 15 MB
});

/** multer wrapper so size/format errors come back as clean JSON instead of a 500. */
function uploadSingleFile(req, res, next) {
  upload.single("file")(req, res, (err) => {
    if (!err) return next();
    if (err.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({ error: "File exceeds the 15 MB limit" });
    }
    return res.status(400).json({ error: err.message || "Upload failed" });
  });
}

/* ------------------------------ helpers ------------------------------ */

function parseId(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 && n < 2147483647 ? n : null;
}

function clean(value) {
  if (value === undefined || value === null) return null;
  const s = String(value).trim();
  return s === "" ? null : s;
}

async function recordEvent(db, verificationId, eventType, actorId, note) {
  await db.query(
    `INSERT INTO document_verification_events (verification_id, event_type, actor_id, note)
     VALUES ($1, $2, $3, $4)`,
    [verificationId, eventType, actorId || null, note || null]
  );
}

async function notifyUser(db, userId, title, body) {
  await db.query(
    `INSERT INTO notifications (user_id, title, body, kind) VALUES ($1, $2, $3, 'verification')`,
    [userId, title, body]
  );
}

/** Can this user see the request's details, timeline and original file? */
function canViewRequest(row, user, scope) {
  if (user.role === "admin") {
    if (!scope || scope.level !== "department") return true; // main + administrative: everything
    if (row.department === scope.department) return true;     // department admin: their own department
  }
  return (
    row.uploaded_by === user.id ||
    row.assigned_reviewer_id === user.id ||
    row.decided_by === user.id
  );
}

/** Same visibility rule the RAG query uses: 'all' or the viewer's own role (admins see everything). */
function visibleToRole(roleVisibility, role) {
  return role === "admin" || roleVisibility === "all" || roleVisibility === role;
}

/**
 * Students only see department documents of their OWN department. Their
 * department is read from the database (the JWT can be days old).
 * Staff (admin / faculty / other) are not department-restricted.
 */
async function getViewerScope(db, user) {
  if (user.role !== "student") return { isStudent: false, department: null };
  const r = await db.query(`SELECT department FROM users WHERE id = $1`, [user.id]);
  return { isStudent: true, department: r.rows[0]?.department || null };
}

function scopeLabel(row) {
  return row.department || row.category_name || "University-wide";
}

async function loadEligibleReviewer(db, userId) {
  const r = await db.query(
    `SELECT id, full_name, role, position, department
     FROM users WHERE id = $1 AND is_verified = TRUE AND role = ANY($2::text[])`,
    [userId, STAFF_ROLES]
  );
  return r.rows[0] || null;
}

async function departmentExists(db, name) {
  const r = await db.query(`SELECT 1 FROM departments WHERE name = $1`, [name]);
  return r.rows.length > 0;
}

/**
 * After a new routing rule or department head is added, documents waiting as
 * 'unrouted' may now have a reviewer. Route them automatically so the
 * administrator doesn't have to chase each one by hand.
 */
async function routeWaitingRequests(client, reason) {
  const waiting = await client.query(
    `SELECT id, category_id, department, section, uploaded_by, title
     FROM document_verifications
     WHERE status = 'unrouted'
     FOR UPDATE SKIP LOCKED`
  );
  let routed = 0;
  for (const row of waiting.rows) {
    const match = await resolveReviewer(client, {
      categoryId: row.category_id,
      department: row.department,
      section: row.section,
      excludeUserId: row.uploaded_by,
    });
    if (!match) continue;
    await client.query(
      `UPDATE document_verifications
       SET status = 'pending_review', assigned_reviewer_id = $1, matched_rule_id = $2, updated_at = now()
       WHERE id = $3`,
      [match.reviewerId, match.ruleId, row.id]
    );
    await recordEvent(client, row.id, "routed", null, `Automatically routed to ${match.reviewerName} (${reason})`);
    await notifyUser(
      client,
      match.reviewerId,
      "Document awaiting your verification",
      `"${row.title}" has been routed to you for verification.`
    );
    routed += 1;
  }
  return routed;
}

/* ============================================================
 * Categories
 * ============================================================ */

/** GET /api/verification/categories — staff only. */
router.get("/categories", requireAuth, requireRole(...STAFF_ROLES), async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, name, description FROM document_categories ORDER BY name`
    );
    return res.json(result.rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load categories" });
  }
});

/** POST /api/verification/categories — admin. body: { name, description? } */
router.post("/categories", requireAuth, requireAdminLevel("main", "administrative"), async (req, res) => {
  const name = clean(req.body.name);
  const description = clean(req.body.description);
  if (!name) return res.status(400).json({ error: "name is required" });
  if (name.length > 100) return res.status(400).json({ error: "name must be 100 characters or fewer" });

  try {
    const result = await pool.query(
      `INSERT INTO document_categories (name, description) VALUES ($1, $2) RETURNING id, name, description`,
      [name, description]
    );
    return res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: "A category with that name already exists" });
    console.error(err);
    return res.status(500).json({ error: "Could not create category" });
  }
});

/** DELETE /api/verification/categories/:id — admin. Blocked while rules or documents use it. */
router.delete("/categories/:id", requireAuth, requireAdminLevel("main", "administrative"), async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: "Invalid category id" });

  try {
    const result = await pool.query(`DELETE FROM document_categories WHERE id = $1 RETURNING id`, [id]);
    if (result.rows.length === 0) return res.status(404).json({ error: "Category not found" });
    return res.json({ message: "Category deleted" });
  } catch (err) {
    if (err.code === "23503") {
      return res.status(409).json({
        error: "This category is still used by routing rules or submitted documents, so it can't be deleted",
      });
    }
    console.error(err);
    return res.status(500).json({ error: "Could not delete category" });
  }
});

/* ============================================================
 * Department heads (admin) — who verifies each department's documents
 * ============================================================ */

/** GET /api/verification/department-heads — every department with its head (or none). */
router.get("/department-heads", requireAuth, requireAdminLevel("main", "department", "administrative"), async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT d.name AS department, d.kind, f.name AS faculty,
              h.user_id, u.full_name AS head_name, u.position AS head_position
       FROM departments d
       LEFT JOIN faculties f ON f.id = d.faculty_id
       LEFT JOIN department_heads h ON h.department = d.name
       LEFT JOIN users u ON u.id = h.user_id
       ORDER BY f.name NULLS LAST, d.name`
    );
    const rows =
      req.adminScope.level === "department"
        ? result.rows.filter((r) => r.department === req.adminScope.department)
        : result.rows;
    return res.json(rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load department heads" });
  }
});

/**
 * PUT /api/verification/department-heads — admin. body: { department, userId }
 * Assigns (or replaces) a department's head. Documents still waiting with the
 * previous head move to the new one; documents with no reviewer get routed.
 */
router.put("/department-heads", requireAuth, requireAdminLevel("main", "administrative"), async (req, res) => {
  const department = clean(req.body.department);
  const userId = parseId(req.body.userId);
  if (!department || !userId) return res.status(400).json({ error: "department and userId are required" });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    if (!(await departmentExists(client, department))) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: `"${department}" is not a recognised department name` });
    }
    const head = await loadEligibleReviewer(client, userId);
    if (!head) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "The head must be a verified administrator, faculty, or staff account" });
    }

    const previous = await client.query(`SELECT user_id FROM department_heads WHERE department = $1 FOR UPDATE`, [department]);
    const previousHeadId = previous.rows[0]?.user_id || null;

    await client.query(
      `INSERT INTO department_heads (department, user_id, assigned_by)
       VALUES ($1, $2, $3)
       ON CONFLICT (department) DO UPDATE SET user_id = EXCLUDED.user_id, assigned_by = EXCLUDED.assigned_by, created_at = now()`,
      [department, userId, req.user.id]
    );

    // Documents still waiting on the OLD head now go to the new one.
    let moved = 0;
    if (previousHeadId && previousHeadId !== userId) {
      const pending = await client.query(
        `SELECT id, title FROM document_verifications
         WHERE status = 'pending_review' AND department = $1 AND assigned_reviewer_id = $2 AND uploaded_by <> $3
         FOR UPDATE`,
        [department, previousHeadId, userId]
      );
      for (const row of pending.rows) {
        await client.query(
          `UPDATE document_verifications SET assigned_reviewer_id = $1, matched_rule_id = NULL, updated_at = now() WHERE id = $2`,
          [userId, row.id]
        );
        await recordEvent(client, row.id, "reassigned", req.user.id, `Head of ${department} changed — now with ${head.full_name}`);
        await notifyUser(client, userId, "Document awaiting your verification", `"${row.title}" has been routed to you for verification.`);
        moved += 1;
      }
    }

    const routed = await routeWaitingRequests(client, `${head.full_name} was made head of ${department}`);
    await client.query("COMMIT");
    return res.json({ department, head: { id: head.id, name: head.full_name }, movedPendingDocuments: moved, routedWaitingDocuments: routed });
  } catch (err) {
    await client.query("ROLLBACK");
    if (err.code === "23505") {
      return res.status(409).json({ error: "That person is already head of another department. Remove them from it first." });
    }
    console.error(err);
    return res.status(500).json({ error: "Could not assign department head" });
  } finally {
    client.release();
  }
});

/** DELETE /api/verification/department-heads?department= — admin. Documents already routed keep their reviewer. */
router.delete("/department-heads", requireAuth, requireAdminLevel("main", "administrative"), async (req, res) => {
  const department = clean(req.query.department);
  if (!department) return res.status(400).json({ error: "department is required" });
  try {
    const result = await pool.query(`DELETE FROM department_heads WHERE department = $1 RETURNING department`, [department]);
    if (result.rows.length === 0) return res.status(404).json({ error: "That department has no head assigned" });
    return res.json({ message: "Department head removed" });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not remove department head" });
  }
});

/* ============================================================
 * Reviewers + routing rules (admin)
 * ============================================================ */

/** GET /api/verification/reviewers — admin. Everyone who may be assigned as a reviewer. */
router.get("/reviewers", requireAuth, requireAdminLevel("main", "administrative"), async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, full_name, role, position, department
       FROM users WHERE is_verified = TRUE AND role = ANY($1::text[])
       ORDER BY full_name`,
      [STAFF_ROLES]
    );
    return res.json(result.rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load reviewers" });
  }
});

/** GET /api/verification/rules — admin. */
router.get("/rules", requireAuth, requireAdminLevel("main", "administrative"), async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT r.id, r.category_id, c.name AS category_name, r.department, r.section,
              r.reviewer_user_id, u.full_name AS reviewer_name, u.position AS reviewer_position,
              r.created_at
       FROM document_routing_rules r
       JOIN document_categories c ON c.id = r.category_id
       JOIN users u ON u.id = r.reviewer_user_id
       ORDER BY c.name, r.department NULLS FIRST, r.section NULLS FIRST`
    );
    return res.json(result.rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load routing rules" });
  }
});

/**
 * POST /api/verification/rules — admin.
 * body: { categoryId, department?, section?, reviewerUserId }
 * Leave department/section blank for "any".
 */
router.post("/rules", requireAuth, requireAdminLevel("main", "administrative"), async (req, res) => {
  const categoryId = parseId(req.body.categoryId);
  const reviewerUserId = parseId(req.body.reviewerUserId);
  const department = clean(req.body.department);
  const section = clean(req.body.section);

  if (!categoryId || !reviewerUserId) {
    return res.status(400).json({ error: "categoryId and reviewerUserId are required" });
  }
  if (section && !VALID_SECTIONS.includes(section)) {
    return res.status(400).json({ error: "section must be A, B, or blank" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const category = await client.query(`SELECT 1 FROM document_categories WHERE id = $1`, [categoryId]);
    if (category.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "Unknown category" });
    }
    if (department && !(await departmentExists(client, department))) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: `"${department}" is not a recognised department name` });
    }
    const reviewer = await loadEligibleReviewer(client, reviewerUserId);
    if (!reviewer) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "Reviewer must be a verified administrator, faculty, or staff account" });
    }

    const inserted = await client.query(
      `INSERT INTO document_routing_rules (category_id, department, section, reviewer_user_id, created_by)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [categoryId, department, section, reviewerUserId, req.user.id]
    );
    const ruleId = inserted.rows[0].id;

    const routedCount = await routeWaitingRequests(client, `routing rule #${ruleId} was added`);
    await client.query("COMMIT");
    return res.status(201).json({ id: ruleId, routedWaitingDocuments: routedCount });
  } catch (err) {
    await client.query("ROLLBACK");
    if (err.code === "23505") {
      return res.status(409).json({
        error: "A rule for exactly this category / department / section already exists. Delete it first to change its reviewer.",
      });
    }
    console.error(err);
    return res.status(500).json({ error: "Could not create routing rule" });
  } finally {
    client.release();
  }
});

/** DELETE /api/verification/rules/:id — admin. Documents already routed keep their reviewer. */
router.delete("/rules/:id", requireAuth, requireAdminLevel("main", "administrative"), async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: "Invalid rule id" });

  try {
    const result = await pool.query(`DELETE FROM document_routing_rules WHERE id = $1 RETURNING id`, [id]);
    if (result.rows.length === 0) return res.status(404).json({ error: "Rule not found" });
    return res.json({ message: "Rule deleted" });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not delete rule" });
  }
});

/* ============================================================
 * Submitting + listing requests
 * ============================================================ */

/**
 * POST /api/verification/requests — admin. multipart/form-data:
 *   file, title, docType, categoryId, department?, section?,
 *   session?, yearSemester?, roleVisibility?, addToKnowledgeBase?
 */
router.post("/requests", requireAuth, requireAdminLevel("main", "department", "administrative"), uploadSingleFile, async (req, res) => {
  const title = clean(req.body.title);
  const docType = clean(req.body.docType);
  const categoryId = parseId(req.body.categoryId); // optional — only used by the fallback rules
  const department = clean(req.body.department);   // blank = university-wide
  const section = clean(req.body.section);
  const session = clean(req.body.session);
  const yearSemester = clean(req.body.yearSemester);
  const roleVisibility = clean(req.body.roleVisibility) || "all";
  const addToKnowledgeBase = String(req.body.addToKnowledgeBase ?? "true") !== "false";

  if (!req.file) return res.status(400).json({ error: "A file is required (field name: file)" });
  if (!canActOnDepartment(req.adminScope, department)) {
    return res.status(403).json({
      error:
        req.adminScope.level === "administrative"
          ? "Administrative admins submit whole-university notices (leave the department blank). A department's own notices are submitted by that department's admin."
          : denialMessage(req.adminScope),
    });
  }
  if (!title || !docType) {
    return res.status(400).json({ error: "title and docType are required" });
  }
  if (req.body.categoryId && !categoryId) {
    return res.status(400).json({ error: "Invalid category" });
  }
  if (title.length > 200) return res.status(400).json({ error: "title must be 200 characters or fewer" });
  if (!VALID_DOC_TYPES.includes(docType)) {
    return res.status(400).json({ error: `docType must be one of: ${VALID_DOC_TYPES.join(", ")}` });
  }
  if (!VALID_VISIBILITY.includes(roleVisibility)) {
    return res.status(400).json({ error: `roleVisibility must be one of: ${VALID_VISIBILITY.join(", ")}` });
  }
  if (section && !VALID_SECTIONS.includes(section)) {
    return res.status(400).json({ error: "section must be A, B, or blank" });
  }

  const ext = path.extname(req.file.originalname || "").toLowerCase();
  if (!FILE_TYPES[ext]) {
    return res.status(400).json({ error: "Unsupported file type. Allowed: PDF, DOCX, TXT, PNG, JPG" });
  }
  if (!signatureMatches(ext, req.file.buffer)) {
    return res.status(400).json({ error: `The file's contents don't look like a valid ${ext.slice(1).toUpperCase()} file` });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    let categoryName = null;
    if (categoryId) {
      const category = await client.query(`SELECT name FROM document_categories WHERE id = $1`, [categoryId]);
      if (category.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Unknown category" });
      }
      categoryName = category.rows[0].name;
    }
    if (department && !(await departmentExists(client, department))) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: `"${department}" is not a recognised department name` });
    }

    // Route first, then insert once with the final status.
    // Department head first; category rules only as a fallback.
    const match = await resolveReviewer(client, {
      categoryId,
      department,
      section,
      excludeUserId: req.user.id,
    });

    const fileSha256 = sha256Hex(req.file.buffer);
    const inserted = await client.query(
      `INSERT INTO document_verifications
        (title, doc_type, category_id, department, section, session, year_semester,
         role_visibility, add_to_knowledge_base,
         original_filename, mime_type, file_size, file_sha256,
         uploaded_by, assigned_reviewer_id, matched_rule_id, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
       RETURNING id`,
      [
        title,
        docType,
        categoryId,
        department,
        section,
        session,
        yearSemester,
        roleVisibility,
        addToKnowledgeBase,
        req.file.originalname,
        FILE_TYPES[ext],
        req.file.size,
        fileSha256,
        req.user.id,
        match ? match.reviewerId : null,
        match ? match.ruleId : null,
        match ? "pending_review" : "unrouted",
      ]
    );
    const requestId = inserted.rows[0].id;

    await client.query(
      `INSERT INTO document_verification_files (verification_id, content) VALUES ($1, $2)`,
      [requestId, req.file.buffer]
    );

    const scope = department || categoryName || "University-wide";
    await recordEvent(client, requestId, "submitted", req.user.id, `Submitted "${title}" (${scope})`);

    if (match) {
      const selfNote = match.skippedSelf
        ? " (the uploader can't verify their own document, so their own assignment was skipped)"
        : "";
      const how =
        match.via === "department_head"
          ? `Routed to ${match.reviewerName}, head of ${department}`
          : `Routed to ${match.reviewerName} by routing rule #${match.ruleId}`;
      await recordEvent(client, requestId, "routed", null, `${how}${selfNote}`);
      await notifyUser(
        client,
        match.reviewerId,
        "Document awaiting your verification",
        `"${title}" (${scope}) has been routed to you for verification.`
      );
    } else {
      await recordEvent(
        client,
        requestId,
        "unrouted",
        null,
        department
          ? `${department} has no department head assigned (and no routing rule applies). Assign a head or a reviewer.`
          : "No routing rule matches this university-wide document. Add a routing rule or assign a reviewer."
      );
    }

    await client.query("COMMIT");
    return res.status(201).json({
      id: requestId,
      status: match ? "pending_review" : "unrouted",
      assignedReviewer: match ? { id: match.reviewerId, name: match.reviewerName } : null,
    });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    return res.status(500).json({ error: "Could not submit document for verification" });
  } finally {
    client.release();
  }
});

const LIST_COLUMNS = `
  v.id, v.title, v.doc_type, v.department, v.section, v.status, v.created_at, v.decided_at,
  v.original_filename, v.file_size, v.verification_code, v.published_document_id,
  v.add_to_knowledge_base, v.uploaded_by,
  c.name AS category_name,
  up.full_name AS uploader_name,
  rv.full_name AS reviewer_name, rv.position AS reviewer_position`;

const LIST_JOINS = `
  FROM document_verifications v
  LEFT JOIN document_categories c ON c.id = v.category_id
  JOIN users up ON up.id = v.uploaded_by
  LEFT JOIN users rv ON rv.id = v.assigned_reviewer_id`;

/** GET /api/verification/requests?status= — admin. Every request, for monitoring. */
router.get("/requests", requireAuth, requireAdminLevel("main", "department", "administrative"), async (req, res) => {
  const status = clean(req.query.status);
  if (status && !["pending_review", "unrouted", "approved", "rejected"].includes(status)) {
    return res.status(400).json({ error: "Invalid status filter" });
  }
  try {
    const result = await pool.query(
      `SELECT ${LIST_COLUMNS} ${LIST_JOINS}
       WHERE ($1::text IS NULL OR v.status = $1)
         AND ($2::text IS NULL OR v.department = $2)
       ORDER BY v.created_at DESC LIMIT 200`,
      // a department admin only sees their own department's requests
      [status || null, req.adminScope.level === "department" ? req.adminScope.department : null]
    );
    return res.json(result.rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not list requests" });
  }
});

/** GET /api/verification/inbox — the reviewer's own queue (pending first, then history). */
router.get("/inbox", requireAuth, requireRole(...STAFF_ROLES), async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT ${LIST_COLUMNS} ${LIST_JOINS}
       WHERE v.assigned_reviewer_id = $1
       ORDER BY (v.status = 'pending_review') DESC, v.created_at DESC
       LIMIT 200`,
      [req.user.id]
    );
    return res.json(result.rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load your review queue" });
  }
});

/** GET /api/verification/mine — documents the current user submitted, with their status. */
router.get("/mine", requireAuth, requireAdminLevel("main", "department", "administrative"), async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT ${LIST_COLUMNS} ${LIST_JOINS}
       WHERE v.uploaded_by = $1
       ORDER BY v.created_at DESC LIMIT 200`,
      [req.user.id]
    );
    return res.json(result.rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load your submissions" });
  }
});

/** GET /api/verification/requests/:id — details + timeline (uploader, reviewer, admins). */
router.get("/requests/:id", requireAuth, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: "Invalid request id" });

  try {
    const result = await pool.query(
      `SELECT v.*, c.name AS category_name,
              up.full_name AS uploader_name,
              rv.full_name AS reviewer_name, rv.position AS reviewer_position,
              dc.full_name AS decider_name, dc.position AS decider_position
       FROM document_verifications v
       LEFT JOIN document_categories c ON c.id = v.category_id
       JOIN users up ON up.id = v.uploaded_by
       LEFT JOIN users rv ON rv.id = v.assigned_reviewer_id
       LEFT JOIN users dc ON dc.id = v.decided_by
       WHERE v.id = $1`,
      [id]
    );
    const row = result.rows[0];
    // 404 (not 403) for strangers, so request ids can't be probed for existence.
    if (!row || !canViewRequest(row, req.user, req.adminScope)) {
      return res.status(404).json({ error: "Request not found" });
    }

    const events = await pool.query(
      `SELECT e.id, e.event_type, e.note, e.created_at, u.full_name AS actor_name
       FROM document_verification_events e
       LEFT JOIN users u ON u.id = e.actor_id
       WHERE e.verification_id = $1
       ORDER BY e.created_at, e.id`,
      [id]
    );

    const { seal, ...safeRow } = row; // the seal is an internal integrity value; never sent to clients
    return res.json({
      ...safeRow,
      canDecide:
        row.status === "pending_review" &&
        row.assigned_reviewer_id === req.user.id &&
        row.uploaded_by !== req.user.id,
      canManage: req.user.role === "admin" && req.adminScope.level !== "department",
      events: events.rows,
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load request" });
  }
});

/** GET /api/verification/requests/:id/file — the original file. */
router.get("/requests/:id/file", requireAuth, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: "Invalid request id" });

  try {
    const result = await pool.query(
      `SELECT v.uploaded_by, v.assigned_reviewer_id, v.decided_by, v.status, v.role_visibility, v.department,
              v.original_filename, v.mime_type, f.content
       FROM document_verifications v
       JOIN document_verification_files f ON f.verification_id = v.id
       WHERE v.id = $1`,
      [id]
    );
    const row = result.rows[0];
    const scope = await getViewerScope(pool, req.user);
    const inScope = !scope.isStudent || row?.department == null || row?.department === scope.department;
    const allowed =
      row &&
      (canViewRequest(row, req.user, req.adminScope) ||
        (row.status === "approved" && visibleToRole(row.role_visibility, req.user.role) && inScope));
    if (!allowed) return res.status(404).json({ error: "File not found" });

    const asciiName = row.original_filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
    res.set({
      "Content-Type": row.mime_type,
      "Content-Length": row.content.length,
      "Content-Disposition": `inline; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(row.original_filename)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    });
    return res.send(row.content);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load file" });
  }
});

/* ============================================================
 * Review decisions
 * ============================================================ */

/**
 * Loads + locks a request for a decision and checks every precondition.
 * Returns { row, reviewer } or sends an error response and returns null.
 */
async function lockRequestForDecision(client, req, res) {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: "Invalid request id" });
    return null;
  }

  const result = await client.query(`SELECT * FROM document_verifications WHERE id = $1 FOR UPDATE`, [id]);
  const row = result.rows[0];

  // Same 404 for "doesn't exist" and "not yours", so ids can't be probed.
  if (!row || row.assigned_reviewer_id !== req.user.id) {
    res.status(404).json({ error: "Request not found" });
    return null;
  }
  if (row.status !== "pending_review") {
    res.status(409).json({ error: `This document has already been ${row.status}` });
    return null;
  }
  if (row.uploaded_by === req.user.id) {
    res.status(403).json({ error: "You can't review a document you uploaded yourself" });
    return null;
  }
  // Re-check against the database — a JWT can outlive a role change by up to 7 days.
  const reviewer = await loadEligibleReviewer(client, req.user.id);
  if (!reviewer) {
    res.status(403).json({ error: "Your account is no longer eligible to review documents" });
    return null;
  }
  return { row, reviewer };
}

/** POST /api/verification/requests/:id/approve — assigned reviewer only. body: { note? } */
router.post("/requests/:id/approve", requireAuth, requireRole(...STAFF_ROLES), async (req, res) => {
  const note = clean(req.body.note);
  if (note && note.length > 2000) return res.status(400).json({ error: "note must be 2000 characters or fewer" });

  const client = await pool.connect();
  let approvedId = null;
  let code = null;
  let studentsNotified = 0;
  try {
    await client.query("BEGIN");
    const locked = await lockRequestForDecision(client, req, res);
    if (!locked) {
      await client.query("ROLLBACK");
      return;
    }
    const { row, reviewer } = locked;

    const decidedAt = new Date();
    code = generateVerificationCode();
    const seal = computeSeal({
      requestId: row.id,
      fileSha256: row.file_sha256,
      reviewerId: reviewer.id,
      decision: "approved",
      decidedAt,
      title: row.title,
    });

    await client.query(
      `UPDATE document_verifications
       SET status = 'approved', decided_by = $1, decided_at = $2, decision_note = $3,
           verification_code = $4, seal = $5, updated_at = now()
       WHERE id = $6`,
      [reviewer.id, decidedAt, note, code, seal, row.id]
    );
    await recordEvent(client, row.id, "approved", reviewer.id, note || "Verified");
    await notifyUser(
      client,
      row.uploaded_by,
      "Document verified",
      `"${row.title}" was verified by ${reviewer.full_name}. Verification code: ${code}`
    );

    // PUBLISH: tell the audience in the same transaction as the decision, so
    // students are notified even if the AI knowledge-base step later fails.
    // Blank department = whole university; session / term narrow it further.
    const audience = await client.query(
      `INSERT INTO notifications (user_id, title, body, kind)
       SELECT id, $1, $2, 'notice' FROM users
       WHERE role = 'student'
         AND ($3::text IS NULL OR department = $3)
         AND ($4::text IS NULL OR session = $4)
         AND ($5::text IS NULL OR year_semester = $5)`,
      [
        row.title,
        `A verified notice${row.department ? ` for ${row.department}` : ""} has been published: ${row.title}`,
        row.department,
        row.session,
        row.year_semester,
      ]
    );
    studentsNotified = audience.rowCount;

    await client.query("COMMIT");
    approvedId = row.id;
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    if (!res.headersSent) res.status(500).json({ error: "Could not approve document" });
    return;
  } finally {
    client.release();
  }

  // The approval is already durable. Publishing to the knowledge base is a
  // best-effort follow-up: if the embedding service is down, the document is
  // still officially approved and an admin can retry the publish later.
  const knowledgeBase = await publishToKnowledgeBase(approvedId, null, { onlyIfRequested: true });
  return res.json({ status: "approved", verificationCode: code, studentsNotified, knowledgeBase });
});

/** POST /api/verification/requests/:id/reject — assigned reviewer only. body: { note } (required) */
router.post("/requests/:id/reject", requireAuth, requireRole(...STAFF_ROLES), async (req, res) => {
  const note = clean(req.body.note);
  if (!note) return res.status(400).json({ error: "Please give a reason for rejecting the document" });
  if (note.length > 2000) return res.status(400).json({ error: "note must be 2000 characters or fewer" });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const locked = await lockRequestForDecision(client, req, res);
    if (!locked) {
      await client.query("ROLLBACK");
      return;
    }
    const { row, reviewer } = locked;

    await client.query(
      `UPDATE document_verifications
       SET status = 'rejected', decided_by = $1, decided_at = now(), decision_note = $2, updated_at = now()
       WHERE id = $3`,
      [reviewer.id, note, row.id]
    );
    await recordEvent(client, row.id, "rejected", reviewer.id, note);
    await notifyUser(
      client,
      row.uploaded_by,
      "Document rejected",
      `"${row.title}" was rejected by ${reviewer.full_name}. Reason: ${note}`
    );

    await client.query("COMMIT");
    return res.json({ status: "rejected" });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    if (!res.headersSent) res.status(500).json({ error: "Could not reject document" });
  } finally {
    client.release();
  }
});

/**
 * POST /api/verification/requests/:id/reassign — admin.
 * body: { reviewerUserId, note? }
 * For documents that are unrouted (no rule matched) or need a different
 * reviewer (e.g. the assigned reviewer is on leave).
 */
router.post("/requests/:id/reassign", requireAuth, requireAdminLevel("main", "administrative"), async (req, res) => {
  const id = parseId(req.params.id);
  const reviewerUserId = parseId(req.body.reviewerUserId);
  const note = clean(req.body.note);
  if (!id || !reviewerUserId) return res.status(400).json({ error: "A valid request id and reviewerUserId are required" });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const result = await client.query(`SELECT * FROM document_verifications WHERE id = $1 FOR UPDATE`, [id]);
    const row = result.rows[0];
    if (!row) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Request not found" });
    }
    if (!["pending_review", "unrouted"].includes(row.status)) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: `A ${row.status} document can't be reassigned` });
    }
    if (reviewerUserId === row.uploaded_by) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "The uploader can't be the reviewer of their own document" });
    }
    const reviewer = await loadEligibleReviewer(client, reviewerUserId);
    if (!reviewer) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "Reviewer must be a verified administrator, faculty, or staff account" });
    }

    await client.query(
      `UPDATE document_verifications
       SET assigned_reviewer_id = $1, matched_rule_id = NULL, status = 'pending_review', updated_at = now()
       WHERE id = $2`,
      [reviewer.id, id]
    );
    await recordEvent(
      client,
      id,
      "reassigned",
      req.user.id,
      `Assigned to ${reviewer.full_name}${note ? ` — ${note}` : ""}`
    );
    await notifyUser(
      client,
      reviewer.id,
      "Document awaiting your verification",
      `"${row.title}" has been assigned to you for verification.`
    );

    await client.query("COMMIT");
    return res.json({ status: "pending_review", assignedReviewer: { id: reviewer.id, name: reviewer.full_name } });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    return res.status(500).json({ error: "Could not reassign document" });
  } finally {
    client.release();
  }
});

/* ============================================================
 * Publishing approved documents to the RAG knowledge base
 * ============================================================ */

/**
 * Ingests an APPROVED document into the knowledge base (chunk -> embed ->
 * store -> notify) through the same pipeline as every other document.
 * Safe to call repeatedly: a row lock plus the published_document_id check
 * guarantee a document is never ingested twice.
 *
 * @returns {Promise<{published:boolean, documentId?:number, reason?:string}>}
 */
async function publishToKnowledgeBase(requestId, actorId, { onlyIfRequested = false } = {}) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const result = await client.query(
      `SELECT v.*, f.content
       FROM document_verifications v
       JOIN document_verification_files f ON f.verification_id = v.id
       WHERE v.id = $1
       FOR UPDATE OF v`,
      [requestId]
    );
    const row = result.rows[0];
    if (!row || row.status !== "approved") {
      await client.query("ROLLBACK");
      return { published: false, reason: "Only verified documents can be published" };
    }
    if (row.published_document_id) {
      await client.query("ROLLBACK");
      return { published: true, documentId: row.published_document_id };
    }
    if (onlyIfRequested && !row.add_to_knowledge_base) {
      await client.query("ROLLBACK");
      return { published: false, reason: "Not requested — the uploader chose not to let the AI assistant use this document" };
    }

    try {
      const content = await extractText(row.content, row.mime_type, row.original_filename);
      if (!content || content.trim().length === 0) {
        throw new Error("no extractable text (for example, a scanned image)");
      }

      const ingested = await ingestDocumentRecord({
        title: row.title,
        docType: row.doc_type,
        department: row.department,
        session: row.session,
        yearSemester: row.year_semester,
        roleVisibility: row.role_visibility,
        content,
        uploadedBy: row.uploaded_by,
        departmentOnly: Boolean(row.department), // a verified department notice stays inside that department
        notifyAudience: false,                    // students were already notified when it was verified
      });

      await client.query(
        `UPDATE document_verifications SET published_document_id = $1, updated_at = now() WHERE id = $2`,
        [ingested.documentId, requestId]
      );
      await recordEvent(client, requestId, "published", actorId, `Added to the AI assistant's knowledge base (${ingested.chunkCount} chunks)`);
      await client.query("COMMIT");
      return { published: true, documentId: ingested.documentId, chunkCount: ingested.chunkCount };
    } catch (err) {
      // Approval stands; record why publishing didn't happen so an admin can retry.
      console.error("Publish to knowledge base failed:", err);
      const reason = err.message || "unknown error";
      await recordEvent(client, requestId, "publish_skipped", actorId, `Not added to the knowledge base: ${reason}`);
      await client.query("COMMIT");
      return { published: false, reason };
    }
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error(err);
    return { published: false, reason: "Unexpected error while publishing" };
  } finally {
    client.release();
  }
}

/** POST /api/verification/requests/:id/publish — admin. Retry adding an approved document to the knowledge base. */
router.post("/requests/:id/publish", requireAuth, requireAdminLevel("main", "administrative"), async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: "Invalid request id" });

  const outcome = await publishToKnowledgeBase(id, req.user.id);
  if (!outcome.published && outcome.reason === "Only verified documents can be published") {
    return res.status(409).json(outcome);
  }
  return res.json(outcome);
});

/* ============================================================
 * Official documents + public verification
 * ============================================================ */

/** GET /api/verification/official?department= — approved documents the viewer is allowed to see. */
router.get("/official", requireAuth, async (req, res) => {
  const department = clean(req.query.department);
  try {
    const scope = await getViewerScope(pool, req.user); // students only see their own department's documents
    const result = await pool.query(
      `SELECT v.id, v.title, v.doc_type, v.department, v.section, v.decided_at,
              v.verification_code, v.original_filename, v.file_size,
              c.name AS category_name,
              dc.full_name AS reviewer_name, dc.position AS reviewer_position
       FROM document_verifications v
       LEFT JOIN document_categories c ON c.id = v.category_id
       JOIN users dc ON dc.id = v.decided_by
       WHERE v.status = 'approved'
         AND ($1 = 'admin' OR v.role_visibility = 'all' OR v.role_visibility = $1)
         AND ($2::text IS NULL OR v.department = $2)
         AND ($3::boolean = FALSE OR v.department IS NULL OR v.department = $4::text)
       ORDER BY v.decided_at DESC
       LIMIT 200`,
      [req.user.role, department, scope.isStudent, scope.department]
    );
    return res.json(result.rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load official documents" });
  }
});

/**
 * Re-verifies an approved row: recomputes the seal from the stored decision
 * fields and re-hashes the stored file bytes.
 */
async function checkIntegrity(row) {
  const fileRow = await pool.query(`SELECT content FROM document_verification_files WHERE verification_id = $1`, [row.id]);
  const fileIntact = fileRow.rows.length > 0 && sha256Hex(fileRow.rows[0].content) === row.file_sha256;
  const expectedSeal = computeSeal({
    requestId: row.id,
    fileSha256: row.file_sha256,
    reviewerId: row.decided_by,
    decision: "approved",
    decidedAt: row.decided_at,
    title: row.title,
  });
  return { sealValid: sealsMatch(expectedSeal, row.seal), fileIntact };
}

async function loadApprovedByCode(code) {
  const result = await pool.query(
    `SELECT v.*, c.name AS category_name, dc.full_name AS reviewer_name, dc.position AS reviewer_position
     FROM document_verifications v
     LEFT JOIN document_categories c ON c.id = v.category_id
     JOIN users dc ON dc.id = v.decided_by
     WHERE v.verification_code = $1 AND v.status = 'approved'`,
    [code]
  );
  return result.rows[0] || null;
}

/**
 * GET /api/verification/verify/:code — PUBLIC (no login), so anyone holding
 * a verification code can confirm a document is genuine. Restricted
 * documents (role_visibility other than 'all') reveal no title or office.
 */
router.get("/verify/:code", async (req, res) => {
  const code = normalizeCode(req.params.code);
  if (!/^KUET-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)) {
    return res.status(400).json({ error: "That doesn't look like a verification code (expected KUET-XXXX-XXXX-XXXX)" });
  }

  try {
    const row = await loadApprovedByCode(code);
    if (!row) return res.status(404).json({ error: "No approved document matches that verification code" });

    const integrity = await checkIntegrity(row);
    const restricted = row.role_visibility !== "all";
    return res.json({
      verificationCode: code,
      authentic: integrity.sealValid && integrity.fileIntact,
      integrity,
      approvedAt: row.decided_at,
      reviewer: { name: row.reviewer_name, position: row.reviewer_position },
      restricted,
      title: restricted ? null : row.title,
      category: restricted ? null : row.category_name,
      department: restricted ? null : row.department,
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not verify code" });
  }
});

/**
 * POST /api/verification/verify/:code/check-file — logged-in users. multipart, field "file".
 * Answers "is the copy I'm holding byte-for-byte the document that was approved?"
 */
router.post("/verify/:code/check-file", requireAuth, uploadSingleFile, async (req, res) => {
  const code = normalizeCode(req.params.code);
  if (!req.file) return res.status(400).json({ error: "A file is required (field name: file)" });

  try {
    const row = await loadApprovedByCode(code);
    if (!row) return res.status(404).json({ error: "No approved document matches that verification code" });

    return res.json({ matchesApprovedOriginal: sha256Hex(req.file.buffer) === row.file_sha256 });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not check file" });
  }
});

module.exports = router;
