/**
 * Rebuild the search index for documents that are ALREADY in the database,
 * using the new lossless chunker + document headers.
 *
 * Run once, from the server/ folder, AFTER running db/migrations/015_document_content.sql
 * and AFTER restarting the embedding service:
 *
 *     node scripts/reindexChunks.js
 *
 * What it does
 *  1. Documents that have their full text saved (everything uploaded after the
 *     fix): chunks are rebuilt from scratch from the original text.
 *  2. Older documents (full text was never saved): the existing chunks are kept,
 *     but each one gets its document header and is re-embedded. Text that the
 *     OLD chunker already dropped cannot be recovered from the database —
 *     the script lists these documents so you can re-upload the originals.
 *  3. Clears the answer cache.
 */
require("dotenv").config();
const pool = require("../src/config/db");
const { chunkText, buildChunkHeader, HEADER_PREFIX } = require("../src/utils/chunker");
const { embedTexts, toVectorLiteral } = require("../src/services/embeddingService");

const BATCH = 32;

async function embedInBatches(texts) {
  const out = [];
  for (let i = 0; i < texts.length; i += BATCH) {
    out.push(...(await embedTexts(texts.slice(i, i + BATCH))));
  }
  return out;
}

async function main() {
  const docs = (
    await pool.query(
      `SELECT id, title, doc_type, department, session, year_semester, content FROM documents ORDER BY id`
    )
  ).rows;

  console.log(`Found ${docs.length} documents.`);
  const legacy = [];
  let rebuilt = 0;
  let reheadered = 0;

  for (const d of docs) {
    const header = buildChunkHeader({
      title: d.title,
      docType: d.doc_type,
      department: d.department,
      session: d.session,
      yearSemester: d.year_semester,
    });

    if (d.content && d.content.trim()) {
      // --- 1. full text available: rebuild properly ---
      const chunks = chunkText(d.content).map((c) => `${header}\n${c}`);
      if (chunks.length === 0) continue;
      const embeddings = await embedInBatches(chunks);
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("DELETE FROM document_chunks WHERE document_id = $1", [d.id]);
        for (let i = 0; i < chunks.length; i++) {
          await client.query(
            `INSERT INTO document_chunks (document_id, chunk_text, embedding) VALUES ($1, $2, $3::vector)`,
            [d.id, chunks[i], toVectorLiteral(embeddings[i])]
          );
        }
        await client.query("COMMIT");
        rebuilt++;
        console.log(`  rebuilt   #${d.id} "${d.title}" -> ${chunks.length} chunks`);
      } catch (err) {
        await client.query("ROLLBACK");
        console.error(`  FAILED    #${d.id} "${d.title}": ${err.message}`);
      } finally {
        client.release();
      }
    } else {
      // --- 2. legacy document: keep chunks, add header, re-embed ---
      const rows = (
        await pool.query(
          `SELECT id, chunk_text FROM document_chunks WHERE document_id = $1 ORDER BY id`,
          [d.id]
        )
      ).rows;
      legacy.push(d);
      const todo = rows.filter((r) => !r.chunk_text.startsWith(HEADER_PREFIX));
      if (todo.length === 0) continue;
      const texts = todo.map((r) => `${header}\n${r.chunk_text}`);
      const embeddings = await embedInBatches(texts);
      for (let i = 0; i < todo.length; i++) {
        await pool.query(`UPDATE document_chunks SET chunk_text = $1, embedding = $2::vector WHERE id = $3`, [
          texts[i],
          toVectorLiteral(embeddings[i]),
          todo[i].id,
        ]);
      }
      reheadered++;
      console.log(`  re-headed #${d.id} "${d.title}" -> ${todo.length} chunks`);
    }
  }

  await pool.query("DELETE FROM answer_cache");
  console.log(`\nDone. Rebuilt from full text: ${rebuilt}. Re-headed legacy documents: ${reheadered}. Answer cache cleared.`);

  if (legacy.length) {
    console.log(
      `\nThese ${legacy.length} older documents have no saved full text. If any of them lost text under the old chunker\n` +
        `(especially notices whose last sentence had no final full stop), delete and re-upload the original file:`
    );
    for (const d of legacy) console.log(`  #${d.id}  ${d.title}`);
  }
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
