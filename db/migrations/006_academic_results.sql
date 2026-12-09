-- Migration: structured academic results system.
-- Run this in the Supabase SQL editor AFTER 005_academic_structure.sql.
--
-- Replaces the flat `results` table (roll, department, session, course,
-- marks) with a real curriculum model matching KUET's actual result
-- sheet: 8 terms per 4-year program (1-1 .. 4-2), Theory vs Sessional
-- courses with different credit values, up to 2 course teachers per
-- course offering (teachers can differ year to year), a draft -> locked
-- -> published workflow (matching the "Head of department needs to LOCK
-- TABULATOR before FINAL generation" note on the official sheet), and
-- GPA/CGPA computed the way the sheet actually computes them.
--
-- The old `results` table is left in place (not dropped) so nothing
-- that already depends on it breaks — but new result entry/viewing goes
-- through this system instead (see server/src/routes/results.js).

-- ============================================================
-- 1. Terms — the 8 fixed terms of a 4-year program, with a sort order
--    so cumulative CGPA can be computed chronologically.
-- ============================================================
CREATE TABLE terms (
    code TEXT PRIMARY KEY,       -- '1-1', '1-2', ... '4-2'
    label TEXT NOT NULL,         -- 'Year 1, Term 1', etc.
    order_index SMALLINT NOT NULL UNIQUE
);

INSERT INTO terms (code, label, order_index) VALUES
    ('1-1', 'Year 1, Term 1', 1),
    ('1-2', 'Year 1, Term 2', 2),
    ('2-1', 'Year 2, Term 1', 3),
    ('2-2', 'Year 2, Term 2', 4),
    ('3-1', 'Year 3, Term 1', 5),
    ('3-2', 'Year 3, Term 2', 6),
    ('4-1', 'Year 4, Term 1', 7),
    ('4-2', 'Year 4, Term 2', 8);

-- ============================================================
-- 2. Grade scale — VERIFIED against a real KUET result sheet by
--    solving for the values that reproduce its exact Weighted GP and
--    GPA figures. Notably: there is NO C- and NO D+ — "D" sits
--    directly at 2.00, right below "C" (2.25). Stored as a table (not
--    hardcoded) so it can be corrected here if any value turns out to
--    differ for a different department/year.
-- ============================================================
CREATE TABLE grade_scale (
    letter_grade TEXT PRIMARY KEY,
    grade_point NUMERIC(3,2) NOT NULL
);

INSERT INTO grade_scale (letter_grade, grade_point) VALUES
    ('A+', 4.00),
    ('A',  3.75),
    ('A-', 3.50),
    ('B+', 3.25),
    ('B',  3.00),
    ('B-', 2.75),
    ('C+', 2.50),
    ('C',  2.25),
    ('D',  2.00),
    ('F',  0.00);

-- ============================================================
-- 3. Courses — the curriculum catalog. One row per course code; its
--    credit and type (theory/sessional) don't change year to year,
--    only who teaches it and which students took it do.
-- ============================================================
CREATE TABLE courses (
    id SERIAL PRIMARY KEY,
    course_code TEXT NOT NULL UNIQUE,   -- e.g. 'CSE 3101'
    title TEXT,
    credit NUMERIC(4,2) NOT NULL,       -- e.g. 3.00, 1.50, 0.75
    course_type TEXT NOT NULL CHECK (course_type IN ('theory', 'sessional', 'other')),
    department TEXT NOT NULL
);

-- ============================================================
-- 4. Course offerings — a specific run of a course for a specific
--    admission session, term, and examination year. This is what
--    teachers are actually assigned to (up to 2), since "different
--    teacher take courses different in every year".
-- ============================================================
CREATE TABLE course_offerings (
    id SERIAL PRIMARY KEY,
    course_id INTEGER NOT NULL REFERENCES courses(id),
    department TEXT NOT NULL,
    session TEXT NOT NULL,              -- admission batch, e.g. '2022'
    term_code TEXT NOT NULL REFERENCES terms(code),
    examination_year INTEGER NOT NULL,  -- calendar year the exam was held, e.g. 2025
    UNIQUE (course_id, session, term_code, examination_year)
);

CREATE TABLE course_offering_teachers (
    id SERIAL PRIMARY KEY,
    offering_id INTEGER NOT NULL REFERENCES course_offerings(id) ON DELETE CASCADE,
    teacher_user_id INTEGER NOT NULL REFERENCES users(id),
    teacher_order SMALLINT NOT NULL CHECK (teacher_order IN (1, 2)),  -- at most 2 teachers per offering
    UNIQUE (offering_id, teacher_order)
);

-- ============================================================
-- 5. Result batches — one "tabulation sheet" per department/session/
--    term/examination year. Goes through draft -> locked -> published,
--    matching the real sheet's "HoD must LOCK TABULATOR before FINAL
--    generation" note. Students only ever see a PUBLISHED batch.
-- ============================================================
CREATE TABLE result_batches (
    id SERIAL PRIMARY KEY,
    department TEXT NOT NULL,
    session TEXT NOT NULL,
    term_code TEXT NOT NULL REFERENCES terms(code),
    examination_year INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'locked', 'published')),
    locked_by INTEGER REFERENCES users(id),
    locked_at TIMESTAMPTZ,
    published_by INTEGER REFERENCES users(id),
    published_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (department, session, term_code, examination_year)
);

-- ============================================================
-- 6. Student results — one row per (student, course) within a batch.
--    grade_point is looked up from grade_scale, not duplicated here,
--    so correcting the scale retroactively corrects every result.
-- ============================================================
CREATE TABLE student_results (
    id SERIAL PRIMARY KEY,
    batch_id INTEGER NOT NULL REFERENCES result_batches(id) ON DELETE CASCADE,
    offering_id INTEGER NOT NULL REFERENCES course_offerings(id),
    roll TEXT NOT NULL,
    grade TEXT NOT NULL REFERENCES grade_scale(letter_grade),
    UNIQUE (batch_id, offering_id, roll)
);

CREATE INDEX idx_student_results_roll ON student_results (roll);