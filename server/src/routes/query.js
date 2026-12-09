const express = require("express");
const pool = require("../config/db");
const { requireAuth } = require("../middleware/auth");
const { embedText, toVectorLiteral } = require("../services/embeddingService");
const { rewriteQuery, generateAnswer } = require("../services/geminiService");
const { rerankChunks } = require("../services/rerankService");
const { findCachedAnswer, storeCachedAnswer, isPersonalQuestion } = require("../services/cacheService");
const { buildTsQuery } = require("../utils/keywords");

const router = express.Router();

// Only to filter pure noise (nothing in the knowledge base resembles the
// question at all). It used to be 0.25, which rejected correct-but-modestly-
// scored chunks. From here on the LLM decides, with the sources in front of it.
const CONFIDENCE_THRESHOLD = Number(process.env.RAG_CONFIDENCE_THRESHOLD || 0.1);

// Wide candidate pool -> cross-encoder reranks all of it -> best chunks go to the LLM.
const CANDIDATE_POOL = 40;
const FINAL_CHUNKS = 8;        // chunks sent to the LLM on the first attempt
const NEIGHBOR_SEEDS = 3;      // top-N chunks also get their previous/next chunk
const MAX_CONTEXT_CHUNKS = 16; // hard cap after neighbor expansion
const RETRY_CHUNKS = 20;       // wider context used if the first answer says "not found"

const NO_INFO_RE = /don'?t have enough information/i;

/** Keep only the last few well-formed chat turns sent by the client. */
function cleanHistory(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((h) => h && (h.role === "user" || h.role === "assistant") && typeof h.content === "string" && h.content.trim())
    .slice(-6)
    .map((h) => ({ role: h.role, content: h.content.trim().slice(0, 500) }));
}

/**
 * Adds the previous/next chunk of the best chunks. Answers often sit across a
 * chunk boundary (a list continues, a date is in the next paragraph), so the
 * LLM should see the neighbours, not just the single best-scoring piece.
 * Neighbours belong to documents that already passed the visibility filter.
 */
async function expandWithNeighbors(ranked, limit) {
  const picked = ranked.slice(0, limit);
  const have = new Map(picked.map((c) => [c.id, c]));

  const seeds = picked.slice(0, NEIGHBOR_SEEDS);
  const wantedIds = new Set();
  for (const c of seeds) {
    if (!have.has(c.id - 1)) wantedIds.add(c.id - 1);
    if (!have.has(c.id + 1)) wantedIds.add(c.id + 1);
  }
  if (wantedIds.size > 0) {
    const docIds = [...new Set(seeds.map((c) => c.document_id))];
    const r = await pool.query(
      `SELECT dc.id, dc.document_id, dc.chunk_text,
              d.title AS document_title, d.doc_type, d.department, d.session,
              d.year_semester, d.role_visibility, d.department_only
       FROM document_chunks dc JOIN documents d ON d.id = dc.document_id
       WHERE dc.id = ANY($1::int[]) AND dc.document_id = ANY($2::int[])`,
      [[...wantedIds], docIds]
    );
    for (const row of r.rows) {
      if (!have.has(row.id) && have.size < MAX_CONTEXT_CHUNKS) {
        have.set(row.id, { ...row, combined_score: 0, is_neighbor: true });
      }
    }
  }

  // Present in reading order: documents by best rank, chunks in document order.
  const docOrder = new Map();
  for (const c of ranked) if (!docOrder.has(c.document_id)) docOrder.set(c.document_id, docOrder.size);
  return [...have.values()].sort(
    (a, b) => (docOrder.get(a.document_id) ?? 99) - (docOrder.get(b.document_id) ?? 99) || a.id - b.id
  );
}

/**
 * POST /api/query
 * body: { question, department?, history? }
 *
 * Pipeline: embed question -> cache check (only for non-personal, history-free
 * questions) -> query rewrite -> retrieval (semantic over BOTH the raw and the
 * rewritten question + OR-keyword search, one combined score) -> cross-encoder
 * rerank of the whole pool -> neighbor expansion -> Gemini generation -> if
 * Gemini still says "not found", retry once with a much wider context ->
 * cache -> answer + sources (sources come from retrieval metadata).
 */
