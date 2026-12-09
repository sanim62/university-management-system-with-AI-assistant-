import { useEffect, useState } from "react";
import { api } from "../api/client";
import { DECISION_LABEL, FileLinks, formatDates } from "./absenceShared";

import { useFlash } from "../ToastContext";
const KINDS = [
  { id: "medical", label: "Medical Absence", hint: "You were ill. Upload your medical paper. The paper goes to your department head, your advisor and the medical assistant; the medical assistant reviews it." },
  { id: "other", label: "Other Absence Issue", hint: "Any other reason (personal or family problem). There is no upload: write your reason in the mail." },
];

/** Student: "Absence Issue" — send a medical or other absence request, and follow where each one stands. */
export default function AbsencePanel() {
  const [kind, setKind] = useState("medical");
  const [courses, setCourses] = useState(null);
  const [form, setForm] = useState({ name: "", fromDate: "", toDate: "", message: "" });
  const [picked, setPicked] = useState([]);
  const [files, setFiles] = useState([]);
  const [mine, setMine] = useState(null);
  const [message, setMessage] = useFlash("success");
  const [error, setError] = useFlash("error");
  const [sending, setSending] = useState(false);
  const [fileKey, setFileKey] = useState(0);

  function loadMine() {
    api.myAbsenceRequests().then(setMine).catch((err) => setError(err.message));
  }

  useEffect(() => {
    api.absenceCourses().then(setCourses).catch((err) => setError(err.message));
    loadMine();
  }, []);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setMessage("");
    if (picked.length === 0) return setError("Choose the course you missed");
    setSending(true);
    try {
      const fd = new FormData();
      fd.append("kind", kind);
      fd.append("name", form.name);
      fd.append("fromDate", form.fromDate);
      fd.append("toDate", form.toDate || form.fromDate);
      fd.append("message", form.message);
      fd.append("offeringIds", JSON.stringify(picked));
      if (kind === "medical") files.forEach((f) => fd.append("files", f));
      const result = await api.sendAbsenceRequest(fd);
      setMessage(result.message);
      setForm({ name: "", fromDate: "", toDate: "", message: "" });
      setPicked([]);
      setFiles([]);
      setFileKey((k) => k + 1);
      loadMine();
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  const current = KINDS.find((k) => k.id === kind);

  return (
    <div className="panel">
      <h2>Absence Issue</h2>
      <div className="mode-toggle">
        {KINDS.map((k) => (
          <button key={k.id} type="button" className={kind === k.id ? "active" : ""} onClick={() => { setKind(k.id); setError(""); setMessage(""); }}>
            {k.label}
          </button>
        ))}
      </div>
      <p className="hint">{current.hint}</p>

      <form onSubmit={handleSubmit}>
        <label>
          Your name
          <input value={form.name} onChange={set("name")} maxLength={100} required />
        </label>

        <div>
          <strong>Course you missed</strong>
          {courses && courses.courses.length === 0 && <p className="hint">No course is set for your department, session and term yet.</p>}
          {courses && (
            <p className="hint">Courses of {courses.student.department}, batch {courses.student.batch}, term {courses.student.term}. You can choose more than one.</p>
          )}
          {(courses?.courses || []).map((c) => (
            <label key={c.offeringId} style={{ display: "flex", gap: 8, alignItems: "flex-start", marginTop: 6 }}>
              <input type="checkbox" style={{ width: "auto", marginTop: 4 }} checked={picked.includes(c.offeringId)} onChange={() => toggle(c.offeringId)} />
              <span>
                <strong>{c.courseCode}</strong> — {c.title}
                <span className="hint"> · {c.courseType === "sessional" ? "Lab" : "Theory"}{c.teachers.length ? ` · ${c.teachers.join(", ")}` : ""}</span>
              </span>
            </label>
          ))}
        </div>

        <label>
          First day absent
          <input type="date" value={form.fromDate} onChange={set("fromDate")} required />
        </label>
        <label>
          Last day absent (leave empty if it was one day)
          <input type="date" value={form.toDate} min={form.fromDate} onChange={set("toDate")} />
        </label>

        {kind === "medical" && (
          <label>
            Medical paper (PDF, JPG or PNG, up to 5 files)
            <input key={fileKey} type="file" accept=".pdf,.jpg,.jpeg,.png" multiple required onChange={(e) => setFiles([...e.target.files].slice(0, 5))} />
          </label>
        )}

        <label>
          Mail to your advisor and department head
          <textarea value={form.message} onChange={set("message")} rows={6} maxLength={5000} required
            placeholder="Dear Sir/Madam, I could not attend the class(es) because..." />
        </label>

        <button type="submit" disabled={sending} aria-busy={sending}>{sending ? "Sending..." : "Send request"}</button>
      </form>

      <h3>My requests</h3>
      {mine && mine.length === 0 && <p className="hint">You have not sent any request.</p>}
      <ul className="notification-list">
        {(mine || []).map((r) => (
          <li key={r.id}>
            <span className={`badge ${r.status === "approved" ? "badge-ok" : "badge-unrouted"}`}>{r.kindLabel}</span>{" "}
            <strong>{DECISION_LABEL[r.status]}</strong>
            <p>{formatDates(r.fromDate, r.toDate)} · {r.courses.map((c) => c.courseCode).join(", ")}</p>
            <p style={{ whiteSpace: "pre-wrap" }}>{r.message}</p>
            {r.approvals.map((a) => (
              <p key={a.userId} className="hint">
                {a.roleLabel} {a.name}: <strong>{DECISION_LABEL[a.decision]}</strong>{a.comment ? ` — ${a.comment}` : ""}
              </p>
            ))}
            {r.medical && (
              <p className="hint">
                Medical paper: <strong>{DECISION_LABEL[r.medical.status]}</strong>
                {r.medical.reviewedBy ? ` by ${r.medical.reviewedBy}` : " (waiting for the medical assistant)"}
                {r.medical.comment ? ` — ${r.medical.comment}` : ""}
              </p>
            )}
            <FileLinks files={r.files} />
          </li>
        ))}
      </ul>
    </div>
  );
}
