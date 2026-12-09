const pool = require("../config/db");

const INTEREST_SIMILARITY_THRESHOLD = 0.55;
const MIN_QUERIES_FOR_SIGNAL = 3; // avoid acting on a single stray query

/**
 * Compares a newly published item's embedding against each user's
 * recent query embeddings. A user is notified if any of their recent
 * queries are similar enough to the new content AND they've made
 * enough queries to have a reliable signal (see MIN_QUERIES_FOR_SIGNAL).
 *
 * @param {string} vectorLiteral pgvector literal of the new content, e.g. an
 *   averaged chunk embedding
 * @param {string} title
 * @param {string} body
 * @param {number|null} sourceDocumentId
 * @param {number[]} excludeUserIds users already notified via metadata match
 */
async function notifyInterestedUsers(vectorLiteral, title, body, sourceDocumentId, excludeUserIds = []) {
  const excludeClause = excludeUserIds.length
    ? `AND ql.user_id NOT IN (${excludeUserIds.map((_, i) => `$${i + 3}`).join(",")})`
    : "";

  // Threshold is bound as the parameter right after the vector, the
  // min-query-count, and however many excluded user ids are passed.
  const thresholdParamIndex = 3 + excludeUserIds.length;

  const finalSql = `
    WITH user_query_counts AS (
      SELECT user_id, count(*) AS n
      FROM query_logs
      GROUP BY user_id
      HAVING count(*) >= $2
    ),
    best_match AS (
      SELECT ql.user_id, MIN(ql.query_embedding <=> $1::vector) AS best_distance
      FROM query_logs ql
      JOIN user_query_counts uqc ON uqc.user_id = ql.user_id
      WHERE 1=1 ${excludeClause}
      GROUP BY ql.user_id
    )
    SELECT user_id, (1 - best_distance) AS similarity
    FROM best_match
    WHERE (1 - best_distance) >= $${thresholdParamIndex}
  `;

  const params = [
    vectorLiteral,
    MIN_QUERIES_FOR_SIGNAL,
    ...excludeUserIds,
    INTEREST_SIMILARITY_THRESHOLD,
  ];

  const result = await pool.query(finalSql, params);

  for (const row of result.rows) {
    await pool.query(
      `INSERT INTO notifications (user_id, title, body, kind, source_document_id)
       VALUES ($1, $2, $3, 'interest', $4)`,
      [row.user_id, title, body, sourceDocumentId]
    );
  }

  return result.rows.length;
}

module.exports = { notifyInterestedUsers };