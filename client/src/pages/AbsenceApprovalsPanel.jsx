import { useEffect, useState } from "react";
import { api } from "../api/client";
import { DECISION_LABEL, FileLinks, formatDates } from "./absenceShared";

import { useFlash } from "../ToastContext";
/** Department head / advisor: read the student's mail, then approve or decline. */
export default function AbsenceApprovalsPanel({ onChanged }) {
  const [status, setStatus] = useState("pending");
  const [list, setList] = useState(null);
  const [error, setError] = useFlash("error");

  function load() {
    setList(null);
    api.absenceApproverRequests(status).then(setList).catch((err) => setError(err.message));
  }
  useEffect(load, [status]);

  return (
    <div className="panel">
      <h2>Absence requests</h2>
      <div className="mode-toggle">
        <button type="button" className={status === "pending" ? "active" : ""} onClick={() => setStatus("pending")}>Waiting for me</button>
        <button type="button" className={status === "decided" ? "active" : ""} onClick={() => setStatus("decided")}>Decided</button>
      </div>
      {list && list.length === 0 && <p className="hint">{status === "pending" ? "Nothing is waiting for you." : "Nothing here yet."}</p>}
      {(list || []).map((r) => (
        <RequestCard key={r.id} r={r} canDecide={status === "pending"} onDone={() => { load(); onChanged?.(); }} />
      ))}
    </div>
  );
}

function RequestCard({ r, canDecide, onDone }) {
  const [comment, setComment] = useState("");
  const [error, setError] = useFlash("error");
  const [message, setMessage] = useFlash("success");

  async function decide(decision) {
    setError("");
    setMessage("");
    try {
      const result = await api.decideAbsence(r.id, { decision, comment });
      setMessage(result.message);
      onDone();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="subsection">
      <h4>{r.accountName} <span className="hint">· roll {r.roll} · {r.department}, batch {r.batch}, term {r.term}{r.section ? `, section ${r.section}` : ""}</span></h4>
      <p><span className="badge badge-unrouted">{r.kindLabel}</span> <strong>{DECISION_LABEL[r.status]}</strong></p>
      <p><strong>Absent:</strong> {formatDates(r.fromDate, r.toDate)}</p>
      <p><strong>Courses:</strong> {r.courses.map((c) => `${c.courseCode} ${c.title || ""}`).join("; ")}</p>
      {r.studentName !== r.accountName && <p className="hint">Name written in the form: {r.studentName}</p>}
      <p style={{ whiteSpace: "pre-wrap" }}><strong>Mail:</strong> {r.message}</p>
      <FileLinks files={r.files} />
      {r.medical && (
        <p className="hint">Medical assistant: <strong>{DECISION_LABEL[r.medical.status]}</strong>{r.medical.comment ? ` — ${r.medical.comment}` : ""}</p>
      )}
      {r.approvals.map((a) => (
        <p key={a.userId} className="hint">{a.roleLabel} {a.name}: <strong>{DECISION_LABEL[a.decision]}</strong>{a.comment ? ` — ${a.comment}` : ""}</p>
      ))}
      {canDecide && (
        <>
          <label>
            Comment (needed when you decline)
            <textarea value={comment} onChange={(e) => setComment(e.target.value)} />
          </label>
          <button type="button" onClick={() => decide("approved")}>Approve</button>{" "}
          <button type="button" className="danger" onClick={() => decide("declined")}>Decline</button>
        </>
      )}
    </div>
  );
}
