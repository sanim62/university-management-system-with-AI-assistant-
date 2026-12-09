import { useEffect, useState } from "react";
import { api } from "../api/client";
import { VerificationLookup, openVerificationFile, formatDate } from "./verificationShared";
import Loader from "./Loader";

import { useFlash } from "../ToastContext";
/**
 * Everything that has been reviewed and approved — i.e. the documents that
 * are officially valid — plus a box to check any verification code.
 */
export default function OfficialDocumentsPanel() {
  const [rows, setRows] = useState(null);
  const [error, setError] = useFlash("error");

  useEffect(() => {
    api.officialDocuments().then(setRows).catch((err) => setError(err.message));
  }, []);

  async function open(doc) {
    setError("");
    try {
      await openVerificationFile(doc.id, doc.original_filename, guessMime(doc.original_filename));
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="panel">
      <h2>Official Documents</h2>
      <p className="hint">
        Documents that have been checked and verified by the responsible authority (for department notices, the
        department head). Each carries a verification code anyone can check.
      </p>
      {rows === null && !error && <Loader label="Loading official documents…" lines={2} />}
      {rows !== null && rows.length === 0 && <p className="hint">No official documents yet.</p>}

      {rows && rows.length > 0 && (
        <ul className="official-list">
          {rows.map((d) => (
            <li key={d.id}>
              <div>
                <strong>{d.title}</strong> <span className="badge badge-approved">Verified</span>
                <div className="hint">
                  {d.department || "Whole university"}
                  {d.category_name ? ` · ${d.category_name}` : ""}
                </div>
                <div className="hint">
                  Verified by {d.reviewer_name}
                  {d.reviewer_position ? ` (${d.reviewer_position})` : ""} · {formatDate(d.decided_at)}
                </div>
                <div className="hint">
                  Code: <span className="code">{d.verification_code}</span>
                </div>
              </div>
              <button type="button" className="secondary" onClick={() => open(d)}>
                Open
              </button>
            </li>
          ))}
        </ul>
      )}

      <section>
        <h3>Verify a document</h3>
        <VerificationLookup canCheckFile />
      </section>
    </div>
  );
}

function guessMime(filename = "") {
  const ext = filename.toLowerCase().split(".").pop();
  return (
    { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", txt: "text/plain" }[ext] ||
    "application/octet-stream"
  );
}
