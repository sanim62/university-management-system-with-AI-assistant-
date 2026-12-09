-- Migration: Class Representatives (CR) and Assistant Class Representatives (ACR).
-- Run in the Supabase SQL editor AFTER 011_borrow_workflow.sql.
--
-- How it works
--   * A CR / ACR is still an ordinary STUDENT account (users.role stays 'student',
--     so results, attendance, notices etc. keep working untouched). The extra power
--     is a row in class_representatives, created by the department admin once the
--     class has chosen its representatives, and ended again at the end of the term.
--   * One class = department + session (batch) + term. A class with no sections has
--     one CR and one ACR; a class with sections A and B has a CR and an ACR PER
--     section. The unique index below enforces exactly that.
--   * An assignment only counts while the student still belongs to the class it was
--     made for (same department, session, term, section, and active). When the batch
--     is promoted to the next term the assignment stops counting automatically.
--   * CR / ACR publish class notices (CT / Lab / Project / Class). A notice is stored
--     with the class it was posted for, and only that class's students can see it.

-- ------------------------------------------------------------
-- 1. Contact details a CR / ACR keeps up to date for teachers.
--    users.mobile already exists. The Gmail is separate from the
--    login e-mail (which must end in kuet.ac.bd).
-- ------------------------------------------------------------
ALTER TABLE users
    ADD COLUMN whatsapp TEXT,
    ADD COLUMN contact_email TEXT;

-- ------------------------------------------------------------
-- 2. Assignments
-- ------------------------------------------------------------
CREATE TABLE class_representatives (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    position TEXT NOT NULL CHECK (position IN ('CR', 'ACR')),
    department TEXT NOT NULL,
    session TEXT NOT NULL,
    term_code TEXT NOT NULL REFERENCES terms(code),
    section TEXT,                          -- NULL = the class has no sections
    assigned_by INTEGER REFERENCES users(id),
    assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    ended_at TIMESTAMPTZ,                  -- NULL = currently holds the role
    ended_by INTEGER REFERENCES users(id),
    ended_reason TEXT CHECK (ended_reason IN ('demoted', 'batch_demoted', 'term_promotion', 'lapsed'))
);

-- One CR and one ACR per class section (NULL section counts as "no section").
CREATE UNIQUE INDEX uq_active_rep_slot
    ON class_representatives (department, session, term_code, COALESCE(section, ''), position)
    WHERE ended_at IS NULL;

-- A student holds at most one role at a time.
CREATE UNIQUE INDEX uq_active_rep_user
    ON class_representatives (user_id)
    WHERE ended_at IS NULL;

CREATE INDEX idx_rep_class ON class_representatives (department, session, term_code) WHERE ended_at IS NULL;

-- ------------------------------------------------------------
-- 3. Class notices
-- ------------------------------------------------------------
CREATE TABLE class_notices (
    id SERIAL PRIMARY KEY,
    notice_type TEXT NOT NULL CHECK (notice_type IN ('ct', 'lab', 'project', 'class')),
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    course_code TEXT,
    event_date DATE,
    -- Audience: the class the CR / ACR represents (copied from their assignment,
    -- never from the request), optionally narrowed to a roll range (e.g. a lab group).
    department TEXT NOT NULL,
    session TEXT NOT NULL,
    term_code TEXT NOT NULL,
    section TEXT,
    roll_from BIGINT,
    roll_to BIGINT,
    author_id INTEGER NOT NULL REFERENCES users(id),
    author_position TEXT NOT NULL CHECK (author_position IN ('CR', 'ACR')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((roll_from IS NULL AND roll_to IS NULL) OR (roll_from IS NOT NULL AND roll_to IS NOT NULL AND roll_from <= roll_to))
);

CREATE INDEX idx_class_notices_class ON class_notices (department, session, term_code, created_at DESC);

-- ------------------------------------------------------------
-- 4. Allow the 'class_notice' notification kind.
-- ------------------------------------------------------------
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
    CHECK (kind IN ('general', 'result', 'notice', 'interest', 'equipment', 'attendance', 'verification', 'class_notice'));
