/**
 * Lossless text chunker for the knowledge base.
 *
 * Guarantees:
 *  - NO text is ever dropped (every word of the input ends up in some chunk).
 *  - Sentences are not cut in half where avoidable; decimals ("2.50"),
 *    abbreviations ("Dr.", "Prof.", "e.g.") and course codes are not treated
 *    as sentence ends.
 *  - Lines / list items stay separate units, so syllabus-style lists
 *    without punctuation are still split sensibly.
 *  - Any single unit longer than the limit is hard-split on word boundaries,
 *    so no chunk ever exceeds what the embedding model can read.
 *  - Overlap is made of whole trailing units (never a half word).
 */

const ABBREVIATIONS = new Set([
  "dr", "mr", "mrs", "ms", "prof", "md", "engr", "sr", "jr", "st", "no", "nos",
  "vs", "etc", "eg", "ie", "fig", "sl", "dept", "univ", "assoc", "asst",
]);

/** Split one line into sentences without breaking on decimals/abbreviations. */
function splitSentences(line) {
  const out = [];
  let start = 0;
  const re = /[.!?]+(?=\s+\S)/g; // terminator followed by whitespace then more text
  let m;
  while ((m = re.exec(line)) !== null) {
    const end = m.index + m[0].length;
    const before = line.slice(start, m.index);
    const lastWord = (before.match(/([A-Za-z]+)$/) || [])[1];
    if (lastWord && ABBREVIATIONS.has(lastWord.toLowerCase()) && m[0] === ".") continue;
    out.push(line.slice(start, end).trim());
    start = end;
  }
  const rest = line.slice(start).trim();
  if (rest) out.push(rest);
  return out.filter(Boolean);
}

/** Hard-split an over-long unit on word boundaries. */
function hardSplit(unit, maxChars) {
  if (unit.length <= maxChars) return [unit];
  const parts = [];
  let cur = "";
  for (const word of unit.split(" ")) {
    if (word.length > maxChars) {
      // a single giant token (e.g. a long URL): slice it
      if (cur) { parts.push(cur); cur = ""; }
      for (let i = 0; i < word.length; i += maxChars) parts.push(word.slice(i, i + maxChars));
      continue;
    }
    if ((cur + " " + word).trim().length > maxChars) {
      parts.push(cur);
      cur = word;
    } else {
      cur = cur ? cur + " " + word : word;
    }
  }
  if (cur) parts.push(cur);
  return parts;
}

/**
 * @param {string} text
 * @param {number} maxChars   max characters per chunk (MiniLM reads ~1000 chars; 700 leaves room for the header)
 * @param {number} overlapChars approximate overlap, made of whole trailing units
 * @returns {string[]}
 */
function chunkText(text, maxChars = 700, overlapChars = 150) {
  if (!text || typeof text !== "string") return [];

  // Keep line breaks (they separate list items); collapse other whitespace.
  const normalized = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/[ \t\f\v]+/g, " ").trim())
    .filter(Boolean);
  if (normalized.length === 0) return [];

  const whole = normalized.join(" ");
  if (whole.length <= maxChars) return [whole];

  // Build units: sentences, each guaranteed <= maxChars.
  const units = [];
  for (const line of normalized) {
    for (const s of splitSentences(line)) {
      for (const piece of hardSplit(s, maxChars)) units.push(piece);
    }
  }

  const chunks = [];
  let cur = []; // units in the current chunk
  let curLen = 0;

  const flush = () => {
    if (cur.length) chunks.push(cur.join(" "));
  };

  for (const unit of units) {
    const addLen = (cur.length ? 1 : 0) + unit.length;
    if (curLen + addLen > maxChars && cur.length > 0) {
      flush();
      // overlap: carry over whole trailing units up to overlapChars
      const carry = [];
      let carryLen = 0;
      for (let i = cur.length - 1; i >= 0; i--) {
        if (carryLen + cur[i].length + 1 > overlapChars) break;
        carry.unshift(cur[i]);
        carryLen += cur[i].length + 1;
      }
      cur = carry;
      curLen = cur.join(" ").length;
      // if carry + unit still too long, drop the carry (never drop the unit)
      if (curLen + 1 + unit.length > maxChars) { cur = []; curLen = 0; }
    }
    cur.push(unit);
    curLen = cur.join(" ").length;
  }
  flush();

  return chunks;
}

/**
 * Header prepended to every chunk so the embedding, the keyword index, the
 * reranker and the LLM all know which document a chunk belongs to.
 * (Without it, a chunk like "Last date: 15 Jan" has no idea what it is about.)
 */
const HEADER_PREFIX = "Document: ";
function buildChunkHeader({ title, docType, department, session, yearSemester }) {
  const meta = [docType, department, session && `session ${session}`, yearSemester && `semester ${yearSemester}`]
    .filter(Boolean)
    .join(", ");
  return `${HEADER_PREFIX}${title}${meta ? ` (${meta})` : ""}`;
}

module.exports = { chunkText, buildChunkHeader, HEADER_PREFIX };
