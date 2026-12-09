import { useState } from "react";
import { api } from "../../api/client";
import { useDepartmentChoice } from "./shared";

import { useFlash } from "../../ToastContext";
const KIND_LABEL = { sdp: "System Development Project", thesis: "Thesis" };
const EMPTY = { rolls: "", supervisorId: "", title: "", keyPoints: "", domains: "", submissionId: null };

/**
 * Department admin: put students under a supervisor. Pick the department, batch and kind, then
 * place each group — from a student's answer to the form (one click fills everything in) or by
 * typing the rolls. A system development project group is two students; a thesis is one.
 */
export default function ProjectGroupsPage() {
  const { department, setDepartment, departments, locked } = useDepartmentChoice();
  const [session, setSession] = useState("");
  const [kind, setKind] = useState("sdp");
  const [loaded, setLoaded] = useState(null); // { supervisors, projects, pending }
  const [form, setForm] = useState(EMPTY);
  const [newSupervisor, setNewSupervisor] = useState({});
  const [message, setMessage] = useFlash("success");
  const [error, setError] = useFlash("error");
  const [loading, setLoading] = useState(false);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  async function load() {
    setError("");
    const [sup, projects, forms] = await Promise.all([
      api.projectSupervisors(department),
      api.adminProjects({ department, session, kind }),
      api.projectForms({ department, session, kind }),
    ]);
    const batches = await Promise.all(forms.map((f) => api.formSubmissions(f.id)));
    const pending = batches.flatMap((b) => b.submissions.filter((s) => !s.projectId).map((s) => ({ ...s, formTitle: b.form.title })));
    setLoaded({ supervisors: sup.supervisors.filter((s) => s.kind === kind), projects, pending, department, session, kind });
  }

  async function handleLoad(e) {
    e.preventDefault();
    setMessage("");
    setLoading(true);
    try {
      await load();
    } catch (err) {
      setLoaded(null);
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
      if (result?.message) setMessage(result.message);
      await load();
      return result;
    } catch (err) {
      setError(err.message);
    }
  }

  function useAnswer(s) {
    setForm({
      rolls: [s.roll, s.partnerRoll].filter(Boolean).join(", "),
      supervisorId: "",
      title: s.title,
      keyPoints: s.keyPoints,
      domains: s.domains.join(", "),
      submissionId: s.id,
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function handleCreate(e) {
    e.preventDefault();
    const result = await run(() =>
      api.createProject({
        kind: loaded.kind,
        department: loaded.department,
        session: loaded.session,
        rolls: form.rolls,
        supervisorId: Number(form.supervisorId),
        title: form.title,
        keyPoints: form.keyPoints,
        domains: form.domains.split(",").map((d) => d.trim()).filter(Boolean),
        submissionId: form.submissionId,
      })
    );
    if (result) setForm(EMPTY);
  }

  return (
    <section>
      <h3>Project Groups</h3>
      <p className="hint">
        Place students under a supervisor. Choose the department, batch and kind first. Only teachers you promoted in
        <strong> Project Supervisors</strong> appear in the list.
      </p>

      <form onSubmit={handleLoad}>
        <label>
          Department
          <select value={department} onChange={(e) => setDepartment(e.target.value)} disabled={Boolean(locked)} required>
            <option value="">Select department</option>
            {departments.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </label>
        <label>
          Batch (session, e.g. 2022)
          <input value={session} onChange={(e) => setSession(e.target.value)} required />
        </label>
        <label>
          Kind
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="sdp">System Development Project (group of 2)</option>
            <option value="thesis">Thesis (one student)</option>
          </select>
        </label>
        <button type="submit" disabled={loading} aria-busy={loading}>{loading ? "Loading..." : "Show this batch"}</button>
      </form>


      {loaded && (
        <>
          {loaded.supervisors.length === 0 && (
            <p className="hint warning">No {KIND_LABEL[loaded.kind]} supervisor yet. Promote a teacher in Project Supervisors first.</p>
          )}

          {loaded.pending.length > 0 && (
            <div className="subsection">
              <h4>Answers waiting to be placed ({loaded.pending.length})</h4>
              <div style={{ overflowX: "auto" }}>
                <table>
                  <thead><tr><th>Roll</th><th>Name</th><th>Title</th><th>Domains</th><th>Partner</th><th></th></tr></thead>
                  <tbody>
                    {loaded.pending.map((s) => (
                      <tr key={s.id}>
                        <td>{s.roll}</td><td>{s.studentName}</td><td>{s.title}</td><td>{s.domains.join(", ")}</td><td>{s.partnerRoll || "—"}</td>
                        <td><button type="button" onClick={() => useAnswer(s)}>Place</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="subsection">
            <h4>{form.submissionId ? "Place this group" : `New ${KIND_LABEL[loaded.kind]} ${loaded.kind === "sdp" ? "group" : "project"}`}</h4>
            <form onSubmit={handleCreate}>
              <label>
                {loaded.kind === "sdp" ? "Roll numbers of the two students" : "Roll number of the student"}
                <input value={form.rolls} onChange={set("rolls")} placeholder={loaded.kind === "sdp" ? "2207001, 2207002" : "2207001"} required />
              </label>
              <label>
                Supervisor
                <select value={form.supervisorId} onChange={set("supervisorId")} required>
                  <option value="">Select supervisor</option>
                  {loaded.supervisors.map((s) => <option key={s.userId} value={s.userId}>{s.name} ({s.projectCount} group(s))</option>)}
                </select>
              </label>
              <label>
                Project title
                <input value={form.title} onChange={set("title")} required />
              </label>
              <label>
                Key points (optional)
                <textarea value={form.keyPoints} onChange={set("keyPoints")} />
              </label>
              <label>
                Domains (separated by commas, optional)
                <input value={form.domains} onChange={set("domains")} />
              </label>
              <button type="submit" disabled={loaded.supervisors.length === 0}>Place under supervisor</button>
              {form.submissionId && <button type="button" className="secondary" onClick={() => setForm(EMPTY)}>Clear</button>}
            </form>
          </div>

          <div className="subsection">
            <h4>Groups of batch {loaded.session}</h4>
            {loaded.projects.length === 0 && <p className="hint">None yet.</p>}
            {loaded.projects.map((p) => (
              <div key={p.id} className="subsection">
                <strong>{p.title}</strong>{" "}
                <span className="hint">· {p.kind === "thesis" ? `part ${p.part}` : "project"} · term {p.term} · {p.weekCount} week(s) recorded</span>
                <p>{p.members.map((m) => `${m.name} (${m.roll})`).join(" and ")}</p>
                <p className="hint">Supervisor: {p.supervisorName}{p.domains.length ? ` · ${p.domains.join(", ")}` : ""}</p>
                <div className="admin-row" style={{ gap: 8, flexWrap: "wrap" }}>
                  <select value={newSupervisor[p.id] || ""} onChange={(e) => setNewSupervisor((n) => ({ ...n, [p.id]: e.target.value }))}>
                    <option value="">Change supervisor to…</option>
                    {loaded.supervisors.filter((s) => s.userId !== p.supervisorId).map((s) => <option key={s.userId} value={s.userId}>{s.name}</option>)}
                  </select>
                  <button type="button" disabled={!newSupervisor[p.id]} onClick={() => run(() => api.changeProjectSupervisor(p.id, Number(newSupervisor[p.id])))}>Change</button>
                  <button type="button" className="danger" onClick={() => { if (window.confirm("Remove this group? Only possible while it has no weekly records.")) run(() => api.deleteProject(p.id)); }}>Delete</button>
                </div>
              </div>
            ))}
            {loaded.kind === "thesis" && loaded.projects.some((p) => p.part === 1) && (
              <button type="button" onClick={() => {
                if (window.confirm("Move every thesis of this batch to part 2? Weekly records start again from week 1.")) run(() => api.advanceThesis({ department: loaded.department, session: loaded.session }));
              }}>Start thesis part 2 for this batch</button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
