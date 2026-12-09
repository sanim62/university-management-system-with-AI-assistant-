import { useEffect, useState } from "react";
import { api } from "../api/client";
import { DECISION_LABEL, FileLinks, formatDates } from "./absenceShared";

import { useFlash } from "../ToastContext";
/** Medical assistant: review the medical papers of the department's students. */
export default function MedicalPapersPanel({ onChanged }) {
  const [status, setStatus] = useState("pending");
  const [list, setList] = useState(null);
  const [error, setError] = useFlash("error");

  function load() {
    setList(null);
    api.medicalRequests(status).then(setList).catch((err) => setError(err.message));
  }
  useEffect(load, [status]);

  return (
    <div className="panel">
      <h2>Medical papers</h2>
      <div className="mode-toggle">
        <button type="button" className={status === "pending" ? "active" : ""} onClick={() => setStatus("pending")}>To review</button>
        <button type="button" className={status === "reviewed" ? "active" : ""} onClick={() => setStatus("reviewed")}>Reviewed</button>
      </div>
      {list && list.length === 0 && <p className="hint">{status === "pending" ? "No paper is waiting for you." : "Nothing reviewed yet."}</p>}
      {(list || []).map((r) => <PaperCard key={r.id} r={r} canReview={status === "pending"} onDone={() => { load(); onChanged?.(); }} />)}
    </div>
  );
}

function PaperCard({ r, canReview, onDone }) {
  const [comment, setComment] = useState("");
  const [error, setError] = useFlash("error");

  async function review(decision) {
    setError("");
    try {
      await api.reviewMedical(r.id, { decision, comment });
      onDone();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="subsection">
      <h4>{r.accountName} <span className="hint">· roll {r.roll} · {r.department}, batch {r.batch}, term {r.term}</span></h4>
      <p><strong>Absent:</strong> {formatDates(r.fromDate, r.toDate)}</p>
      <p><strong>Courses:</strong> {r.courses.map((c) => c.courseCode).join(", ")}</p>
      <FileLinks files={r.files} />
      {!canReview && r.medical && (
        <p className="hint">You marked it <strong>{DECISION_LABEL[r.medical.status]}</strong>{r.medical.comment ? ` — ${r.medical.comment}` : ""}</p>
      )}
      {canReview && (
        <>
          <label>
            Comment (needed when you decline)
            <textarea value={comment} onChange={(e) => setComment(e.target.value)} />
          </label>
          <button type="button" onClick={() => review("approved")}>Approve paper</button>{" "}
          <button type="button" className="danger" onClick={() => review("declined")}>Decline paper</button>
        </>
      )}
    </div>
  );
}
