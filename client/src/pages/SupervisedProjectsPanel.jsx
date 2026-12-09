import { useEffect, useState } from "react";
import { api } from "../api/client";
import ProjectWorkspace from "./ProjectWorkspace";

import { useFlash } from "../ToastContext";
/** Supervisor: the groups placed under me; open one to review its weekly sheet. */
export default function SupervisedProjectsPanel() {
  const [list, setList] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [error, setError] = useFlash("error");

  function load() {
    api.supervisorProjects().then(setList).catch((err) => setError(err.message));
  }
  useEffect(load, []);

  if (openId) return <ProjectWorkspace projectId={openId} onBack={() => { setOpenId(null); load(); }} />;

  return (
    <div className="panel">
      <h2>Supervised projects</h2>
      {list && list.length === 0 && <p className="hint">No group has been placed under you yet.</p>}
      {list && list.length > 0 && (
        <div style={{ overflowX: "auto" }}>
          <table>
            <thead><tr><th>Project</th><th>Kind</th><th>Students</th><th>Term</th><th>Weeks</th><th>Waiting for review</th><th></th></tr></thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.id}>
                  <td><strong>{p.title}</strong></td>
                  <td>{p.kindLabel}</td>
                  <td>{p.members.map((m) => `${m.name} (${m.roll})`).join(", ")}</td>
                  <td>{p.term}{p.kind === "thesis" ? ` · part ${p.part}` : ""}</td>
                  <td>{p.weekCount}</td>
                  <td>{p.waitingForReview > 0 ? <strong>{p.waitingForReview}</strong> : 0}</td>
                  <td><button type="button" onClick={() => setOpenId(p.id)}>Open</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
