const pool = require("../config/db");

// Only for genuine repeats. 0.92 was too loose: "CSE 2-1 syllabus" and
// "CSE 2-2 syllabus" score above it with MiniLM and would share one answer.
const CACHE_SIMILARITY_THRESHOLD = 0.97;

// Notices/results can change over time, so a cached answer is only
// reused for a limited window, not indefinitely. (The cache is also wiped
// whenever a new document is ingested — see clearAnswerCache.)
const CACHE_TTL_HOURS = 6;

/** Every token that contains a digit: "3220", "2.50", "3-1", "cse3220". */
function numberTokens(text) {
  const tokens = String(text || "").toLowerCase().match(/[a-z]*\d+(?:[.\-/]\d+)*/g) || [];
  return [...new Set(tokens)].sort().join("|");
}

/**
 * Questions about "me / my / mine" depend on WHO is asking (their session,
 * semester, results...). Those must never be shared through the cache.
 */
function isPersonalQuestion(question) {
  return /\b(my|me|mine|myself|i|i'm|i've|i'll|our)\b/i.test(String(question || ""));
}

/**
 * Looks for a cached answer to a near-identical question, scoped to the
 * SAME role and department as the current request. On top of similarity, the
 * numbers/codes in both questions must be identical, so different courses,
 * semesters or dates can never be mixed up.
 */
async function findCachedAnswer(vectorLiteral, role, department, questionText = "") {
  const result = await pool.query(
    `SELECT id, question_text, answer, sources, (1 - (question_embedding <=> $1::vector)) AS similarity
     FROM answer_cache
     WHERE role = $2
       AND department IS NOT DISTINCT FROM $3
       AND created_at > now() - interval '${CACHE_TTL_HOURS} hours'
     ORDER BY question_embedding <=> $1::vector
     LIMIT 3`,
    [vectorLiteral, role, department || null]
  );

  const wanted = numberTokens(questionText);
  const row = result.rows.find(
    (r) => r.similarity >= CACHE_SIMILARITY_THRESHOLD && numberTokens(r.question_text) === wanted
  );
  if (!row) return null;

  // Fire-and-forget usage tracking — doesn't need to block the response.
  pool
    .query(`UPDATE answer_cache SET hit_count = hit_count + 1, last_used_at = now() WHERE id = $1`, [row.id])
    .catch((err) => console.warn("Failed to update cache hit count:", err.message));

  return { answer: row.answer, sources: row.sources };
}

/** Stores a freshly generated answer, scoped to the role/department it was generated under. */
async function storeCachedAnswer(questionText, vectorLiteral, answer, sources, role, department) {
  try {
    await pool.query(
      `INSERT INTO answer_cache (question_text, question_embedding, answer, sources, role, department)
       VALUES ($1, $2::vector, $3, $4::jsonb, $5, $6)`,
      [questionText, vectorLiteral, answer, JSON.stringify(sources), role, department || null]
    );
  } catch (err) {
    console.warn("Failed to store cached answer:", err.message);
  }
}

/** Drop every cached answer — called when the knowledge base changes. */
async function clearAnswerCache() {
  try {
    await pool.query("DELETE FROM answer_cache");
  } catch (err) {
    console.warn("Failed to clear answer cache:", err.message);
  }
}

module.exports = { findCachedAnswer, storeCachedAnswer, clearAnswerCache, isPersonalQuestion };
