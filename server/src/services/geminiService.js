require("dotenv").config();

const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-1.5-flash";

// Supports one or more keys. Prefer GEMINI_API_KEYS="key1,key2" for a
// primary + fallback setup; GEMINI_API_KEY alone still works for a
// single key. Free-tier quotas apply per Google Cloud project, so a
// fallback key from a SEPARATE project gives real extra headroom, not
// just a second copy of the same limit.
const API_KEYS = (process.env.GEMINI_API_KEYS || process.env.GEMINI_API_KEY || "")
  .split(",")
  .map((k) => k.trim())
  .filter(Boolean);

function buildUrl(apiKey) {
  return `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${apiKey}`;
}

/** Builds the generateContent request body (optional system prompt + sampling settings). */
function buildRequestBody(prompt, { system, temperature, maxOutputTokens } = {}) {
  const body = { contents: [{ role: "user", parts: [{ text: prompt }] }] };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  const generationConfig = {};
  if (typeof temperature === "number") generationConfig.temperature = temperature;
  if (typeof maxOutputTokens === "number") generationConfig.maxOutputTokens = maxOutputTokens;
  if (Object.keys(generationConfig).length > 0) body.generationConfig = generationConfig;
  return body;
}

/**
 * Rewrite a possibly vague/conversational query into a clearer standalone
 * question, using recent conversation context if provided.
 */
async function rewriteQuery(rawQuery, recentHistory = []) {
  const historyText = recentHistory
    .map((h) => `${h.role}: ${h.content}`)
    .join("\n");

  const prompt = `You rewrite a user's latest question into a clear, standalone
question suitable for searching a university knowledge base. Use the
conversation history only to resolve pronouns or vague references
("it", "that", "the second one", "what about spring?"). Keep every
name, number, date, course code and department exactly as written, and
keep the question in the SAME language it was asked in. If the question
is already clear and standalone, return it unchanged. Do not answer the
question — only rewrite it. Return ONLY the rewritten question, nothing else.

Conversation history:
${historyText || "(none)"}

Latest question: "${rawQuery}"

Rewritten question:`;

  const text = await callGemini(prompt, { temperature: 0 });
  return text.trim().replace(/^["']|["']$/g, "");
}

/**
 * Generate a grounded answer from retrieved context chunks only.
 * The model is instructed NOT to invent facts and NOT to state sources
 * itself — citation is attached separately from retrieval metadata.
 *
 * @param {string} question the user's question as typed
 * @param {object[]} contextChunks retrieved chunks (chunk_text + document metadata)
 * @param {{standaloneQuestion?: string, viewer?: object}} [opts] the rewritten, self-contained
 *        version of the question, and who is asking (role/department/session/semester)
 */
async function generateAnswer(question, contextChunks, opts = {}) {
  const context = contextChunks
    .map((c, i) => {
      const meta = [c.document_title, c.doc_type, c.department, c.session, c.year_semester]
        .filter(Boolean)
        .join(" | ");
      return `[Source ${i + 1}: ${meta || "document"}]\n${c.chunk_text}`;
    })
    .join("\n\n");

  const today = new Date().toISOString().slice(0, 10);
  const standalone = opts.standaloneQuestion && opts.standaloneQuestion !== question
    ? `\n(Understood as: ${opts.standaloneQuestion})`
    : "";

  const system = `You are the official assistant of Khulna University of Engineering &
Technology (KUET). Answer using ONLY the sources provided in the user message.

Rules:
- Never invent facts. Copy dates, times, numbers, names, course codes, room
  numbers and fees EXACTLY as they appear in the sources.
- Reply in the same language as the question (English or Bangla).
- Be direct: start with the answer, then add only the details that help.
  Use short numbered steps ("1.", "2.") for procedures and "- " for lists.
- Write PLAIN TEXT only: no markdown symbols (no **bold**, no # headings, no tables).
- Combine information across sources when needed, in your own words.
- READ EVERY SOURCE before answering. The answer may be in any one of them, in
  the middle of a long source, or spread over two sources. Several sources can
  be parts of the same document (the header line of each source names it).
- The sources are authoritative. If a source contains the answer, you MUST give it.
- Use the "Asker" line (if present) to resolve words like "my", "our", "this
  semester"; prefer sources whose department/session/semester match the asker.
- If sources disagree, prefer the newest session/date and say that it is the latest.
- If the sources cover only PART of the question, answer that part and state
  clearly what is not mentioned. Only if the sources contain nothing useful, say:
  "I don't have enough information to answer that confidently."
- Do not mention "Source 1/2/3" or invent document names; source attribution
  is handled separately by the system.
- Today's date is ${today}; use it for words like "upcoming", "next" or "deadline passed".`;

  const v = opts.viewer;
  const asker = v
    ? `\nAsker: ${[v.role, v.department && `department ${v.department}`, v.session && `session ${v.session}`, v.yearSemester && `year-semester ${v.yearSemester}`].filter(Boolean).join(", ")}`
    : "";

  const prompt = `Sources:
${context || "(no relevant context found)"}
${asker}
Question: ${question}${standalone}

Answer:`;

  return callGemini(prompt, { system, temperature: 0.2, maxOutputTokens: 2048 });
}

/**
 * Low-level call to the Gemini generateContent endpoint, with automatic
 * fallback across API_KEYS on quota/availability errors (HTTP 429 or
 * 503). Other errors (e.g. 400 bad request) fail immediately, since
 * retrying with a different key wouldn't help.
 *
 * @param {string} prompt
 * @param {{system?: string, temperature?: number, maxOutputTokens?: number}} [options]
 */
async function callGemini(prompt, options = {}) {
  if (API_KEYS.length === 0) {
    throw new Error(
      "No Gemini API key configured (set GEMINI_API_KEY or GEMINI_API_KEYS in .env)"
    );
  }

  let lastErr;

  for (let i = 0; i < API_KEYS.length; i++) {
    const isLastKey = i === API_KEYS.length - 1;

    try {
      const res = await fetch(buildUrl(API_KEYS[i]), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildRequestBody(prompt, options)),
      });

      if (!res.ok) {
        const body = await res.text().catch(() => "");
        const retryable = res.status === 429 || res.status === 503;
        lastErr = new Error(`Gemini API error (${res.status}): ${body}`);

        if (retryable && !isLastKey) {
          console.warn(
            `Gemini key #${i + 1} failed (${res.status}), trying fallback key #${i + 2}...`
          );
          continue;
        }
        throw lastErr;
      }

      const data = await res.json();
      // Join every text part (skipping "thought" parts some models return).
      const parts = data?.candidates?.[0]?.content?.parts || [];
      const text = parts.filter((p) => p.text && !p.thought).map((p) => p.text).join("");
      if (!text) throw new Error("Gemini returned no text content");
      return text;
    } catch (err) {
      lastErr = err;
      if (!isLastKey) {
        console.warn(`Gemini key #${i + 1} failed (${err.message}), trying next key...`);
        continue;
      }
      throw lastErr;
    }
  }

  throw lastErr;
}

