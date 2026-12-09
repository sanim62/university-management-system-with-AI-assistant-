import { useEffect, useState } from "react";
import { api } from "../api/client";
import { StatusBadge, RequestDetail, formatDate } from "./verificationShared";
import Loader from "./Loader";

import { useFlash } from "../ToastContext";
/**
 * The reviewer's own queue: every document routed to the logged-in
 * administrator / faculty member / office. Pending items come first.
 */
export default function ReviewQueuePanel() {
  const [rows, setRows] = useState(null);
  const [error, setError] = useFlash("error");
  const [openId, setOpenId] = useState(null);

  function load() {
    api
      .verificationInbox()
      .then((data) => {
        setRows(data);
        setError("");
      })
      .catch((err) => setError(err.message));
  }

  useEffect(load, []);

  const renderItem = (r) => (
    <QueueItem key={r.id} row={r} open={openId === r.id} onToggle={() => setOpenId(openId === r.id ? null : r.id)} onChanged={load} />
  );

  const pending = (rows || []).filter((r) => r.status === "pending_review");
  const decided = (rows || []).filter((r) => r.status !== "pending_review");

  return (
    <div className="panel">
      <h2>Review Queue</h2>
      <p className="hint">
        Documents routed to you for verification — for example, notices for the department you head. Open the original
        file, then click Verify to publish it to the students, or reject it with a reason. Your decision is recorded
        under your name and sealed against the exact file you reviewed.
      </p>
      {rows === null && !error && <Loader label="Loading review queue…" lines={2} />}

      {rows !== null && (
        // One list for both groups: when a document is decided it moves from
        // "awaiting" to "past decisions" WITHOUT remounting, so the confirmation
        // message (verification code, knowledge-base result) stays on screen.
        <ul className="queue-list">
          {[
            <li key="h-pending" className="queue-heading">
              <h3>Awaiting your review ({pending.length})</h3>
              {pending.length === 0 && <p className="hint">Nothing waiting for you.</p>}
            </li>,
            ...pending.map(renderItem),
            <li key="h-decided" className="queue-heading">
              <h3>Your past decisions</h3>
              {decided.length === 0 && <p className="hint">No decisions yet.</p>}
            </li>,
            ...decided.map(renderItem),
          ]}
        </ul>
      )}
    </div>
  );
}

function QueueItem({ row: r, open, onToggle, onChanged }) {
  return (
    <li className="queue-item">
      <div className="queue-head" onClick={onToggle}>
        <div>
          <strong>{r.title}</strong>
          <div className="hint">
            {r.department || r.category_name || "Whole university"}
            {r.section ? ` · Sec ${r.section}` : ""} · from {r.uploader_name} · {formatDate(r.created_at)}
          </div>
        </div>
        <StatusBadge status={r.status} />
      </div>
      {open && (
        <div className="queue-body">
          <RequestDetail id={r.id} onChanged={onChanged} />
        </div>
      )}
    </li>
  );
}