router.post("/", requireAuth, async (req, res) => {
  const { question, department } = req.body;
  const recentHistory = cleanHistory(req.body.history);
  if (!question || typeof question !== "string") {
    return res.status(400).json({ error: "question is required" });
  }
  // Follow-ups and "my ..." questions depend on conversation / on who asks:
  // never answer them from, or save them to, the shared cache.
  const useCache = recentHistory.length === 0 && !isPersonalQuestion(question);

  try {
    // 1. Embed the RAW question (also the cache key).
    const rawEmbedding = await embedText(question);
    const rawVectorLiteral = toVectorLiteral(rawEmbedding);

    // 2. Cache check — same role + department only; numbers/codes must match.
    const cached = useCache ? await findCachedAnswer(rawVectorLiteral, req.user.role, department || null, question) : null;
    if (cached) {
      await logQuery(req.user.id, question, rawVectorLiteral, true, 1, true);
      return res.json({ answer: cached.answer, sources: cached.sources, cached: true });
    }

    // 3a. Query rewriting — best-effort.
    let searchQuery = question;
    try {
      searchQuery = await rewriteQuery(question, recentHistory);
    } catch (err) {
      console.warn("Query rewrite failed, using raw question:", err.message);
    }

    // 3b. Embed the rewritten query too (reuse the raw one if unchanged).
    const queryEmbedding = searchQuery === question ? rawEmbedding : await embedText(searchQuery);
    const vectorLiteral = toVectorLiteral(queryEmbedding);

    // 3c. Who is asking (current values from the DB — the JWT can be days old).
    const isStudent = req.user.role === "student";
    let viewer = { role: req.user.role };
    let viewerDepartment = null;
    if (isStudent) {
      const u = await pool.query("SELECT department, session, year_semester FROM users WHERE id = $1", [req.user.id]);
      const row = u.rows[0] || {};
      viewerDepartment = row.department || null;
      viewer = { role: "student", department: row.department, session: row.session, yearSemester: row.year_semester };
    }

    // 3d. Retrieval. ONE score = 0.6 * semantic + 0.4 * keyword.
    //   - semantic uses the closer of (rewritten question, raw question), so a
    //     bad rewrite can never hide a chunk the raw question would have found;
    //   - keyword uses an OR query built from both questions, so a chunk that
    //     contains the important words is found even if the embedding is weak;
    //   - a department filter keeps university-wide documents (department IS NULL).
    const tsQuery = buildTsQuery(question, searchQuery);
    const sql = `
      WITH ranked AS (
        SELECT dc.id, dc.document_id, dc.chunk_text,
               d.title AS document_title, d.doc_type, d.department,
               d.session, d.year_semester, d.role_visibility, d.department_only,
               LEAST(dc.embedding <=> $1::vector, dc.embedding <=> $7::vector) AS distance,
               ts_rank(dc.tsv, to_tsquery('english', $2)) AS keyword_rank
        FROM document_chunks dc
        JOIN documents d ON d.id = dc.document_id
        WHERE (d.role_visibility = 'all' OR d.role_visibility = $3)
          AND ($4::text IS NULL OR d.department IS NULL OR d.department = $4)
          AND (d.department_only = FALSE OR $5::boolean = FALSE OR d.department = $6::text)
      ),
      normalized AS (
        SELECT *,
          (1 - distance) AS semantic_score,
          CASE WHEN max(keyword_rank) OVER () = 0 THEN 0
               ELSE keyword_rank / max(keyword_rank) OVER ()
          END AS keyword_score
        FROM ranked
      )
      SELECT *, (semantic_score * 0.6 + keyword_score * 0.4) AS combined_score
      FROM normalized
      ORDER BY combined_score DESC
      LIMIT ${CANDIDATE_POOL};
    `;
    const result = await pool.query(sql, [
      vectorLiteral,
      tsQuery,
      req.user.role,
      department || null,
      isStudent,
      viewerDepartment,
      rawVectorLiteral,
    ]);
    const chunks = result.rows;

    // 3e. Nothing even remotely related -> don't waste a Gemini call.
    const topScore = chunks[0]?.combined_score ?? 0;
    if (chunks.length === 0 || topScore < CONFIDENCE_THRESHOLD) {
      await logQuery(req.user.id, question, rawVectorLiteral, false, topScore, false);
      return res.json({
        answer:
          "I don't have enough information in the knowledge base to answer that confidently. " +
          "Try rephrasing, or check with the relevant department directly.",
        sources: [],
        rewrittenQuery: searchQuery,
      });
    }

    // 3f. Rerank the WHOLE pool (cross-encoder), then build the LLM context.
    const reranked = await rerankChunks(searchQuery, chunks, chunks.length);
    const topChunks = await expandWithNeighbors(reranked, FINAL_CHUNKS);

    // 3g. Generation.
    let answer;
    let usedChunks = topChunks;
    try {
      answer = await generateAnswer(question, topChunks, { standaloneQuestion: searchQuery, viewer });

      // Safety net: relevant chunks exist but the model said "not found" ->
      // retry ONCE with a much wider context before giving up.
      if (NO_INFO_RE.test(answer) && reranked.length > FINAL_CHUNKS) {
        try {
          const wide = await expandWithNeighbors(reranked, RETRY_CHUNKS);
          const retry = await generateAnswer(question, wide, { standaloneQuestion: searchQuery, viewer });
          if (retry && !NO_INFO_RE.test(retry)) {
            answer = retry;
            usedChunks = wide;
          }
        } catch (retryErr) {
          console.warn("Wide-context retry failed:", retryErr.message);
        }
      }
    } catch (err) {
      console.error("Generation failed:", err.message);
      await logQuery(req.user.id, question, rawVectorLiteral, false, topScore, false);
      return res.status(503).json({
        error: "The AI service is busy or over its daily limit. Please try again in a few minutes.",
      });
    }

    const noInfo = NO_INFO_RE.test(answer);

    // 3h. Sources from retrieval metadata. Each document once, best relevance.
    //     (Neighbor chunks only support their parent document, so skip them here.)
    const bestByDoc = new Map();
    if (!noInfo) {
      for (const c of usedChunks.filter((x) => !x.is_neighbor)) {
        const relevance = Number(Number(c.combined_score).toFixed(2));
        const prev = bestByDoc.get(c.document_id);
        if (!prev || relevance > prev.relevance) {
          bestByDoc.set(c.document_id, { document: c.document_title, docType: c.doc_type, relevance });
        }
      }
    }
    const sources = [...bestByDoc.values()].sort((a, b) => b.relevance - a.relevance);

    // 3i. Cache — never "not found" answers, never department-only content,
    //     never personal / follow-up questions.
    if (useCache && !noInfo && !usedChunks.some((c) => c.department_only)) {
      await storeCachedAnswer(question, rawVectorLiteral, answer, sources, req.user.role, department || null);
    }

    await logQuery(req.user.id, question, rawVectorLiteral, !noInfo, topScore, false);

    return res.json({ answer, sources, rewrittenQuery: searchQuery, cached: false });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Query failed" });
  }
});

/**
 * Logs the query + its embedding + outcome (interest-based notifications and
 * the admin analytics dashboard).
 */
async function logQuery(userId, queryText, vectorLiteral, wasAnswered, topScore, wasCached) {
  try {
    await pool.query(
      `INSERT INTO query_logs (user_id, query_text, query_embedding, was_answered, top_score, was_cached)
       VALUES ($1, $2, $3::vector, $4, $5, $6)`,
      [userId, queryText, vectorLiteral, wasAnswered, topScore, wasCached]
    );
  } catch (err) {
    console.warn("Failed to log query:", err.message);
  }
}

module.exports = router;