/**
 * One-shot structured extraction: turns a messy equipment list (PDF/DOCX
 * text, often with nested sub-items like "Soil/Water/pH Sensor" containing
 * several distinct sensor types) into individual, searchable equipment
 * records. Sub-bulleted items are expanded into separate entries, since
 * that's how a student would actually search ("pH sensor", not "Soil/
 * Water/pH Sensor Set").
 *
 * @param {string} rawText extracted document text
 * @returns {Promise<{name: string, category: string, quantity: number}[]>}
 */
async function extractEquipmentList(rawText) {
  const prompt = `You extract a structured list of lab equipment items from
messy source text (often a scanned/typed inventory sheet with nested
sub-items, inconsistent formatting, and quantities in parentheses).

Rules:
- If a line has sub-bullets (e.g. a heading like "Soil / Water / pH Sensor"
  containing several distinct sub-items such as "Liquid Level Sensor
  (10 Nos)", "pH Sensor Analog Meter Kit (5 Nos)"), output EACH sub-item
  as its own separate entry, using the sub-item's own name and quantity.
  Use the heading as the "category" for each of its sub-items.
- If a line has no sub-bullets (e.g. "Resistor, Nos, 1200"), output it as
  one entry. Use a reasonable general category (e.g. "Electronic
  Component", "Networking", "Computing").
- Parse the quantity as a plain integer. If a quantity is illegible/not
  given, use 1.
- Keep each "name" short and specific — this is what a student will
  search for (e.g. "pH Sensor Analog Meter Kit", not the whole heading).
- Skip section headers, page numbers, and notes that aren't actual items.

Return ONLY a JSON array, nothing else — no markdown fences, no
explanation. Each element: {"name": string, "category": string, "quantity": number}

Source text:
${rawText}

JSON array:`;

  const text = await callGemini(prompt, { temperature: 0 });

  // Strip markdown code fences if the model added them despite instructions.
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "");

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    throw new Error(`Could not parse equipment list from Gemini response: ${err.message}`);
  }

  if (!Array.isArray(parsed)) {
    throw new Error("Expected a JSON array of equipment items");
  }

  return parsed
    .filter((item) => item && typeof item.name === "string" && item.name.trim())
    .map((item) => ({
      name: item.name.trim(),
      category: typeof item.category === "string" ? item.category.trim() : "General",
      quantity: Number.isFinite(Number(item.quantity)) ? Math.max(1, Math.round(Number(item.quantity))) : 1,
    }));
}

module.exports = { rewriteQuery, generateAnswer, callGemini, extractEquipmentList };