-- Migration: equipment demand tracking
-- Run this in the Supabase SQL editor AFTER db/schema.sql has already been run.
-- (It only adds new tables — it won't conflict with anything already there.)

-- One row per distinct "thing students are searching for but the lab doesn't
-- have" — grouped by embedding similarity so different phrasings of the same
-- request ("oscilloscope" vs "digital oscilloscope") count as one demand,
-- not two.
CREATE TABLE equipment_demand (
    id SERIAL PRIMARY KEY,
    query_text TEXT NOT NULL,              -- the first search that created this demand entry
    embedding vector(384),
    search_count INTEGER NOT NULL DEFAULT 1,  -- count of UNIQUE students who searched for this
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'fulfilled')),
    fulfilled_equipment_id INTEGER REFERENCES equipment(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    fulfilled_at TIMESTAMPTZ
);

CREATE INDEX idx_equipment_demand_embedding_hnsw ON equipment_demand
    USING hnsw (embedding vector_cosine_ops);

-- Tracks exactly which students searched for a given demand, so that once
-- the equipment is bought, notifications go only to them — not everyone.
CREATE TABLE equipment_demand_searchers (
    id SERIAL PRIMARY KEY,
    demand_id INTEGER NOT NULL REFERENCES equipment_demand(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    searched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (demand_id, user_id)  -- a student searching the same thing twice doesn't double-count
);
