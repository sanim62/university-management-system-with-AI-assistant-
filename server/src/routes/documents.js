const express = require("express");
const multer = require("multer");
const pool = require("../config/db");
const { requireAuth, requireRole } = require("../middleware/auth");

/**
 * Publishing straight to the knowledge base, with no review, is for the main
 * admin (and faculty). Department and administrative admins submit their
 * notices for verification instead — that is the whole point of the head's check.
 */
function directPublishGuard(req, res, next) {
  if (req.adminScope && req.adminScope.level !== "main") {
    return res.status(403).json({
      error: "Only the main admin can publish directly. Submit this notice for verification instead (Admin tab → Document verification).",
    });
  }
  next();
}
const { extractText } = require("../utils/textExtractor");
const { ingestDocumentRecord, VALID_DOC_TYPES } = require("../services/documentIngestion");

const router = express.Router();

// Files are kept in memory only long enough to extract text — never
// written to disk, and discarded once ingestion finishes.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }, // 15 MB
});

/**
 * POST /api/documents
 * Admin/faculty only. Raw-text ingestion — paste content directly.
 */
router.post("/", requireAuth, requireRole("admin", "faculty"), directPublishGuard, async (req, res) => {
  const { title, docType, department, session, yearSemester, roleVisibility, content } = req.body;

  if (!title || !docType || !content) {
    return res.status(400).json({ error: "title, docType, and content are required" });
  }
  if (!VALID_DOC_TYPES.includes(docType)) {
    return res.status(400).json({ error: `docType must be one of: ${VALID_DOC_TYPES.join(", ")}` });
  }

  try {
    const result = await ingestDocumentRecord({
      title,
      docType,
      department,
      session,
      yearSemester,
      roleVisibility,
      content,
      uploadedBy: req.user.id,
    });
    return res.status(201).json(result);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Document ingestion failed" });
  }
});

/**
 * POST /api/documents/upload
 * Admin/faculty only. Accepts a PDF, DOCX, or TXT file (multipart/form-data,
 * field name "file"), extracts its text, then runs it through the exact
 * same chunk/embed/store/notify pipeline as the raw-text route above.
 *
 * Other fields (title, docType, department, session, yearSemester,
 * roleVisibility) are sent as regular form fields alongside the file.
 */
router.post(
  "/upload",
  requireAuth,
  requireRole("admin", "faculty"),
  directPublishGuard,
  upload.single("file"),
  async (req, res) => {
    const { title, docType, department, session, yearSemester, roleVisibility } = req.body;

    if (!req.file) {
      return res.status(400).json({ error: "A file is required (field name: file)" });
    }
    if (!title || !docType) {
      return res.status(400).json({ error: "title and docType are required" });
    }
    if (!VALID_DOC_TYPES.includes(docType)) {
      return res.status(400).json({ error: `docType must be one of: ${VALID_DOC_TYPES.join(", ")}` });
    }

    try {
      const content = await extractText(req.file.buffer, req.file.mimetype, req.file.originalname);
      if (!content || content.trim().length === 0) {
        return res.status(400).json({ error: "No extractable text found in the uploaded file" });
      }

      const result = await ingestDocumentRecord({
        title,
        docType,
        department,
        session,
        yearSemester,
        roleVisibility,
        content,
        uploadedBy: req.user.id,
      });
      return res.status(201).json(result);
    } catch (err) {
      console.error(err);
      return res.status(500).json({ error: err.message || "Document upload failed" });
    }
  }
);

/** GET /api/documents — list (admin/faculty only, for management UI). */
router.get("/", requireAuth, requireRole("admin", "faculty"), async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, title, doc_type, department, session, year_semester, role_visibility, created_at
       FROM documents
       WHERE $1 = 'all'
          OR ($1 = 'department' AND department = $2)
          OR ($1 = 'administrative' AND department IS NULL)
       ORDER BY created_at DESC LIMIT 200`,
      [req.adminScope && req.adminScope.level !== "main" ? req.adminScope.level : "all", req.adminScope?.department || null]
    );
    return res.json(result.rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not list documents" });
  }
});

module.exports = router;