require("dotenv").config();

const EMBEDDING_SERVICE_URL = process.env.EMBEDDING_SERVICE_URL || "http://localhost:8000/embed";

/**
 * Get embeddings for one or more texts from the Python
 * Sentence-Transformers microservice (all-MiniLM-L6-v2, 384 dims).
 * @param {string[]} texts
 * @returns {Promise<number[][]>}
 */
async function embedTexts(texts) {
  if (!Array.isArray(texts) || texts.length === 0) return [];

  const res = await fetch(EMBEDDING_SERVICE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ texts }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Embedding service error (${res.status}): ${body}`);
  }

  const data = await res.json();
  return data.embeddings;
}

/** Convenience for embedding a single string. */
async function embedText(text) {
  const [embedding] = await embedTexts([text]);
  return embedding;
}

/** Format a JS number array as a pgvector literal, e.g. '[0.1,0.2,...]'. */
function toVectorLiteral(embedding) {
  return `[${embedding.join(",")}]`;
}

module.exports = { embedTexts, embedText, toVectorLiteral };
