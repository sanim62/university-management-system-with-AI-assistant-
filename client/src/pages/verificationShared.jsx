import { useEffect, useState } from "react";
import { api } from "../api/client";
import Loader from "./Loader";

import { useFlash } from "../ToastContext";
/* Shared building blocks for the document verification feature:
 *  - StatusBadge         coloured pill for a request's status
 *  - RequestDetail       one request: facts, original file, timeline, and (when the
 *                        viewer is allowed to) the approve / reject / reassign controls
 *  - VerificationLookup  "is this verification code genuine?" — used on the public
 *                        page and inside the Official Documents tab
 */

const STATUS_LABELS = {
  pending_review: "Pending review",
  unrouted: "Needs a reviewer",
  approved: "Verified",
  rejected: "Rejected",
};

const STATUS_CLASS = {
  pending_review: "badge-pending",
  unrouted: "badge-unrouted",
  approved: "badge-approved",
  rejected: "badge-rejected",
};

const EVENT_LABELS = {
  submitted: "Submitted",
  routed: "Routed to reviewer",
  unrouted: "No reviewer found",
  reassigned: "Reassigned",
  approved: "Verified",
  rejected: "Rejected",
  published: "Added to AI assistant",
  publish_skipped: "Not added to AI assistant",
};

export function StatusBadge({ status }) {
  return <span className={`badge ${STATUS_CLASS[status] || ""}`}>{STATUS_LABELS[status] || status}</span>;
}

