require("dotenv").config();

const RERANK_SERVICE_URL = process.env.RERANK_SERVICE_URL || "http://localhost:8000/rerank";

/**
 * Reranks chunk objects (each needs a `chunk_text` field) by how relevant
 * a cross-encoder judges them to be to the query — more accurate than the
 * embedding similarity alone, since the cross-encoder looks at the query
 * and candidate together rather than comparing two separately-computed
 * vectors.
 *
 * On any failure (service down, timeout, bad response), falls back to
 * the original order rather than breaking the query — reranking is a
 * quality improvement, not a required step.
 *
 * @param {string} query
 * @param {object[]} chunks each with a chunk_text field
 * @param {number} topN how many to keep after reranking
 * @returns {Promise<object[]>}
 */
async function rerankChunks(query, chunks, topN = 5) {
  if (chunks.length === 0) return chunks;

  try {
    const res = await fetch(RERANK_SERVICE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query,
        candidates: chunks.map((c) => c.chunk_text),
      }),
    });

    if (!res.ok) {
      throw new Error(`Rerank service error (${res.status})`);
    }

    const data = await res.json();
    const scores = data.scores;

    const reranked = chunks
      .map((chunk, i) => ({ ...chunk, rerank_score: scores[i] }))
      .sort((a, b) => b.rerank_score - a.rerank_score);

    return reranked.slice(0, topN);
  } catch (err) {
    console.warn("Reranking failed, using original hybrid-search order:", err.message);
    return chunks.slice(0, topN);
  }
}

module.exports = { rerankChunks };