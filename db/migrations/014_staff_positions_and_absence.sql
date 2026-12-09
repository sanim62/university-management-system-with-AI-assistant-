-- Migration: staff positions (lab assistant, medical assistant, department staff),
-- lab rooms, and student absence requests.
-- Run in the Supabase SQL editor AFTER 013_advisors_and_projects.sql.
--
-- Staff positions
--   * A person registers as "other" staff as usual. The ADMINISTRATIVE admin then gives that
--     account a position in a department:
--       lab_assistant      -> tied to one LAB ROOM (an assistant can hold several rooms)
--       medical_assistant  -> reviews the medical papers of the department's students
--       department_staff   -> recorded for the department (no extra powers yet)
--   * Lab rooms are a small registry per department. Equipment is imported "into" a room, and a
--     lab assistant can only handle borrow requests for the rooms assigned to them.
--
-- Absence requests
--   * A student sends a Medical Absence (name, courses, dates, medical papers, mail) or an
--     Other Absence Issue (the same, without papers).
--   * The mail goes to the department head and to the student's advisor (absence_approvals).
--     When they have approved, the course teachers are notified with the student's roll.
--     The medical assistant only reviews the papers; the teachers' notice never waits for that.

-- ------------------------------------------------------------
-- 1. Lab rooms and staff positions
-- ------------------------------------------------------------
CREATE TABLE lab_rooms (
    id SERIAL PRIMARY KEY,
    department TEXT NOT NULL,
    name TEXT NOT NULL,
    created_by INTEGER REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_lab_room_name ON lab_rooms (department, lower(name));

CREATE TABLE staff_positions (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('lab_assistant', 'medical_assistant', 'department_staff')),
    department TEXT NOT NULL,
    lab_room_id INTEGER REFERENCES lab_rooms(id) ON DELETE RESTRICT,
    mobile TEXT NOT NULL,
    assigned_by INTEGER REFERENCES users(id),
    assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((kind = 'lab_assistant') = (lab_room_id IS NOT NULL))   -- only lab assistants have a room
);

CREATE UNIQUE INDEX uq_staff_position ON staff_positions (user_id, kind, department, COALESCE(lab_room_id, 0));
CREATE INDEX idx_staff_positions_department ON staff_positions (department, kind);

-- ------------------------------------------------------------
-- 2. Absence requests
-- ------------------------------------------------------------
CREATE TABLE absence_requests (
    id SERIAL PRIMARY KEY,
    student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('medical', 'other')),
    student_name TEXT NOT NULL,                  -- the name the student typed in the form
    department TEXT NOT NULL,                    -- the student's class when the request was sent
    session TEXT NOT NULL,
    term_code TEXT NOT NULL,
    from_date DATE NOT NULL,
    to_date DATE NOT NULL,
    message TEXT NOT NULL,                       -- the mail to the advisor and the department head
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
    decided_at TIMESTAMPTZ,
    -- Medical papers only: reviewed by the department's medical assistant. NULL for 'other'.
    medical_status TEXT CHECK (medical_status IN ('pending', 'approved', 'declined')),
    medical_comment TEXT,
    medical_reviewed_by INTEGER REFERENCES users(id),
    medical_reviewed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (to_date >= from_date),
    CHECK ((kind = 'medical') = (medical_status IS NOT NULL))
);

CREATE INDEX idx_absence_student ON absence_requests (student_user_id, created_at DESC);
CREATE INDEX idx_absence_department ON absence_requests (department, kind, medical_status);

-- Who has to read the mail and decide: the department head and the student's advisor.
-- When one teacher is both, there is a single row with role 'head_advisor'.
CREATE TABLE absence_approvals (
    id SERIAL PRIMARY KEY,
    request_id INTEGER NOT NULL REFERENCES absence_requests(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id),
    role TEXT NOT NULL CHECK (role IN ('head', 'advisor', 'head_advisor')),
    decision TEXT NOT NULL DEFAULT 'pending' CHECK (decision IN ('pending', 'approved', 'declined')),
    comment TEXT,
    decided_at TIMESTAMPTZ,
    UNIQUE (request_id, user_id)
);

CREATE INDEX idx_absence_approvals_user ON absence_approvals (user_id, decision);

-- The courses (offerings of the student's own department, session and term) he missed.
CREATE TABLE absence_courses (
    request_id INTEGER NOT NULL REFERENCES absence_requests(id) ON DELETE CASCADE,
    offering_id INTEGER NOT NULL REFERENCES course_offerings(id),
    PRIMARY KEY (request_id, offering_id)
);

-- Medical papers (PDF / JPG / PNG).
CREATE TABLE absence_files (
    id SERIAL PRIMARY KEY,
    request_id INTEGER NOT NULL REFERENCES absence_requests(id) ON DELETE CASCADE,
    file_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    data BYTEA NOT NULL,
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_absence_files_request ON absence_files (request_id);
