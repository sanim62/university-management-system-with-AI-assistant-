/**
 * Search-box suggestions for the Equipment Finder (no vectors, no AI):
 * plain text matching over the equipment names that admins uploaded.
 *
 * Ranking, best first:
 *   1. the name starts with what was typed            "oscil"  -> "Oscilloscope"
 *   2. a word inside the name starts with it           "moist"  -> "Soil Moisture Sensor"
 *   3. every typed word starts some word in the name   "ph sen" -> "pH Sensor Analog Meter Kit"
 *   4. the typed text appears somewhere in the name
 *   5. small typos are forgiven                         "oscilosope" -> "Oscilloscope"
 */

const WORD_SPLIT = /[^a-z0-9\u0980-\u09FF]+/;

/** Prepares one equipment row for fast matching. */
function prepare(row) {
  const lname = String(row.name || "").toLowerCase();
  return { ...row, lname, words: lname.split(WORD_SPLIT).filter(Boolean) };
}

/** Edit distance between two short strings (insert / delete / replace = 1). */
function editDistance(a, b) {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return prev[b.length];
}

/** Score for one prepared item against the typed text (0 = no match). */
function scoreItem(query, tokens, item) {
  const { lname, words } = item;
  const lengthBonus = Math.max(0, 10 - (lname.length - query.length) * 0.1); // shorter names first

  if (lname.startsWith(query)) return 100 + lengthBonus;
  if (words.some((w) => w.startsWith(query))) return 80 + lengthBonus;
  if (tokens.length > 1 && tokens.every((t) => words.some((w) => w.startsWith(t)))) return 75 + lengthBonus;
  if (lname.includes(query)) return 60 + lengthBonus;

  // Typo tolerance: compare the typed word with the start of each name word.
  if (query.length >= 4) {
    const allowed = query.length <= 5 ? 1 : 2;
    let best = Infinity;
    for (const w of words) {
      best = Math.min(best, editDistance(query, w.slice(0, query.length)), editDistance(query, w));
    }
    if (best <= allowed) return 40 - best * 5 + lengthBonus;
  }
  return 0;
}

/**
 * @param {string} rawQuery what the person typed
 * @param {object[]} preparedRows rows from prepare()
 * @param {number} limit maximum suggestions
 */
function rankSuggestions(rawQuery, preparedRows, limit = 8) {
  const query = String(rawQuery || "").trim().toLowerCase().slice(0, 60);
  if (query.length < 2) return [];
  const tokens = query.split(/\s+/).filter(Boolean);

  return preparedRows
    .map((item) => ({ item, score: scoreItem(query, tokens, item) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.item.lname.localeCompare(b.item.lname))
    .slice(0, limit)
    .map(({ item }) => ({ name: item.name, category: item.category || null, labRoom: item.lab_room || null }));
}

module.exports = { prepare, rankSuggestions, editDistance };
