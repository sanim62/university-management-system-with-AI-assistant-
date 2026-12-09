-- Migration: document verification (category-based routing).
-- Run this in the Supabase SQL editor AFTER 007_attendance.sql.
--
-- Problem: documents uploaded by an administrator must be reviewed and
-- authenticated by the appropriate university authority before they are
-- treated as official.
--
-- Solution A — category-based routing:
--  - The uploading administrator picks a category (and optionally a
--    department and section). The system looks up a routing rule and
--    forwards the document to the responsible reviewer automatically.
--  - Rules are matched by specificity: a rule for (category + department
--    + section) beats (category + department), which beats a category-wide
--    rule. Department outranks section.
--  - A document is only "official" once its assigned reviewer approves it.
--    Approval is sealed: the file's SHA-256 and the decision details are
--    signed with an HMAC (see server/src/services/verificationSeal.js), so
--    anyone holding the verification code can later confirm WHO approved
--    WHAT, WHEN, and that the file has not been altered since.
--  - Four-eyes rule: an uploader can never review their own document
--    (enforced in routing, in the API, and by a CHECK constraint below).
--  - Only approved documents are fed into the RAG knowledge base.

-- ============================================================
-- 1. Categories — the "subject" a document is routed by.
--    Seeded to mirror the administrative offices already present in
--    the positions table (005_academic_structure.sql). Admin can add more.
-- ============================================================
CREATE TABLE document_categories (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO document_categories (name, description) VALUES
    ('Academic', 'Syllabi, curricula, class routines, academic calendars'),
    ('Examination', 'Exam schedules, question papers, result-related orders'),
    ('Admission', 'Admission circulars, merit lists, eligibility rules'),
    ('Finance & Accounts', 'Fees, budgets, payment and accounts notices'),
    ('Student Welfare', 'Scholarships, student activities, counselling'),
    ('Library', 'Library rules, acquisitions, access notices'),
    ('Research & Extension', 'Research grants, publications, extension programs'),
    ('Planning & Development', 'Infrastructure and development project documents'),
    ('Residential Halls', 'Hall allocation and hall-specific notices'),
    ('Medical', 'Medical center notices and health advisories'),
    ('General Administration', 'Office orders and anything not covered above');

-- ============================================================
-- 2. Routing rules — (category, department?, section?) -> reviewer.
--    NULL department / NULL section means "any".
--    ON DELETE RESTRICT on category: deleting a category that rules
--    depend on must be a deliberate act, never a silent cascade.
-- ============================================================
CREATE TABLE document_routing_rules (
    id SERIAL PRIMARY KEY,
    category_id INTEGER NOT NULL REFERENCES document_categories(id) ON DELETE RESTRICT,
    department TEXT,                                    -- canonical name from `departments`; NULL = any department
    section TEXT CHECK (section IN ('A', 'B')),         -- NULL = any section
    reviewer_user_id INTEGER NOT NULL REFERENCES users(id),
    created_by INTEGER REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One rule per exact scope, so routing is never ambiguous.
CREATE UNIQUE INDEX uq_routing_rule_scope
    ON document_routing_rules (category_id, COALESCE(department, ''), COALESCE(section, ''));

-- ============================================================
-- 3. Verification requests — one row per submitted document.
-- ============================================================
CREATE TABLE document_verifications (
    id SERIAL PRIMARY KEY,
    title TEXT NOT NULL,
    doc_type TEXT NOT NULL CHECK (doc_type IN ('notice', 'syllabus', 'policy', 'exam_question', 'publication', 'equipment')),
    category_id INTEGER NOT NULL REFERENCES document_categories(id) ON DELETE RESTRICT,
    department TEXT,
    section TEXT CHECK (section IN ('A', 'B')),

    -- Targeting metadata, applied if/when the document is published to the
    -- knowledge base after approval (same fields as the existing documents table).
    session TEXT,
    year_semester TEXT,
    role_visibility TEXT NOT NULL DEFAULT 'all' CHECK (role_visibility IN ('all', 'student', 'faculty', 'admin')),
    add_to_knowledge_base BOOLEAN NOT NULL DEFAULT TRUE,

    -- The original file (bytes live in document_verification_files).
    original_filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    file_size INTEGER NOT NULL,
    file_sha256 TEXT NOT NULL,

    uploaded_by INTEGER NOT NULL REFERENCES users(id),
    assigned_reviewer_id INTEGER REFERENCES users(id),
    matched_rule_id INTEGER REFERENCES document_routing_rules(id) ON DELETE SET NULL,

    status TEXT NOT NULL DEFAULT 'pending_review'
        CHECK (status IN ('pending_review', 'unrouted', 'approved', 'rejected')),

    -- Decision (set exactly once).
    decided_by INTEGER REFERENCES users(id),
    decided_at TIMESTAMPTZ,
    decision_note TEXT,
    verification_code TEXT UNIQUE,   -- only issued on approval
    seal TEXT,                       -- HMAC over the decision, see verificationSeal.js

    -- Set once an approved document has been ingested into the RAG pipeline.
    published_document_id INTEGER REFERENCES documents(id) ON DELETE SET NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    -- Four-eyes rule at the database level: nobody reviews their own upload.
    CONSTRAINT chk_no_self_review CHECK (decided_by IS NULL OR decided_by <> uploaded_by),
    CONSTRAINT chk_no_self_assignment CHECK (assigned_reviewer_id IS NULL OR assigned_reviewer_id <> uploaded_by),

    -- A decided row must carry its full decision; an approved row must carry its seal.
    CONSTRAINT chk_decision_complete CHECK (
        status NOT IN ('approved', 'rejected')
        OR (decided_by IS NOT NULL AND decided_at IS NOT NULL)
    ),
    CONSTRAINT chk_approval_sealed CHECK (
        status <> 'approved' OR (verification_code IS NOT NULL AND seal IS NOT NULL)
    )
);

CREATE INDEX idx_docver_reviewer_status ON document_verifications (assigned_reviewer_id, status);
CREATE INDEX idx_docver_status ON document_verifications (status, created_at DESC);
CREATE INDEX idx_docver_uploader ON document_verifications (uploaded_by);

-- File bytes live in their own table so list queries never drag blobs along.
CREATE TABLE document_verification_files (
    verification_id INTEGER PRIMARY KEY REFERENCES document_verifications(id) ON DELETE CASCADE,
    content BYTEA NOT NULL
);

-- ============================================================
-- 4. Event timeline — the visible, append-only history of a request.
-- ============================================================
CREATE TABLE document_verification_events (
    id SERIAL PRIMARY KEY,
    verification_id INTEGER NOT NULL REFERENCES document_verifications(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL CHECK (event_type IN (
        'submitted', 'routed', 'unrouted', 'reassigned',
        'approved', 'rejected', 'published', 'publish_skipped'
    )),
    actor_id INTEGER REFERENCES users(id),   -- NULL when the system itself acted
    note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_docver_events_request ON document_verification_events (verification_id, created_at);

-- ============================================================
-- 5. Allow the 'verification' notification kind.
-- ============================================================
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
    CHECK (kind IN ('general', 'result', 'notice', 'interest', 'equipment', 'attendance', 'verification'));
