import { useEffect, useState } from "react";
import { api } from "../api/client";
import ProjectWorkspace from "./ProjectWorkspace";

import { useFlash } from "../ToastContext";
/** Student: the project forms that are open for me, and my project(s) with the weekly sheet. */
export default function StudentProjectsPanel() {
  const [forms, setForms] = useState(null);
  const [projects, setProjects] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [error, setError] = useFlash("error");

  function load() {
    Promise.all([api.studentProjectForms(), api.studentProjects()])
      .then(([f, p]) => { setForms(f); setProjects(p); })
      .catch((err) => setError(err.message));
  }
  useEffect(load, []);

  if (openId) return <ProjectWorkspace projectId={openId} onBack={() => { setOpenId(null); load(); }} />;

  return (
    <div className="panel">
      <h2>Projects</h2>

      {projects && projects.length > 0 && (
        <>
          <h3>My projects</h3>
          <ul className="notification-list">
            {projects.map((p) => (
              <li key={p.id}>
                <strong>{p.title}</strong>
                <p className="hint">{p.kindLabel} · term {p.term}{p.kind === "thesis" ? ` · part ${p.part}` : ""} · Supervisor: {p.supervisor.name}</p>
                <p>With: {p.members.map((m) => `${m.name} (${m.roll})`).join(", ")}</p>
                <button type="button" onClick={() => setOpenId(p.id)}>Weekly record</button>
              </li>
            ))}
          </ul>
        </>
      )}

      {forms && forms.length > 0 && (
        <>
          <h3>Open forms</h3>
          {forms.map((f) => <ProjectForm key={f.id} form={f} onSaved={load} />)}
        </>
      )}

      {forms && projects && forms.length === 0 && projects.length === 0 && <p className="hint">Nothing here right now.</p>}
    </div>
  );
}

function ProjectForm({ form, onSaved }) {
  const sub = form.submission;
  const [title, setTitle] = useState(sub?.title || "");
  const [keyPoints, setKeyPoints] = useState(sub?.keyPoints || "");
  const [domainIds, setDomainIds] = useState(sub?.domainIds || []);
  const [partnerRoll, setPartnerRoll] = useState(sub?.partnerRoll || "");
  const [message, setMessage] = useFlash("success");
  const [error, setError] = useFlash("error");

  const toggle = (id) => setDomainIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setMessage("");
    try {
      const result = await api.submitProjectForm(form.id, { title, keyPoints, domainIds, partnerRoll: partnerRoll || undefined });
      setMessage(result.message);
      onSaved();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="subsection">
      <h4>{form.title}</h4>
      <p className="hint">{form.kindLabel}{form.deadline ? ` · last date ${form.deadline}` : ""}</p>
      {form.instructions && <p style={{ whiteSpace: "pre-wrap" }}>{form.instructions}</p>}
      {form.locked ? (
        <p className="success" role="status">You are already placed under a supervisor, so your answer is final.</p>
      ) : (
        <form onSubmit={handleSubmit}>
          <label>
            Title of the project
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required />
          </label>
          <label>
            Key points of the project
            <textarea value={keyPoints} onChange={(e) => setKeyPoints(e.target.value)} required />
          </label>
          <div>
            <strong>Domain (choose one or more)</strong>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 6 }}>
              {form.domains.map((d) => (
                <label key={d.id} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <input type="checkbox" checked={domainIds.includes(d.id)} onChange={() => toggle(d.id)} style={{ width: "auto" }} />
                  {d.name}
                </label>
              ))}
            </div>
          </div>
          {form.kind === "sdp" && (
            <label>
              Roll of your group partner (optional)
              <input value={partnerRoll} onChange={(e) => setPartnerRoll(e.target.value)} inputMode="numeric" />
            </label>
          )}
          <button type="submit">{sub ? "Update my answer" : "Submit"}</button>
        </form>
      )}
    </div>
  );
}
