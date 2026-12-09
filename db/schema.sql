-- University RAG Management System — database schema
-- PostgreSQL + pgvector. Embedding dimension = 384 (Sentence-Transformers all-MiniLM-L6-v2).

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto; -- for gen_random_uuid if needed later

-- ============================================================
-- 1. Admin pre-verification records (identity seed data)
--    Admin inputs these BEFORE anyone registers. No email here.
-- ============================================================
CREATE TABLE pre_verifications (
    id SERIAL PRIMARY KEY,
    role TEXT NOT NULL CHECK (role IN ('student', 'faculty', 'other')),
    full_name TEXT NOT NULL,
    -- student-only fields
    roll TEXT,
    hall_name TEXT,
    mobile TEXT,
    -- faculty/other-only fields
    position TEXT, -- Professor, Associate Professor, Assistant Professor, Principal, Vice Principal, etc.
    department TEXT,
    session TEXT,        -- e.g. "2024" (student intake session)
    year_semester TEXT,  -- e.g. "2-1"
    used BOOLEAN NOT NULL DEFAULT FALSE, -- set true once someone successfully registers against this record
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_preverif_student_lookup ON pre_verifications (role, full_name, roll) WHERE role = 'student';
CREATE INDEX idx_preverif_staff_lookup ON pre_verifications (role, full_name, position) WHERE role IN ('faculty', 'other');

-- ============================================================
-- 2. Users (created only after a pre_verification match + email
--    verification code confirmation)
-- ============================================================
CREATE TABLE users (
    id SERIAL PRIMARY KEY,
    pre_verification_id INTEGER REFERENCES pre_verifications(id),
    full_name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE CHECK (email LIKE '%kuet.ac.bd'),
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('student', 'faculty', 'admin', 'other')),
    roll TEXT UNIQUE,          -- students only
    hall_name TEXT,
    mobile TEXT,
    position TEXT,             -- faculty/other only
    department TEXT,
    session TEXT,
    year_semester TEXT,
    is_verified BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE verification_codes (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    consumed BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================
-- 3. Documents & chunks (notices, syllabi, exam questions,
--    publications, equipment descriptions — all ingested the
--    same way and searched the same way)
-- ============================================================
CREATE TABLE documents (
    id SERIAL PRIMARY KEY,
    title TEXT NOT NULL,
    doc_type TEXT NOT NULL CHECK (doc_type IN ('notice', 'syllabus', 'policy', 'exam_question', 'publication', 'equipment')),
    department TEXT,
    session TEXT,
    year_semester TEXT,
    role_visibility TEXT NOT NULL DEFAULT 'all' CHECK (role_visibility IN ('all', 'student', 'faculty', 'admin')),
    uploaded_by INTEGER REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE document_chunks (
    id SERIAL PRIMARY KEY,
    document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    chunk_text TEXT NOT NULL,
    embedding vector(384),
    tsv tsvector GENERATED ALWAYS AS (to_tsvector('english', chunk_text)) STORED,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Vector index for semantic search (cosine distance)
CREATE INDEX idx_chunks_embedding_hnsw ON document_chunks
    USING hnsw (embedding vector_cosine_ops);

-- Full-text index for keyword search
CREATE INDEX idx_chunks_tsv ON document_chunks USING gin (tsv);

-- ============================================================
-- 4. Results (private, roll + department matched delivery)
-- ============================================================
CREATE TABLE results (
    id SERIAL PRIMARY KEY,
    roll TEXT NOT NULL,
    department TEXT NOT NULL,
    session TEXT,
    course TEXT NOT NULL,
    marks NUMERIC,
    published_by INTEGER REFERENCES users(id),
    published_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_results_roll_dept ON results (roll, department);

-- ============================================================
-- 5. Notifications
-- ============================================================
CREATE TABLE notifications (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'general' CHECK (kind IN ('general', 'result', 'notice', 'interest', 'equipment')),
    source_document_id INTEGER REFERENCES documents(id),
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_notifications_user ON notifications (user_id, is_read);

-- ============================================================
-- 6. Equipment / lab inventory
-- ============================================================
CREATE TABLE equipment (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT,
    lab_room TEXT NOT NULL,
    department TEXT,
    quantity_total INTEGER NOT NULL DEFAULT 1,
    quantity_available INTEGER NOT NULL DEFAULT 1,
    borrow_procedure TEXT,
    contact_person TEXT,
    embedding vector(384),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_equipment_embedding_hnsw ON equipment
    USING hnsw (embedding vector_cosine_ops);

CREATE TABLE equipment_borrow_requests (
    id SERIAL PRIMARY KEY,
    equipment_id INTEGER NOT NULL REFERENCES equipment(id),
    requested_by INTEGER NOT NULL REFERENCES users(id),
    status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'rejected', 'borrowed', 'returned')),
    requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    decided_at TIMESTAMPTZ,
    decided_by INTEGER REFERENCES users(id),
    -- borrow workflow (see db/migrations/011_borrow_workflow.sql)
    purpose TEXT,
    review_note TEXT,
    handed_over_by INTEGER REFERENCES users(id),
    handed_over_at TIMESTAMPTZ,
    returned_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX uq_borrow_one_active_request
    ON equipment_borrow_requests (equipment_id, requested_by)
    WHERE status IN ('requested', 'approved', 'borrowed');
CREATE INDEX idx_borrow_requests_status ON equipment_borrow_requests (status, requested_at);

-- ============================================================
-- 7. Query logs (used for interest-based notification matching)
-- ============================================================
CREATE TABLE query_logs (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    query_text TEXT NOT NULL,
    query_embedding vector(384),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_querylogs_embedding_hnsw ON query_logs
    USING hnsw (query_embedding vector_cosine_ops);
