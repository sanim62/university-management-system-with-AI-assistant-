const express = require("express");
const pool = require("../config/db");
const { requireAuth, requireAdminLevel } = require("../middleware/auth");

const router = express.Router();

/**
 * GET /api/analytics/overview
 * Admin-only. Surfaces what's already being logged in query_logs so
 * admin can see how the RAG assistant is actually being used:
 *   - most-asked questions (grouped by normalized text)
 *   - the unanswered-query rate (confidence threshold fallbacks)
 *   - the cache hit rate (how much Gemini quota is being saved)
 *   - overall query volume and distinct users asking
 */
router.get("/overview", requireAuth, requireAdminLevel("main", "administrative"), async (req, res) => {
  try {
    const [totals, unanswered, cacheStats, mostAsked, recentLowConfidence] = await Promise.all([
      pool.query(
        `SELECT count(*) AS total_queries,
                count(DISTINCT user_id) AS distinct_users,
                avg(top_score) AS avg_top_score
         FROM query_logs`
      ),
      pool.query(
        `SELECT
           count(*) FILTER (WHERE was_answered = FALSE) AS unanswered_count,
           count(*) AS total_with_outcome
         FROM query_logs
         WHERE was_answered IS NOT NULL`
      ),
      pool.query(
        `SELECT
           count(*) FILTER (WHERE was_cached = TRUE) AS cached_count,
           count(*) AS total_queries
         FROM query_logs`
      ),
      pool.query(
        `SELECT lower(trim(query_text)) AS normalized_question,
                count(*) AS times_asked,
                count(DISTINCT user_id) AS distinct_students,
                max(query_text) AS example_phrasing
         FROM query_logs
         GROUP BY lower(trim(query_text))
         ORDER BY times_asked DESC
         LIMIT 15`
      ),
      pool.query(
        `SELECT query_text, top_score, created_at
         FROM query_logs
         WHERE was_answered = FALSE
         ORDER BY created_at DESC
         LIMIT 10`
      ),
    ]);

    const totalWithOutcome = Number(unanswered.rows[0].total_with_outcome) || 0;
    const unansweredCount = Number(unanswered.rows[0].unanswered_count) || 0;
    const unansweredRate = totalWithOutcome > 0 ? unansweredCount / totalWithOutcome : null;

    const totalForCache = Number(cacheStats.rows[0].total_queries) || 0;
    const cachedCount = Number(cacheStats.rows[0].cached_count) || 0;
    const cacheHitRate = totalForCache > 0 ? cachedCount / totalForCache : null;

    return res.json({
      totalQueries: Number(totals.rows[0].total_queries),
      distinctUsers: Number(totals.rows[0].distinct_users),
      avgTopScore: totals.rows[0].avg_top_score
        ? Number(Number(totals.rows[0].avg_top_score).toFixed(3))
        : null,
      unansweredRate: unansweredRate !== null ? Number(unansweredRate.toFixed(3)) : null,
      unansweredCount,
      totalWithOutcome,
      cacheHitRate: cacheHitRate !== null ? Number(cacheHitRate.toFixed(3)) : null,
      cachedCount,
      mostAskedQuestions: mostAsked.rows.map((r) => ({
        question: r.example_phrasing,
        timesAsked: Number(r.times_asked),
        distinctStudents: Number(r.distinct_students),
      })),
      recentUnanswered: recentLowConfidence.rows,
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load analytics overview" });
  }
});

module.exports = router;