export function formatBytes(n) {
  if (n === null || n === undefined) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDate(value) {
  return value ? new Date(value).toLocaleString() : "—";
}

/**
 * Fetches a file with the user's auth token and opens it. PDFs / images / text
 * open in a new tab; Word files download (browsers can't render them).
 */
export async function openVerificationFile(id, filename, mimeType) {
  const blob = await api.verificationFile(id);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  const viewable = /^(application\/pdf|image\/|text\/plain)/.test(mimeType || "");
  if (viewable) {
    a.target = "_blank";
    a.rel = "noopener";
  } else {
    a.download = filename || "document";
  }
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function RequestDetail({ id, onChanged }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useFlash("success");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  const [reviewers, setReviewers] = useState([]);
  const [newReviewerId, setNewReviewerId] = useState("");

  async function load() {
    try {
      const result = await api.verificationRequest(id);
      setData(result);
      setError("");
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => {
    setData(null);
    setNote("");
    setMessage("");
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    if (data?.canManage && (data.status === "pending_review" || data.status === "unrouted")) {
      api.verificationReviewers().then(setReviewers).catch(() => {});
    }
  }, [data?.canManage, data?.status]);

  async function act(fn, successMessage) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await fn();
      setMessage(typeof successMessage === "function" ? successMessage(result) : successMessage);
      setNote("");
      await load();
      onChanged?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenFile() {
    setError("");
    try {
      await openVerificationFile(data.id, data.original_filename, data.mime_type);
    } catch (err) {
      setError(err.message);
    }
  }

  if (error && !data) return <p className="error" role="alert">{error}</p>;
  if (!data) return <Loader label="Loading request…" lines={2} />;

  const approveMessage = (r) => {
    const kb = r.knowledgeBase;
    const kbText = kb?.published
      ? " The AI assistant can now answer from it."
      : kb?.reason
      ? ` (AI assistant not updated: ${kb.reason})`
      : "";
    return `Verified and published. ${r.studentsNotified} student(s) notified. Verification code: ${r.verificationCode}.${kbText}`;
  };

  return (
    <div className="request-detail">
      <div className="detail-grid">
        <div>
          <span className="hint">Status</span>
          <div>
            <StatusBadge status={data.status} />
          </div>
        </div>
        <div>
          <span className="hint">Category</span>
          <div>{data.category_name || "—"}</div>
        </div>
        <div>
          <span className="hint">Department / section</span>
          <div>
            {data.department || "Whole university"}
            {data.section ? ` · Section ${data.section}` : ""}
          </div>
        </div>
        <div>
          <span className="hint">Submitted by</span>
          <div>{data.uploader_name}</div>
        </div>
        <div>
          <span className="hint">Assigned reviewer</span>
          <div>
            {data.reviewer_name
              ? `${data.reviewer_name}${data.reviewer_position ? ` (${data.reviewer_position})` : ""}`
              : "— none yet —"}
          </div>
        </div>
        <div>
          <span className="hint">File</span>
          <div>
            {data.original_filename} · {formatBytes(data.file_size)}
          </div>
        </div>
      </div>

      <p>
        <button type="button" className="secondary" onClick={handleOpenFile}>
          Open original file
        </button>{" "}
        <span className="hint" title={data.file_sha256}>
          SHA-256 {data.file_sha256.slice(0, 16)}…
        </span>
      </p>

      {data.status === "approved" && (
        <p className="success" role="status">
          Verified by {data.decider_name}
          {data.decider_position ? ` (${data.decider_position})` : ""} on {formatDate(data.decided_at)}. Verification
          code: <strong className="code">{data.verification_code}</strong>
        </p>
      )}
      {data.status === "rejected" && (
        <p className="error" role="alert">
          Rejected by {data.decider_name} on {formatDate(data.decided_at)}: {data.decision_note}
        </p>
      )}

      {error && <p className="error" role="alert">{error}</p>}

      {data.canDecide && (
        <div className="decision-box">
          <h4>Your decision</h4>
          <p className="hint">
            Open and read the original file first. Clicking Verify confirms it is genuine, seals this exact file under
            your name, and publishes it to {data.department ? `the students of ${data.department}` : "all students"}.
            This can't be undone.
          </p>
          <textarea
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Note (optional when verifying, required when rejecting)"
          />
          <div className="row-actions">
            <button type="button" className="success" role="status" disabled={busy} aria-busy={busy} onClick={() => act(() => api.approveDocument(data.id, note), approveMessage)}>
              Verify
            </button>
            <button
              type="button"
              className="danger"
              disabled={busy || !note.trim()}
              title={!note.trim() ? "Write a reason first" : ""}
              onClick={() => act(() => api.rejectDocument(data.id, note), "Rejected. The uploader has been notified.")}
            >
              Reject
            </button>
          </div>
        </div>
      )}

      {data.canManage && (data.status === "pending_review" || data.status === "unrouted") && (
        <div className="decision-box">
          <h4>{data.status === "unrouted" ? "Assign a reviewer" : "Reassign reviewer"}</h4>
          <div className="row-actions">
            <select value={newReviewerId} onChange={(e) => setNewReviewerId(e.target.value)}>
              <option value="">Choose a reviewer…</option>
              {reviewers
                .filter((r) => r.id !== data.uploaded_by)
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.full_name}
                    {r.position ? ` — ${r.position}` : ` (${r.role})`}
                  </option>
                ))}
            </select>
            <button
              type="button"
              disabled={busy || !newReviewerId}
              onClick={() =>
                act(() => api.reassignDocument(data.id, Number(newReviewerId)), "Reviewer assigned and notified.")
              }
            >
              Assign
            </button>
          </div>
        </div>
      )}

      {data.canManage && data.status === "approved" && !data.published_document_id && (
        <div className="decision-box">
          <p className="hint">
            {data.add_to_knowledge_base
              ? "This verified document hasn't been added to the AI assistant yet."
              : "The uploader chose not to let the AI assistant use this document."}
          </p>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            aria-busy={busy}
            onClick={() =>
              act(
                () => api.publishVerifiedDocument(data.id),
                (r) => (r.published ? "Added to the AI assistant." : `Not added: ${r.reason}`)
              )
            }
          >
            Add to AI assistant
          </button>
        </div>
      )}

      <h4>Timeline</h4>
      <ul className="timeline">
        {data.events.map((e) => (
          <li key={e.id}>
            <strong>{EVENT_LABELS[e.event_type] || e.event_type}</strong>{" "}
            <span className="hint">
              {formatDate(e.created_at)}
              {e.actor_name ? ` · ${e.actor_name}` : " · system"}
            </span>
            {e.note && <div>{e.note}</div>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Checks a verification code against the server. Works without logging in.
 * If the person is logged in (`canCheckFile`), they can additionally compare a
 * file they're holding against the approved original.
 */
export function VerificationLookup({ initialCode = "", canCheckFile = false }) {
  const [code, setCode] = useState(initialCode);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [copyResult, setCopyResult] = useState(null);

  async function check(e, codeOverride) {
    e?.preventDefault();
    const value = (codeOverride ?? code).trim();
    if (!value) return;
    setError("");
    setResult(null);
    setCopyResult(null);
    setLoading(true);
    try {
      setResult(await api.verifyCode(value));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (initialCode) check(null, initialCode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function checkCopy(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setCopyResult(null);
    try {
      const r = await api.checkCopyAgainstCode(result.verificationCode, file);
      setCopyResult(r.matchesApprovedOriginal);
    } catch (err) {
      setError(err.message);
    }
    e.target.value = "";
  }

  return (
    <div>
      <form onSubmit={check} className="lookup-form">
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="KUET-XXXX-XXXX-XXXX"
          aria-label="Verification code"
        />
        <button type="submit" disabled={loading || !code.trim()} aria-busy={loading}>
          {loading ? "Checking…" : "Verify"}
        </button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}

      {result && (
        <div className={`verify-result ${result.authentic ? "ok" : "bad"}`}>
          {result.authentic ? (
            <>
              <h4>✔ Genuine, unaltered document</h4>
              {result.restricted ? (
                <p className="hint">This is a restricted document, so its title isn't shown publicly.</p>
              ) : (
                <>
                  <p>
                    <strong>{result.title}</strong>
                  </p>
                  <p className="hint">
                    {result.category}
                    {result.department ? ` · ${result.department}` : ""}
                  </p>
                </>
              )}
              <p>
                Verified by <strong>{result.reviewer.name}</strong>
                {result.reviewer.position ? ` (${result.reviewer.position})` : ""} on {formatDate(result.approvedAt)}.
              </p>
            </>
          ) : (
            <>
              <h4>✖ This document's records fail the integrity check</h4>
              <p>
                {result.integrity.fileIntact
                  ? "The approval record doesn't match its tamper-proof seal."
                  : "The stored file no longer matches the one that was approved."}{" "}
                Don't rely on it — contact the university administration.
              </p>
            </>
          )}

          {canCheckFile && result.authentic && (
            <div className="copy-check">
              <p className="hint">Holding a copy? Select it to check it's identical to the verified original.</p>
              <input type="file" onChange={checkCopy} />
              {copyResult === true && <p className="success" role="status">✔ This copy is identical to the verified original.</p>}
              {copyResult === false && (
                <p className="error" role="alert">✖ This copy differs from the verified original — it may have been altered.</p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
