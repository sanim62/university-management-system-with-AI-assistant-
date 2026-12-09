-- Migration: analytics tracking on query_logs
-- Run this in the Supabase SQL editor AFTER 002_equipment_demand.sql.

-- Records the outcome of each query so the admin analytics dashboard can
-- show the unanswered-query rate and top-score distribution, not just
-- raw question text.
ALTER TABLE query_logs ADD COLUMN was_answered BOOLEAN;
ALTER TABLE query_logs ADD COLUMN top_score NUMERIC;
