import { useEffect, useState } from "react";
import { api } from "../api/client";

import { useFlash } from "../ToastContext";
const FILTERS = [
  { type: "", label: "All" },
  { type: "ct", label: "CT" },
  { type: "lab", label: "Lab" },
  { type: "project", label: "Project" },
  { type: "class", label: "Class" },
];

/** Student: notices from my class's CR / ACR, filtered by type. */
export default function ClassNoticesPanel() {
  const [type, setType] = useState("");
  const [items, setItems] = useState(null);
  const [error, setError] = useFlash("error");

  useEffect(() => {
    setItems(null);
    api.classNotices(type).then(setItems).catch((err) => setError(err.message));
  }, [type]);

  return (
    <div className="panel">
      <h2>Class notices</h2>
      <div className="mode-toggle">
        {FILTERS.map((f) => (
          <button key={f.type} type="button" className={type === f.type ? "active" : ""} onClick={() => setType(f.type)}>
            {f.label}
          </button>
        ))}
      </div>
      {items && items.length === 0 && <p className="hint">No notices yet.</p>}
      <ul className="notification-list">
        {(items || []).map((n) => (
          <li key={n.id}>
            <span className="badge badge-unrouted">{n.typeLabel}</span>
            <strong style={{ display: "block", marginTop: 6 }}>{n.title}</strong>
            <p style={{ whiteSpace: "pre-wrap" }}>{n.body}</p>
            <p className="hint">
              {n.authorPosition} {n.authorName} · {new Date(n.createdAt).toLocaleString()}
              {n.courseCode ? ` · ${n.courseCode}` : ""}
              {n.eventDate ? ` · for ${String(n.eventDate).slice(0, 10)}` : ""}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}
