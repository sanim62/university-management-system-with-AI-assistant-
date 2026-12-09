-- Migration: answer cache (Gemini quota resilience)
-- Run this in the Supabase SQL editor AFTER 003_analytics.sql.

-- Caches a generated answer against the question's embedding, so a
-- near-duplicate question from another student can be answered without
-- another Gemini call. Scoped by role + department: a cached answer
-- built from faculty-only context must never be served to a student
-- asking a similarly-worded question, and vice versa.
CREATE TABLE answer_cache (
    id SERIAL PRIMARY KEY,
    question_text TEXT NOT NULL,
    question_embedding vector(384) NOT NULL,
    answer TEXT NOT NULL,
    sources JSONB NOT NULL,
    role TEXT NOT NULL,
    department TEXT,              -- NULL means "no department filter was applied"
    hit_count INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_used_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_answer_cache_embedding_hnsw ON answer_cache
    USING hnsw (question_embedding vector_cosine_ops);

CREATE INDEX idx_answer_cache_role_dept ON answer_cache (role, department);

-- Tracks whether a given query was served from cache, for the admin
-- analytics dashboard (cache hit rate = quota saved).
ALTER TABLE query_logs ADD COLUMN was_cached BOOLEAN NOT NULL DEFAULT FALSE;