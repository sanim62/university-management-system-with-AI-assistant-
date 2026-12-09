import { useState } from "react";
import { api } from "../api/client";

import { useFlash } from "../ToastContext";
export const DECISION_LABEL = { pending: "Waiting", approved: "Approved", declined: "Declined" };

export function formatDates(from, to) {
  return from === to ? from : `${from} to ${to}`;
}

/** Medical papers of a request. They need the login token, so they are fetched and then opened in a new tab. */
export function FileLinks({ files }) {
  const [error, setError] = useFlash("error");
  if (!files?.length) return null;

  async function open(file) {
    setError("");
    try {
      const blob = await api.absenceFile(file.id);
      window.open(URL.createObjectURL(blob), "_blank", "noopener");
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div>
      <strong>Medical paper{files.length > 1 ? "s" : ""}: </strong>
      {files.map((f) => (
        <button key={f.id} type="button" className="secondary" style={{ marginRight: 6 }} onClick={() => open(f)}>
          {f.name} ({Math.max(1, Math.round(f.sizeBytes / 1024))} KB)
        </button>
      ))}
    </div>
  );
}
