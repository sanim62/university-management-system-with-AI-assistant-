import { useEffect, useState } from "react";
import { api } from "../../api/client";
import { TERM_CODES, useDepartmentChoice } from "./shared";

import { useFlash } from "../../ToastContext";
const KIND_LABEL = { sdp: "System Development Project", thesis: "Thesis" };

/**
 * Department admin: release the project form in the term break. Students of the batch are
 * notified; they send a title, key points and domain(s). The domains are chosen here, per form.
 */
export default function ProjectFormsPage() {
  const { department, setDepartment, departments, locked } = useDepartmentChoice();
  const [form, setForm] = useState({ session: "", kind: "sdp", title: "", instructions: "", deadline: "", notifyTerm: "3-1" });
  const [domains, setDomains] = useState(["Web development", "Software", "Embedded system"]);
  const [domainInput, setDomainInput] = useState("");
  const [forms, setForms] = useState([]);
  const [subs, setSubs] = useState(null);
  const [newDomain, setNewDomain] = useState({});
  const [message, setMessage] = useFlash("success");
  const [error, setError] = useFlash("error");

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  async function loadForms() {
    if (!department) return setForms([]);
    setForms(await api.projectForms({ department }));
  }

  useEffect(() => {
    loadForms().catch((err) => setError(err.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [department]);

  function addDomain() {
    const name = domainInput.trim();
    if (name && !domains.some((d) => d.toLowerCase() === name.toLowerCase())) setDomains((d) => [...d, name]);
    setDomainInput("");
  }

  async function handleRelease(e) {
    e.preventDefault();
    setError("");
    setMessage("");
    try {
      const result = await api.createProjectForm({ department, ...form, notifyTerm: form.notifyTerm || undefined, domains });
      setMessage(`Form released. ${result.notifiedCount} student(s) were notified.`);
      setForm((f) => ({ ...f, title: "", instructions: "" }));
      await loadForms();
    } catch (err) {
      setError(err.message);
    }
  }

  async function run(action) {
    setError("");
    setMessage("");
    try {
      const result = await action();
      if (result?.message) setMessage(result.message);
      await loadForms();
    } catch (err) {
      setError(err.message);
    }
  }

  async function showSubmissions(id) {
    setError("");
    try {
      setSubs(await api.formSubmissions(id));
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <section>
      <h3>Project Forms</h3>
      <p className="hint">
        Release this in the term break, before the project term starts. Every active student of the batch gets a notice and a new
        <strong> Projects</strong> menu where they send the title, key points and domain. Afterwards place them under supervisors
        from <strong>Project Groups</strong>.
      </p>

      <form onSubmit={handleRelease}>
        <label>
          Department
          <select value={department} onChange={(e) => setDepartment(e.target.value)} disabled={Boolean(locked)} required>
            <option value="">Select department</option>
            {departments.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </label>
        <label>
          Batch (session, e.g. 2022)
          <input value={form.session} onChange={set("session")} required />
        </label>
        <label>
          Form for
          <select value={form.kind} onChange={set("kind")}>
            <option value="sdp">System Development Project</option>
            <option value="thesis">Thesis</option>
          </select>
        </label>
        <label>
          Title of the form
          <input value={form.title} onChange={set("title")} placeholder="e.g. System Development Project — 3-2" required />
        </label>
        <label>
          Instructions (optional)
          <textarea value={form.instructions} onChange={set("instructions")} />
        </label>
        <label>
          Last date (optional)
          <input type="date" value={form.deadline} onChange={set("deadline")} />
        </label>
        <label>
          Notify students who are now in term
          <select value={form.notifyTerm} onChange={set("notifyTerm")}>
            <option value="">All active students of the batch</option>
            {TERM_CODES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </label>

        <div>
          <strong>Domains students can choose from</strong>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "8px 0" }}>
            {domains.map((d) => (
              <span key={d} className="badge badge-unrouted">
                {d} <button type="button" className="secondary" style={{ padding: "0 6px" }} onClick={() => setDomains((all) => all.filter((x) => x !== d))} aria-label={`Remove ${d}`}>×</button>
              </span>
            ))}
          </div>
          <div className="admin-row" style={{ gap: 8 }}>
            <input value={domainInput} onChange={(e) => setDomainInput(e.target.value)} placeholder="Add a domain, e.g. Machine learning"
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addDomain(); } }} />
            <button type="button" className="secondary" onClick={addDomain}>Add domain</button>
          </div>
        </div>
        <button type="submit" disabled={!department}>Release form</button>
      </form>


      <h4>Released forms {department && `(${department})`}</h4>
      {forms.length === 0 && <p className="hint">No forms yet.</p>}
      {forms.map((f) => (
        <div key={f.id} className="subsection">
          <strong>{f.title}</strong>{" "}
          <span className="hint">· {KIND_LABEL[f.kind]} · batch {f.session}{f.deadline ? ` · until ${f.deadline}` : ""} · {f.isOpen ? "open" : "closed"}</span>
          <p className="hint">{f.submissionCount} answer(s), {f.assignedCount} placed under a supervisor</p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "6px 0" }}>
            {f.domains.map((d) => (
              <span key={d.id} className="badge badge-unrouted">
                {d.name}{d.uses ? ` (${d.uses})` : ""}{" "}
                {d.uses === 0 && (
                  <button type="button" className="secondary" style={{ padding: "0 6px" }} onClick={() => run(() => api.removeFormDomain(f.id, d.id))} aria-label={`Remove ${d.name}`}>×</button>
                )}
              </span>
            ))}
          </div>
          <div className="admin-row" style={{ gap: 8, flexWrap: "wrap" }}>
            <input style={{ maxWidth: 200 }} placeholder="New domain" value={newDomain[f.id] || ""} onChange={(e) => setNewDomain((n) => ({ ...n, [f.id]: e.target.value }))} />
            <button type="button" className="secondary" disabled={!(newDomain[f.id] || "").trim()}
              onClick={() => run(async () => { await api.addFormDomain(f.id, newDomain[f.id]); setNewDomain((n) => ({ ...n, [f.id]: "" })); })}>Add domain</button>
            <button type="button" onClick={() => showSubmissions(f.id)}>View answers</button>
            <button type="button" className="secondary" onClick={() => run(() => api.setFormOpen(f.id, !f.isOpen))}>{f.isOpen ? "Close form" : "Reopen form"}</button>
          </div>
        </div>
      ))}

      {subs && (
        <div className="subsection">
          <h4>Answers to “{subs.form.title}”</h4>
          {subs.submissions.length === 0 ? <p className="hint">Nobody has answered yet.</p> : (
            <div style={{ overflowX: "auto" }}>
              <table>
                <thead><tr><th>Roll</th><th>Name</th><th>Title</th><th>Key points</th><th>Domains</th><th>Partner</th><th>Placed</th></tr></thead>
                <tbody>
                  {subs.submissions.map((s) => (
                    <tr key={s.id}>
                      <td>{s.roll}</td><td>{s.studentName}</td><td>{s.title}</td>
                      <td style={{ whiteSpace: "pre-wrap", maxWidth: 320 }}>{s.keyPoints}</td>
                      <td>{s.domains.join(", ")}</td><td>{s.partnerRoll || "—"}</td><td>{s.projectId ? "Yes" : "No"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <button type="button" className="secondary" onClick={() => setSubs(null)}>Close</button>
        </div>
      )}
    </section>
  );
}
