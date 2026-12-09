const pool = require("../config/db");

// If the best equipment match's relevance is below this, we treat the
// search as "not actually found" even though pgvector always returns
// something (it finds the nearest vector regardless of how unrelated it is).
const NOT_FOUND_RELEVANCE_THRESHOLD = 0.45;

// How similar a new search (or a newly added equipment item) needs to be to
// an existing demand entry to be treated as "the same thing", so different
// phrasings of the same request get grouped together instead of creating a
// new row every time.
const DEMAND_SIMILARITY_THRESHOLD = 0.7;

/**
 * Call this after an equipment search. Decides whether the search counts
 * as "not found" using NOT_FOUND_RELEVANCE_THRESHOLD, and if so, logs it
 * against a matching (or new) demand entry and notifies admin.
 *
 * @param {object} searchResults rows from the equipment search query (each needs .relevance)
 * @param {string} queryText the student's raw search text
 * @param {string} vectorLiteral pgvector literal of the query embedding
 * @param {number} userId
 */
async function recordSearchOutcome(searchResults, queryText, vectorLiteral, userId) {
  const topRelevance = searchResults[0]?.relevance ?? 0;
  const isUnmet = searchResults.length === 0 || topRelevance < NOT_FOUND_RELEVANCE_THRESHOLD;
  if (!isUnmet) return null;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // Look for an existing pending demand entry close enough to count as
    // "the same request".
    const existing = await client.query(
      `SELECT id, (1 - (embedding <=> $1::vector)) AS similarity
       FROM equipment_demand
       WHERE status = 'pending'
       ORDER BY embedding <=> $1::vector
       LIMIT 1`,
      [vectorLiteral]
    );

    let demandId;
    let isNewDemand = false;

    if (existing.rows.length > 0 && existing.rows[0].similarity >= DEMAND_SIMILARITY_THRESHOLD) {
      demandId = existing.rows[0].id;
    } else {
      const created = await client.query(
        `INSERT INTO equipment_demand (query_text, embedding) VALUES ($1, $2::vector) RETURNING id`,
        [queryText, vectorLiteral]
      );
      demandId = created.rows[0].id;
      isNewDemand = true;
    }

    // Record this student against the demand — ON CONFLICT means a repeat
    // search by the same student doesn't count twice.
    const searcherInsert = await client.query(
      `INSERT INTO equipment_demand_searchers (demand_id, user_id)
       VALUES ($1, $2)
       ON CONFLICT (demand_id, user_id) DO NOTHING
       RETURNING id`,
      [demandId, userId]
    );
    const isNewSearcher = searcherInsert.rows.length > 0;

    if (isNewSearcher && !isNewDemand) {
      await client.query(
        `UPDATE equipment_demand SET search_count = search_count + 1 WHERE id = $1`,
        [demandId]
      );
    }

    await client.query("COMMIT");

    // Notify admin only the first time this demand is created, or when a
    // NEW student adds to an existing one — not on repeat searches by the
    // same student, to avoid spamming admin with duplicates.
    if (isNewDemand || isNewSearcher) {
      const countResult = await pool.query(
        `SELECT search_count FROM equipment_demand WHERE id = $1`,
        [demandId]
      );
      const count = countResult.rows[0].search_count;
      await notifyAdmins(
        isNewDemand ? "New equipment request" : "Equipment request — more interest",
        `${count} student(s) have searched for "${queryText}", which isn't currently in any lab.`
      );
    }

    return { demandId, isNewDemand, isNewSearcher };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Call this after admin creates a new equipment record. Finds any pending
 * demand entries that match it, marks them fulfilled, and notifies every
 * student who'd searched for it.
 *
 * @param {number} equipmentId
 * @param {string} equipmentName
 * @param {string} labRoom
 * @param {string} vectorLiteral pgvector literal of the new equipment's embedding
 */
async function fulfillMatchingDemand(equipmentId, equipmentName, labRoom, vectorLiteral) {
  const matches = await pool.query(
    `SELECT id, query_text, (1 - (embedding <=> $1::vector)) AS similarity
     FROM equipment_demand
     WHERE status = 'pending'
       AND (1 - (embedding <=> $1::vector)) >= $2
     ORDER BY similarity DESC`,
    [vectorLiteral, DEMAND_SIMILARITY_THRESHOLD]
  );

  let notifiedCount = 0;

  for (const demand of matches.rows) {
    await pool.query(
      `UPDATE equipment_demand
       SET status = 'fulfilled', fulfilled_equipment_id = $1, fulfilled_at = now()
       WHERE id = $2`,
      [equipmentId, demand.id]
    );

    const searchers = await pool.query(
      `SELECT user_id FROM equipment_demand_searchers WHERE demand_id = $1`,
      [demand.id]
    );

    for (const s of searchers.rows) {
      await pool.query(
        `INSERT INTO notifications (user_id, title, body, kind)
         VALUES ($1, $2, $3, 'equipment')`,
        [
          s.user_id,
          "Equipment now available",
          `"${equipmentName}" is now available in ${labRoom} — you previously searched for this.`,
        ]
      );
      notifiedCount += 1;
    }
  }

  return { matchedDemands: matches.rows.length, notifiedCount };
}

async function notifyAdmins(title, body) {
  const admins = await pool.query(`SELECT id FROM users WHERE role = 'admin'`);
  for (const admin of admins.rows) {
    await pool.query(
      `INSERT INTO notifications (user_id, title, body, kind)
       VALUES ($1, $2, $3, 'equipment')`,
      [admin.id, title, body]
    );
  }
}

module.exports = { recordSearchOutcome, fulfillMatchingDemand };
