-- Migration: keep the full original text of every document.
-- Run this in the Supabase SQL editor.
--
-- Before this, only chunks were stored, so if chunking ever lost text (or you
-- wanted a better chunk size later) the original was gone. With the full text
-- saved, `node scripts/reindexChunks.js` can rebuild every chunk any time.

ALTER TABLE documents ADD COLUMN IF NOT EXISTS content TEXT;
