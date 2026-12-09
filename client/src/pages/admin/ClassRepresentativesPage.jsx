import { useState } from "react";
import { api } from "../../api/client";
import { TERM_CODES, useAllDepartments } from "./shared";

import { useFlash } from "../../ToastContext";
/**
 * Department admin: promote the students a class has chosen as CR / ACR, and return them
 * to normal students at the end of the term. A class with no sections has one CR and one ACR;
 * a class with sections A and B has a CR and an ACR in each.
 */
export default function ClassRepresentativesPage() {
  const departments = useAllDepartments();
  const [department, setDepartment] = useState("");
  const [session, setSession] = useState("");
  const [term, setTerm] = useState("1-1");
  const [batch, setBatch] = useState(null);
  const [rolls, setRolls] = useState({}); // "<section>|<position>" -> roll typed into that seat
  const [message, setMessage] = useFlash("success");
  const [error, setError] = useFlash("error");
  const [loading, setLoading] = useState(false);

  const loaded = batch && batch.department === department;

  async function load(next = { department, session, term }) {
    setError("");
    const data = await api.classRepBatch(next);
    setBatch(data);
    return data;
  }

  async function handleLoad(e) {
    e.preventDefault();
    setMessage("");
    setLoading(true);
    try {
      await load();
    } catch (err) {
      setBatch(null);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function run(action) {
    setError("");
    setMessage("");
    try {
      const result = await action();
      setMessage(result.message);
      await load(batch);
    } catch (err) {
      setError(err.message);
    }
  }

  const promote = (section, position) =>
    run(async () => {
      const key = `${section || ""}|${position}`;
      const result = await api.promoteClassRep({ roll: (rolls[key] || "").trim(), department: batch.department, position });
      setRolls((r) => ({ ...r, [key]: "" }));
      return result;
    });

  const demote = (id) => run(() => api.demoteClassRep(id));

  function demoteAll() {
    if (!window.confirm("Return every CR and ACR of this class to normal students? Do this at the end of the term.")) return;
    run(() => api.demoteClassRepBatch({ department: batch.department, session: batch.session, term: batch.term }));
  }

  function renderSeat(section, position, holder) {
    const key = `${section || ""}|${position}`;
    return (
      <div className="admin-row" style={{ alignItems: "center", gap: "var(--sp-3)", flexWrap: "wrap" }}>
        <strong style={{ minWidth: 44 }}>{position}</strong>
        {holder ? (
          <>
            <span>
              {holder.name} <span className="hint">· roll {holder.roll}</span>
            </span>
            <button type="button" className="danger" onClick={() => demote(holder.assignmentId)}>
              Demote
            </button>
          </>
        ) : (
          <>
            <span className="hint">Vacant</span>
            <input
              style={{ maxWidth: 190 }}
              placeholder="Student roll"
              value={rolls[key] || ""}
              onChange={(e) => setRolls((r) => ({ ...r, [key]: e.target.value }))}
            />
            <button type="button" disabled={!(rolls[key] || "").trim()} onClick={() => promote(section, position)}>
              Promote as {position}
            </button>
          </>
        )}
      </div>
    );
  }

  return (
    <section>
      <h3>Class Representatives (CR / ACR)</h3>
      <p className="hint">
        After a class has chosen its CR and ACR, enter their roll numbers here. A class without sections has one CR and one ACR;
        a class with sections A and B has its own CR and ACR in each section. The students must already have registered. At the end
        of the term, demote them — or just promote the batch to the next term and the roles end automatically.
      </p>

      <form onSubmit={handleLoad}>
        <label>
          Department
          <select value={department} onChange={(e) => setDepartment(e.target.value)} required>
            <option value="">Select department</option>
            {departments.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
        <label>
          Session (admission batch, e.g. 2022)
          <input value={session} onChange={(e) => setSession(e.target.value)} required />
        </label>
        <label>
          Current term
          <select value={term} onChange={(e) => setTerm(e.target.value)}>
            {TERM_CODES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={loading} aria-busy={loading}>
          {loading ? "Loading..." : "Show this class"}
        </button>
      </form>


      {loaded && batch.studentCount === 0 && (
        <p className="hint warning">No active students found for this department, session and term. Check the values above.</p>
      )}

      {loaded && batch.unsectionedCount > 0 && batch.groups.some((g) => g.section) && (
        <p className="hint warning">
          {batch.unsectionedCount} active student(s) in this class have no section. They can't be made CR / ACR until a section is set
          (Edit Student).
        </p>
      )}

      {loaded &&
        batch.groups.map((g) => (
          <div key={g.section || "none"} className="subsection">
            <h4>
              {g.section ? `Section ${g.section}` : "Whole class (no sections)"}{" "}
              <span className="hint">· {g.studentCount} students</span>
            </h4>
            {renderSeat(g.section, "CR", g.cr)}
            {renderSeat(g.section, "ACR", g.acr)}
          </div>
        ))}

      {loaded && batch.lapsed.length > 0 && (
        <div className="subsection">
          <h4>No longer in this class</h4>
          <p className="hint">These holders were moved to another section or term, or marked inactive. Their seat counts as vacant; clear them to tidy up.</p>
          {batch.lapsed.map((h) => (
            <div key={h.assignmentId} className="admin-row" style={{ alignItems: "center", gap: "var(--sp-3)", flexWrap: "wrap" }}>
              <strong>{h.position}</strong>
              <span>
                {h.name} <span className="hint">· roll {h.roll}</span>
              </span>
              <button type="button" className="secondary" onClick={() => demote(h.assignmentId)}>
                Clear
              </button>
            </div>
          ))}
        </div>
      )}

      {loaded && batch.groups.some((g) => g.cr || g.acr) && (
        <div className="subsection">
          <button type="button" className="danger" onClick={demoteAll}>
            End of term: demote all CR / ACR of this class
          </button>
        </div>
      )}
    </section>
  );
}
