-- Migration: three kinds of admin.
-- Run in the Supabase SQL editor AFTER 009_department_heads.sql
-- (works on its own too — it only needs the users and departments tables).
--
--   main            the existing admin. Unchanged: can do everything.
--   department      one per department. Manages only their own department:
--                   its pre-verification records, students, results,
--                   equipment, and submits its notices for verification.
--   administrative  university-level "remaining work": whole-university
--                   notices, department heads, routing rules, analytics,
--                   university-level staff records.
--
-- Existing admins are NOT touched: they become 'main'. Admin accounts still
-- can't self-register — only a main admin can grant the two new kinds (from
-- the Admin tab), and only to an existing verified faculty/staff account.

ALTER TABLE users
    ADD COLUMN admin_level TEXT CHECK (admin_level IN ('main', 'department', 'administrative')),
    ADD COLUMN admin_department TEXT REFERENCES departments(name) ON UPDATE CASCADE,
    -- Remembered so revoking admin access gives the account its old role back.
    ADD COLUMN previous_role TEXT CHECK (previous_role IN ('faculty', 'other'));

-- Every existing admin is a main admin.
UPDATE users SET admin_level = 'main' WHERE role = 'admin';

-- A department admin has a department; nobody else does. Only admins have a level.
ALTER TABLE users ADD CONSTRAINT chk_admin_scope CHECK (
    (admin_level = 'department' AND admin_department IS NOT NULL)
    OR (admin_level IS DISTINCT FROM 'department' AND admin_department IS NULL)
);
ALTER TABLE users ADD CONSTRAINT chk_admin_level_needs_admin_role CHECK (admin_level IS NULL OR role = 'admin');

-- Each department has exactly one admin of its own.
CREATE UNIQUE INDEX uq_one_admin_per_department ON users (admin_department) WHERE admin_level = 'department';

-- NOTE: an admin row with admin_level NULL (e.g. created by the README's
-- direct INSERT) is treated by the server as a main admin, exactly as before.
