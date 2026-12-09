-- Migration: attendance system.
-- Run this in the Supabase SQL editor AFTER 006_academic_results.sql.
--
-- Key design decisions:
--  - A theory course split between 2 teachers is modeled as 2 independent
--    "parts" — each row in course_offering_teachers (already created in
--    006) IS a part. Attendance (classes, the 19-class rule, the 60%
--    requirement) is tracked separately per part, since each teacher
--    runs their own half of the course independently.
--  - Section (A/B, or none) lives on the STUDENT record, set by admin
--    at pre-verification time (same canonical-data pattern as roll/
--    hall/mobile) — never self-declared at registration.
--  - "Inactive" (left the university) is university-wide and permanent;
--    "Drop Course" is scoped to one course part and is recorded as an
--    attendance status, not a separate table, so the day-of-drop record
--    is preserved for history.
--  - Extra classes (beyond the required 19) are flagged and excluded
--    from the 60% calculation.
--  - Notifications only fire when a student's attendance BAND actually
--    changes (ok / near_insufficient / insufficient), not on every
--    class, to avoid spamming the same warning repeatedly.

-- ============================================================
-- Student record additions
-- ============================================================
ALTER TABLE pre_verifications ADD COLUMN section TEXT; -- 'A', 'B', or NULL if the department has no sections

ALTER TABLE users ADD COLUMN section TEXT;
ALTER TABLE users ADD COLUMN student_status TEXT NOT NULL DEFAULT 'active'
    CHECK (student_status IN ('active', 'inactive'));

-- ============================================================
-- Attendance classes — one row per class session held by ONE teacher
-- for THEIR part of a course offering.
-- ============================================================
CREATE TABLE attendance_classes (
    id SERIAL PRIMARY KEY,
    offering_teacher_id INTEGER NOT NULL REFERENCES course_offering_teachers(id) ON DELETE CASCADE,
    class_date DATE NOT NULL,
    is_extra BOOLEAN NOT NULL DEFAULT FALSE,  -- extra classes don't count toward the 60% requirement
    created_by INTEGER REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (offering_teacher_id, class_date)
);

-- ============================================================
-- Attendance records — one row per student per class.
-- ============================================================
CREATE TABLE attendance_records (
    id SERIAL PRIMARY KEY,
    class_id INTEGER NOT NULL REFERENCES attendance_classes(id) ON DELETE CASCADE,
    roll TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('present', 'absent', 'dropped')),
    UNIQUE (class_id, roll)
);

CREATE INDEX idx_attendance_records_roll ON attendance_records (roll);

-- ============================================================
-- Tracks the last notification band sent per (course part, student),
-- so a notification only fires again when the band actually changes —
-- not on every subsequent class while they stay in the same band.
-- ============================================================
CREATE TABLE attendance_notification_log (
    id SERIAL PRIMARY KEY,
    offering_teacher_id INTEGER NOT NULL REFERENCES course_offering_teachers(id) ON DELETE CASCADE,
    roll TEXT NOT NULL,
    last_band TEXT NOT NULL CHECK (last_band IN ('ok', 'near_insufficient', 'insufficient')),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (offering_teacher_id, roll)
);

-- ============================================================
-- Allow the 'attendance' notification kind.
-- ============================================================
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
    CHECK (kind IN ('general', 'result', 'notice', 'interest', 'equipment', 'attendance'));