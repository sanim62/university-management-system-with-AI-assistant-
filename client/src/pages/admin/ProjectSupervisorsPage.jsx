import { useEffect, useState } from "react";
import { api } from "../../api/client";
import { TERM_CODES, useDepartmentChoice } from "./shared";

import { useFlash } from "../../ToastContext";
const KIND_LABEL = { sdp: "System Development Project", thesis: "Thesis" };

/** Department admin: promote teachers to supervisor (thesis / system development project) and set the project terms. */
export default function ProjectSupervisorsPage() {
  const { department, setDepartment, departments, locked } = useDepartmentChoice();
  const [data, setData] = useState(null);
  const [pick, setPick] = useState("");
  const [kind, setKind] = useState("sdp");
  const [terms, setTerms] = useState(null);
  const [message, setMessage] = useFlash("success");
  const [error, setError] = useFlash("error");

  async function load() {
    if (!department) return;
    const [sup, set] = await Promise.all([api.projectSupervisors(department), api.projectSettings(department)]);
    setData(sup);
    setTerms({ sdpTerm: set.sdpTerm, thesisPart1Term: set.thesisPart1Term, thesisPart2Term: set.thesisPart2Term });
  }

  useEffect(() => {
    setData(null);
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
    } catch (err) {
      setError(err.message);
    }
  }

  const termSelect = (key, label) => (
    <label>
      {label}
      <select value={terms[key]} onChange={(e) => setTerms((t) => ({ ...t, [key]: e.target.value }))}>
        {TERM_CODES.map((t) => <option key={t} value={t}>{t}</option>)}
      </select>
    </label>
  );

  return (
    <section>
      <h3>Project Supervisors</h3>
      <p className="hint">
        Any teacher can be a supervisor. Promote them here first; only then can you place students under them. A teacher can be a
        supervisor of both kinds.
      </p>
      <label>
        Department
        <select value={department} onChange={(e) => setDepartment(e.target.value)} disabled={Boolean(locked)}>
          <option value="">Select department</option>
          {departments.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
      </label>

      {data && terms && (
        <>
          <div className="subsection">
            <h4>Promote a teacher</h4>
            <div className="admin-row" style={{ gap: "var(--sp-3)", flexWrap: "wrap", alignItems: "center" }}>
              <select value={pick} onChange={(e) => setPick(e.target.value)}>
                <option value="">Select teacher</option>
                {data.teachers.map((t) => <option key={t.userId} value={t.userId}>{t.name}{t.position ? ` — ${t.position}` : ""}</option>)}
              </select>
              <select value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="sdp">System Development Project supervisor</option>
                <option value="thesis">Thesis supervisor</option>
              </select>
              <button type="button" disabled={!pick} onClick={() => run(() => api.promoteSupervisor({ userId: Number(pick), kind }))}>Promote</button>
            </div>
          </div>

          <div className="subsection">
            <h4>Supervisors of {department}</h4>
            {data.supervisors.length === 0 && <p className="hint">No supervisor yet.</p>}
            <table>
              <tbody>
                {data.supervisors.map((s) => (
                  <tr key={s.id}>
                    <td><strong>{s.name}</strong> <span className="hint">{s.position}</span></td>
                    <td>{KIND_LABEL[s.kind]}</td>
                    <td>{s.projectCount} group(s)</td>
                    <td><button type="button" className="danger" onClick={() => run(() => api.demoteSupervisor(s.id))}>Remove</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="subsection">
            <h4>Terms the projects run in</h4>
            <p className="hint">Usually 3-2 for the system development project and 4-1 / 4-2 for the two parts of the thesis. Change them if your department runs them in other terms.</p>
            <form onSubmit={(e) => { e.preventDefault(); run(() => api.saveProjectSettings({ department, ...terms })); }}>
              {termSelect("sdpTerm", "System Development Project")}
              {termSelect("thesisPart1Term", "Thesis part 1")}
              {termSelect("thesisPart2Term", "Thesis part 2")}
              <button type="submit">Save terms</button>
            </form>
          </div>
        </>
      )}
    </section>
  );
}
