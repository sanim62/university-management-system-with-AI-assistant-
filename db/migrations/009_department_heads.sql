-- Migration: department-head verification.
-- Run in the Supabase SQL editor AFTER 008_document_verification.sql.
--
-- Workflow this enables:
--   an admin uploads a notice for a department  ->  it goes to that
--   department's HEAD  ->  the head opens it from their own account and
--   clicks "Verify"  ->  the notice is published to that department's
--   students (and only them).
--
-- Category routing rules (008) remain as a FALLBACK for university-wide
-- documents and for departments that have no head assigned yet.

-- One head per department; one person heads at most one department.
CREATE TABLE department_heads (
    department TEXT PRIMARY KEY REFERENCES departments(name) ON UPDATE CASCADE,
    user_id INTEGER NOT NULL UNIQUE REFERENCES users(id),
    assigned_by INTEGER REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A category is no longer needed for department documents.
ALTER TABLE document_verifications ALTER COLUMN category_id DROP NOT NULL;

-- Documents published through verification for a department are visible
-- only to that department's students (see routes/query.js).
ALTER TABLE documents ADD COLUMN department_only BOOLEAN NOT NULL DEFAULT FALSE;
