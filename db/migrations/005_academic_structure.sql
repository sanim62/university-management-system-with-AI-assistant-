-- Migration: real KUET academic/administrative structure as reference data.
-- Run this in the Supabase SQL editor AFTER 004_answer_cache.sql.
--
-- Why: department, hall, and position are currently free-text fields used
-- for EXACT-MATCH logic across pre-verification, registration, results
-- delivery, and notification targeting. A typo or inconsistent naming
-- ("CSE" vs "Computer Science and Engineering") silently breaks matching
-- with no error shown to anyone. Seeding the real structure here and
-- serving it as dropdown options (see server/src/routes/reference.js)
-- makes every department/hall/position value consistent everywhere it's
-- used, without requiring a schema change to the existing TEXT columns.

CREATE TABLE faculties (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
);

CREATE TABLE departments (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    faculty_id INTEGER REFERENCES faculties(id),  -- NULL for standalone institutes
    kind TEXT NOT NULL DEFAULT 'department' CHECK (kind IN ('department', 'institute'))
);

CREATE TABLE halls (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
);

CREATE TABLE positions (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    category TEXT NOT NULL CHECK (category IN ('academic', 'administrative'))
);

-- ============================================================
-- Faculties
-- ============================================================
INSERT INTO faculties (name) VALUES
    ('Faculty of Civil Engineering'),
    ('Faculty of Electrical and Electronic Engineering'),
    ('Faculty of Mechanical Engineering'),
    ('Faculty of Science and Humanities');

-- ============================================================
-- Departments (grouped by faculty)
-- ============================================================
INSERT INTO departments (name, faculty_id, kind)
SELECT d.name, f.id, 'department'
FROM (VALUES
    ('Department of Civil Engineering', 'Faculty of Civil Engineering'),
    ('Department of Urban and Regional Planning', 'Faculty of Civil Engineering'),
    ('Department of Building Engineering and Construction Management', 'Faculty of Civil Engineering'),
    ('Department of Architecture', 'Faculty of Civil Engineering'),

    ('Department of Electrical and Electronic Engineering', 'Faculty of Electrical and Electronic Engineering'),
    ('Department of Computer Science and Engineering', 'Faculty of Electrical and Electronic Engineering'),
    ('Department of Electronics and Communication Engineering', 'Faculty of Electrical and Electronic Engineering'),
    ('Department of Biomedical Engineering', 'Faculty of Electrical and Electronic Engineering'),
    ('Department of Materials Science and Engineering', 'Faculty of Electrical and Electronic Engineering'),

    ('Department of Mechanical Engineering', 'Faculty of Mechanical Engineering'),
    ('Department of Industrial Engineering and Management', 'Faculty of Mechanical Engineering'),
    ('Department of Energy Science and Engineering', 'Faculty of Mechanical Engineering'),
    ('Department of Leather Engineering', 'Faculty of Mechanical Engineering'),
    ('Department of Textile Engineering', 'Faculty of Mechanical Engineering'),
    ('Department of Chemical Engineering', 'Faculty of Mechanical Engineering'),
    ('Department of Mechatronics Engineering', 'Faculty of Mechanical Engineering'),

    ('Department of Mathematics', 'Faculty of Science and Humanities'),
    ('Department of Physics', 'Faculty of Science and Humanities'),
    ('Department of Chemistry', 'Faculty of Science and Humanities'),
    ('Department of Humanities and Business', 'Faculty of Science and Humanities')
) AS d(name, faculty_name)
JOIN faculties f ON f.name = d.faculty_name;

-- ============================================================
-- Institutes (standalone, not under a faculty)
-- ============================================================
INSERT INTO departments (name, faculty_id, kind) VALUES
    ('Institute of Information and Communication Technology', NULL, 'institute'),
    ('Institute of Disaster Management', NULL, 'institute'),
    ('Institute of Environment and Power Technology', NULL, 'institute');

-- ============================================================
-- Halls (residential halls — Office of the Provosts)
-- ============================================================
INSERT INTO halls (name) VALUES
    ('Fazlul Haque Hall'),
    ('Lalan Shah Hall'),
    ('Khan Jahan Ali Hall'),
    ('Dr. M.A Rashid Hall'),
    ('Rokeya Hall (Female)'),
    ('Amar Ekushey Hall'),
    ('Shaheed Smriti Hall');

-- ============================================================
-- Positions — academic (already used on the Register form) +
-- administrative (from the Administration menu structure)
-- ============================================================
INSERT INTO positions (name, category) VALUES
    ('Professor', 'academic'),
    ('Associate Professor', 'academic'),
    ('Assistant Professor', 'academic'),
    ('Lecturer', 'academic'),

    ('Vice-Chancellor', 'administrative'),
    ('Pro-Vice-Chancellor', 'administrative'),
    ('Registrar', 'administrative'),
    ('Librarian', 'administrative'),
    ('Comptroller', 'administrative'),
    ('Controller of Examination', 'administrative'),
    ('Chief Engineer', 'administrative'),
    ('Chief Medical Officer', 'administrative'),
    ('Director, Student''s Welfare', 'administrative'),
    ('Director, Planning & Development', 'administrative'),
    ('Director, Research & Extension', 'administrative'),
    ('Director, Consultancy Research and Testing Service (CRTS)', 'administrative'),
    ('Director, Institutional Quality Assurance Cell (IQAC)', 'administrative'),
    ('Director, Modern Equipment & Research Center (MERC)', 'administrative'),
    ('Director, Academic Achievement & Skill Development Center (AASDC)', 'administrative'),
    ('Provost', 'administrative'),
    ('Other', 'administrative');