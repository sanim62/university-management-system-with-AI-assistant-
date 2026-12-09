import { useEffect, useState } from "react";
import { api } from "../../api/client";
import { useDepartmentChoice } from "./shared";

import { useFlash } from "../../ToastContext";
/**
 * Department admin: promote a teacher to Advisor, then place students under them by
 * department + batch + roll. An advisor can then look up those students.
 */
export default function AdvisorsPage() {
  const { department, setDepartment, departments, locked } = useDepartmentChoice();
  const [data, setData] = useState(null);
  const [pick, setPick] = useState("");
  const [open, setOpen] = useState(null); // advisor whose students are shown
  const [advisees, setAdvisees] = useState([]);
  const [session, setSession] = useState("");
  const [rolls, setRolls] = useState("");
  const [results, setResults] = useState(null);
  const [message, setMessage] = useFlash("success");
  const [error, setError] = useFlash("error");

  async function load(dep = department) {
    if (!dep) return;
    setData(await api.advisorOverview(dep));
  }

  useEffect(() => {
    setData(null);
    setOpen(null);
    setError("");
    load().catch((err) => setError(err.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [department]);

  async function run(action) {
    setError("");
    setMessage("");
    try {
      const result = await action();
      if (result?.message) setMessage(result.message);
      await load();
      if (open) setAdvisees(await api.advisorAdvisees(open.userId).catch(() => []));
      return result;
    } catch (err) {
      setError(err.message);
    }
  }

  async function showAdvisees(advisor) {
    setOpen(advisor);
    setResults(null);
    setAdvisees(await api.advisorAdvisees(advisor.userId).catch(() => []));
  }

  async function handleAssign(e) {
    e.preventDefault();
    const result = await run(() => api.assignAdvisees({ advisorUserId: open.userId, department, session, rolls }));
    if (result) {
      setResults(result.results);
      setMessage(`${result.assignedCount} student(s) placed under ${open.name}.`);
      setRolls("");
    }
  }

  return (
    <section>
      <h3>Advisors</h3>
      <p className="hint">
        Promote a teacher to advisor, then place students under them by department, batch and roll. The advisor can search their own
        students by roll and see name, roll, current CGPA, batch, term and status.
      </p>

      <label>
        Department
        <select value={department} onChange={(e) => setDepartment(e.target.value)} disabled={Boolean(locked)}>
          <option value="">Select department</option>
          {departments.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
      </label>


      {data && (
        <>
          <div className="subsection">
            <h4>Make a teacher an advisor</h4>
            <div className="admin-row" style={{ gap: "var(--sp-3)", flexWrap: "wrap", alignItems: "center" }}>
              <select value={pick} onChange={(e) => setPick(e.target.value)}>
                <option value="">Select teacher</option>
                {data.candidates.map((c) => (
                  <option key={c.userId} value={c.userId}>{c.name}{c.position ? ` — ${c.position}` : ""}</option>
                ))}
              </select>
              <button type="button" disabled={!pick} onClick={() => run(async () => { const r = await api.promoteAdvisor(Number(pick)); setPick(""); return r; })}>
                Promote to advisor
              </button>
            </div>
          </div>

          <div className="subsection">
            <h4>Advisors of {department}</h4>
            {data.advisors.length === 0 && <p className="hint">No advisor yet.</p>}
            <table>
              <tbody>
                {data.advisors.map((a) => (
                  <tr key={a.id}>
                    <td><strong>{a.name}</strong> <span className="hint">{a.position}</span></td>
                    <td>{a.adviseeCount} student(s)</td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      <button type="button" onClick={() => showAdvisees(a)}>Students</button>{" "}
                      <button type="button" className="danger" onClick={() => {
                        if (window.confirm(`Remove ${a.name} as advisor? Their ${a.adviseeCount} student(s) will have no advisor.`)) run(() => api.demoteAdvisor(a.id));
                      }}>Remove</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {open && (
            <div className="subsection">
              <h4>Students under {open.name}</h4>
              <form onSubmit={handleAssign}>
                <label>
                  Batch (session, e.g. 2022)
                  <input value={session} onChange={(e) => setSession(e.target.value)} required />
                </label>
                <label>
                  Roll numbers (several allowed, separated by spaces, commas or new lines)
                  <textarea value={rolls} onChange={(e) => setRolls(e.target.value)} required />
                </label>
                <button type="submit">Place under {open.name}</button>
              </form>

              {results && (
                <ul className="notification-list">
                  {results.map((r) => (
                    <li key={r.roll}>
                      <strong>{r.roll}</strong> {r.name && `· ${r.name}`} — <span className={r.ok ? "success" : "error"}>{r.message}</span>
                    </li>
                  ))}
                </ul>
              )}

              {advisees.length === 0 ? <p className="hint">No students yet.</p> : (
                <div style={{ overflowX: "auto" }}>
                  <table>
                    <thead><tr><th>Roll</th><th>Name</th><th>Batch</th><th>Term</th><th>Status</th><th>CGPA</th><th></th></tr></thead>
                    <tbody>
                      {advisees.map((s) => (
                        <tr key={s.userId}>
                          <td>{s.roll}</td><td>{s.name}</td><td>{s.batch}</td><td>{s.term}</td><td>{s.status}</td>
                          <td>{s.cgpa ?? "—"}</td>
                          <td><button type="button" className="secondary" onClick={() => run(() => api.unassignAdvisee(s.userId))}>Remove</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
