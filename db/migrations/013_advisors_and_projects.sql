-- Migration: Advisors, Supervisors, project forms, project groups and weekly progress.
-- Run in the Supabase SQL editor AFTER 012_class_representatives.sql.
--
-- Advisors
--   * The department admin promotes a teacher to Advisor and places students under them by
--     department + batch (session) + roll. An advisor can look up their own students.
--
-- Supervisors and projects
--   * The department admin promotes a teacher to supervisor of one or both kinds:
--       'sdp'    System Development Project (default term 3-2, students work in groups of 2)
--       'thesis' Thesis (one student, two parts: default terms 4-1 and 4-2)
--     The terms are per department and can be changed (project_settings).
--   * Before a project term the admin releases a form (project_forms). Students answer with a
--     title, key points and one or more domains. The domains are added by the admin per form.
--   * The admin then turns submissions into projects: pick a promoted supervisor and the
--     student(s) by roll. A student is in at most one project of each kind.
--   * Every week is one weekly_records row for the project: the student group's report
--     (what was done, what is being done, what is planned) and the supervisor's review
--     (visited / not visited, performance, comment). Weeks are added one at a time, so the
--     number of weeks is not fixed.

-- ------------------------------------------------------------
-- 1. Advisors
-- ------------------------------------------------------------
CREATE TABLE advisors (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    department TEXT NOT NULL,
    assigned_by INTEGER REFERENCES users(id),
    assigned_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A student has at most one advisor.
CREATE TABLE advisor_students (
    id SERIAL PRIMARY KEY,
    advisor_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    student_user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    assigned_by INTEGER REFERENCES users(id),
    assigned_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_advisor_students_advisor ON advisor_students (advisor_user_id);

-- ------------------------------------------------------------
-- 2. Supervisors and the terms the projects run in
-- ------------------------------------------------------------
CREATE TABLE supervisor_roles (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('sdp', 'thesis')),
    department TEXT NOT NULL,
    assigned_by INTEGER REFERENCES users(id),
    assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, kind)
);

-- Which term each project (part) runs in, per department. Missing rows fall back to the
-- defaults in the server: sdp part 1 = 3-2, thesis part 1 = 4-1, thesis part 2 = 4-2.
CREATE TABLE project_settings (
    department TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('sdp', 'thesis')),
    part INTEGER NOT NULL CHECK (part IN (1, 2)),
    term_code TEXT NOT NULL REFERENCES terms(code),
    PRIMARY KEY (department, kind, part)
);

-- ------------------------------------------------------------
-- 3. Project forms (released during the term break)
-- ------------------------------------------------------------
CREATE TABLE project_forms (
    id SERIAL PRIMARY KEY,
    department TEXT NOT NULL,
    session TEXT NOT NULL,                         -- the batch the form is for
    kind TEXT NOT NULL CHECK (kind IN ('sdp', 'thesis')),
    title TEXT NOT NULL,
    instructions TEXT,
    deadline DATE,
    is_open BOOLEAN NOT NULL DEFAULT TRUE,
    created_by INTEGER REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_project_forms_batch ON project_forms (department, session);

CREATE TABLE project_form_domains (
    id SERIAL PRIMARY KEY,
    form_id INTEGER NOT NULL REFERENCES project_forms(id) ON DELETE CASCADE,
    name TEXT NOT NULL
);

CREATE UNIQUE INDEX uq_form_domain_name ON project_form_domains (form_id, lower(name));

CREATE TABLE project_submissions (
    id SERIAL PRIMARY KEY,
    form_id INTEGER NOT NULL REFERENCES project_forms(id) ON DELETE CASCADE,
    student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    key_points TEXT NOT NULL,
    partner_roll TEXT,                             -- SDP: the other group member, if the student named one
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (form_id, student_user_id)
);

CREATE TABLE project_submission_domains (
    submission_id INTEGER NOT NULL REFERENCES project_submissions(id) ON DELETE CASCADE,
    domain_id INTEGER NOT NULL REFERENCES project_form_domains(id) ON DELETE CASCADE,
    PRIMARY KEY (submission_id, domain_id)
);

-- ------------------------------------------------------------
-- 4. Projects, their members and the weekly record
-- ------------------------------------------------------------
CREATE TABLE projects (
    id SERIAL PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('sdp', 'thesis')),
    department TEXT NOT NULL,
    session TEXT NOT NULL,
    title TEXT NOT NULL,
    key_points TEXT,
    domains TEXT[] NOT NULL DEFAULT '{}',
    supervisor_id INTEGER NOT NULL REFERENCES users(id),
    part INTEGER NOT NULL DEFAULT 1 CHECK (part IN (1, 2)),   -- thesis part 2 is the second term
    submission_id INTEGER REFERENCES project_submissions(id) ON DELETE SET NULL,
    created_by INTEGER REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (kind = 'thesis' OR part = 1)
);

CREATE INDEX idx_projects_supervisor ON projects (supervisor_id);
CREATE INDEX idx_projects_batch ON projects (department, session, kind);

CREATE TABLE project_members (
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('sdp', 'thesis')),     -- copy of projects.kind, so the rule below can be a constraint
    PRIMARY KEY (project_id, student_user_id),
    UNIQUE (student_user_id, kind)                            -- one SDP and one thesis per student, at most
);

CREATE TABLE weekly_records (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    part INTEGER NOT NULL DEFAULT 1,
    week_no INTEGER NOT NULL CHECK (week_no >= 1),
    -- Meeting record (the supervisor's sheet)
    meeting_date DATE,
    visit_status TEXT NOT NULL DEFAULT 'pending' CHECK (visit_status IN ('pending', 'visited', 'not_visited')),
    performance TEXT CHECK (performance IN ('poor', 'average', 'good', 'excellent')),
    supervisor_comment TEXT,
    reviewed_at TIMESTAMPTZ,
    -- Weekly progress report (written by the students)
    prev_summary TEXT,
    current_activity TEXT,
    next_plan TEXT[] NOT NULL DEFAULT '{}',
    submitted_by INTEGER REFERENCES users(id),
    submitted_at TIMESTAMPTZ,
    created_by INTEGER REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (project_id, part, week_no)
);
