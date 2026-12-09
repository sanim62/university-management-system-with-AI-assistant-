-- Migration: equipment borrow workflow (request -> review -> physical handover -> return)
-- Run this in the Supabase SQL editor AFTER 010_admin_levels.sql.
-- It only adds columns and an index to equipment_borrow_requests; existing rows keep working.
--
-- The flow it supports:
--   1. A student asks to borrow an item online (optionally saying why: `purpose`).
--   2. The reviewers of that equipment (department admin / lab staff) are notified and
--      approve or reject it (optionally with a `review_note`, e.g. "come after 10am").
--   3. The student goes to the lab. The lab assistant looks the student up by ROLL NUMBER,
--      checks the approved request matches, and hands the item over. The server only
--      accepts the handover when the roll number typed by the assistant matches the roll
--      number on the request (`handed_over_by` / `handed_over_at` record who and when).
--   4. When the student brings it back, the assistant marks it returned (`returned_at`).

ALTER TABLE equipment_borrow_requests
    ADD COLUMN IF NOT EXISTS purpose TEXT,
    ADD COLUMN IF NOT EXISTS review_note TEXT,
    ADD COLUMN IF NOT EXISTS handed_over_by INTEGER REFERENCES users(id),
    ADD COLUMN IF NOT EXISTS handed_over_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS returned_at TIMESTAMPTZ;

-- One live request per person per item: a second tap on "Request to borrow" can't
-- create a duplicate while the first is still open.
CREATE UNIQUE INDEX IF NOT EXISTS uq_borrow_one_active_request
    ON equipment_borrow_requests (equipment_id, requested_by)
    WHERE status IN ('requested', 'approved', 'borrowed');

CREATE INDEX IF NOT EXISTS idx_borrow_requests_status ON equipment_borrow_requests (status, requested_at);
