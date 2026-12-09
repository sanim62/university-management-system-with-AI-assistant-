/**
 * Turns a natural-language question into a safe OR-style Postgres tsquery
 * string ("fee | deadline | cse | 3220").
 *
 * Why: plainto_tsquery() requires EVERY word of the question to appear in one
 * chunk, which almost never happens, so the keyword half of the hybrid search
 * was effectively switched off. With OR, any chunk containing the important
 * words is found, and ts_rank scores chunks with more matches higher.
 *
 * Only [a-z0-9] tokens are ever emitted, so the result can never break
 * tsquery syntax.
 */
const STOPWORDS = new Set([
  "the","and","for","are","was","were","what","when","where","which","who","whom","whose","why","how",
  "can","could","would","should","will","shall","may","might","must","does","did","has","have","had",
  "this","that","these","those","there","here","with","from","into","about","any","all","some","each",
  "you","your","yours","our","ours","their","them","they","his","her","its","him","she","tell","give",
  "please","need","want","know","get","got","let","me","my","mine","i","am","is","be","been","being",
  "of","to","in","on","at","by","or","an","a","as","it","if","do","so","than","then","also","just",
  "kuet","university","student","students","information","details","detail","regarding","related",
]);

function extractTerms(...texts) {
  const seen = new Set();
  const terms = [];
  for (const text of texts) {
    if (!text) continue;
    const tokens = String(text).toLowerCase().match(/[a-z0-9]+/g) || [];
    for (const t of tokens) {
      const hasDigit = /\d/.test(t);
      if (STOPWORDS.has(t)) continue;
      if (!hasDigit && t.length < 3) continue; // drop tiny words
      if (hasDigit && t.length < 2) continue;  // drop lone single digits
      if (seen.has(t)) continue;
      seen.add(t);
      terms.push(t);
      if (terms.length >= 16) return terms;
    }
  }
  return terms;
}

// A tsquery that matches nothing — used when the question has no usable keywords.
const NO_MATCH_QUERY = "zzqxnomatchzz";

function buildTsQuery(...texts) {
  const terms = extractTerms(...texts);
  return terms.length ? terms.join(" | ") : NO_MATCH_QUERY;
}

module.exports = { extractTerms, buildTsQuery };
