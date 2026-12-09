import { useEffect, useState } from "react";
import { api } from "../api/client";

import { useFlash } from "../ToastContext";
const SECTIONS = [
  { type: "ct", label: "CT Notice", hint: "Class test date, syllabus, room." },
  { type: "lab", label: "Lab Notice", hint: "Lab report, quiz, viva or schedule change." },
  { type: "project", label: "Project Notice", hint: "Project deadline, presentation or submission." },
  { type: "class", label: "Class Notice", hint: "Class cancelled, rescheduled or any other announcement." },
];

const EMPTY = { title: "", body: "", courseCode: "", eventDate: "", rollFrom: "", rollTo: "" };

/** CR / ACR: publish a notice to the class, one section per notice type. */
export default function CRNoticesPanel() {
  const [type, setType] = useState("ct");
  const [info, setInfo] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [posted, setPosted] = useState([]);
  const [message, setMessage] = useFlash("success");
  const [error, setError] = useFlash("error");
  const [sending, setSending] = useState(false);

  const section = SECTIONS.find((s) => s.type === type);

  useEffect(() => {
    api.classRepMe().then(setInfo).catch((err) => setError(err.message));
  }, []);

  useEffect(() => {
    loadPosted();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type]);

  function loadPosted() {
    api.postedClassNotices(type).then(setPosted).catch((err) => setError(err.message));
  }

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setMessage("");
    setSending(true);
    try {
      const result = await api.publishClassNotice({ type, ...form });
      setMessage(`Published. ${result.notifiedCount} classmate(s) were notified.`);
      setForm(EMPTY);
      loadPosted();
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  async function handleDelete(id) {
    if (!window.confirm("Remove this notice for everyone?")) return;
    try {
      await api.deleteClassNotice(id);
      loadPosted();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="panel">
      <h2>Publish a notice</h2>
      {info?.isRep && (
        <p className="hint">
          Goes to {info.studentsInClass} student(s) of {info.department}, session {info.session}, term {info.term}
          {info.section ? `, section ${info.section}` : ""}.
        </p>
      )}

      <div className="mode-toggle" role="tablist">
        {SECTIONS.map((s) => (
          <button key={s.type} type="button" role="tab" aria-selected={type === s.type} className={type === s.type ? "active" : ""} onClick={() => { setType(s.type); setMessage(""); setError(""); }}>
            {s.label}
          </button>
        ))}
      </div>
      <p className="hint">{section.hint}</p>

      <form onSubmit={handleSubmit}>
        <label>
          Title
          <input value={form.title} onChange={set("title")} maxLength={150} required />
        </label>
        <label>
          Course code (optional)
          <input value={form.courseCode} onChange={set("courseCode")} placeholder="e.g. CSE 3201" maxLength={20} />
        </label>
        <label>
          Date (optional)
          <input type="date" value={form.eventDate} onChange={set("eventDate")} />
        </label>
        <label>
          Message
          <textarea value={form.body} onChange={set("body")} maxLength={5000} required />
        </label>
        <details className="more-options">
          <summary>Only for some rolls (e.g. one lab group)</summary>
          <label>
            Roll from
            <input value={form.rollFrom} onChange={set("rollFrom")} inputMode="numeric" placeholder="2207001" />
          </label>
          <label>
            Roll to
            <input value={form.rollTo} onChange={set("rollTo")} inputMode="numeric" placeholder="2207030" />
          </label>
          <p className="hint">Leave both empty to notify the whole class.</p>
        </details>
        <button type="submit" disabled={sending} aria-busy={sending}>{sending ? "Publishing..." : `Publish ${section.label}`}</button>
      </form>

      <h3>Already published ({section.label})</h3>
      {posted.length === 0 ? (
        <p className="hint">Nothing yet.</p>
      ) : (
        <ul className="notification-list">
          {posted.map((n) => (
            <li key={n.id}>
              <strong>{n.title}</strong>
              <p>{n.body}</p>
              <p className="hint">
                {n.authorPosition} {n.authorName} · {new Date(n.createdAt).toLocaleString()}
                {n.courseCode ? ` · ${n.courseCode}` : ""}
                {n.eventDate ? ` · for ${String(n.eventDate).slice(0, 10)}` : ""}
                {n.rollFrom !== null ? ` · rolls ${n.rollFrom}–${n.rollTo}` : ""}
              </p>
              {n.canDelete && <button type="button" className="secondary" onClick={() => handleDelete(n.id)}>Remove</button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
