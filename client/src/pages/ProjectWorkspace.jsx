import { useEffect, useState } from "react";
import { api } from "../api/client";

import { useFlash } from "../ToastContext";
const PERFORMANCE = ["poor", "average", "good", "excellent"];
const VISIT_LABEL = { pending: "Not yet marked", visited: "Visited", not_visited: "Not visited" };
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : "—");

/**
 * The weekly sheet of one project — the online version of the two paper forms:
 *   • "Weekly Progress Report" (A previous week, B this week, C next week) — written by the students
 *   • "Meeting Record with Project Supervisor" (date, visited, performance, comment) — filled by the supervisor
 * `role` comes from the server: 'member' (a student of the group) or 'supervisor'.
 */
export default function ProjectWorkspace({ projectId, onBack }) {
  const [data, setData] = useState(null);
  const [part, setPart] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useFlash("success");

  async function load() {
    const d = await api.projectDetail(projectId);
    setData(d);
    setPart((p) => p ?? d.project.part);
  }

  useEffect(() => {
    setData(null);
    setPart(null);
    setOpenId(null);
    load().catch((err) => setError(err.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  async function run(action, okMessage) {
    setError("");
    setMessage("");
    try {
      const result = await action();
      if (okMessage) setMessage(okMessage);
      await load();
      return result;
    } catch (err) {
      setError(err.message);
    }
  }

  if (error && !data) return <div className="panel"><p className="error" role="alert">{error}</p></div>;
  if (!data) return <div className="panel"><p className="hint">Loading...</p></div>;

  const { project, role, weeks, partTerms } = data;
  const parts = [...new Set([project.part, ...weeks.map((w) => w.part)])].sort();
  const shown = weeks.filter((w) => w.part === part);
  const isCurrent = part === project.part;

  async function addWeek() {
    const created = await run(() => api.addProjectWeek(project.id));
    if (created) setOpenId(created.id);
  }

  return (
    <div className="panel">
      {onBack && <button type="button" className="secondary" onClick={onBack}>← Back</button>}
      <h2>{project.title}</h2>
      <p className="hint">
        {project.kindLabel} · {project.department}, batch {project.batch} · term {project.term}
        {project.kind === "thesis" ? ` (part ${project.part})` : ""}
      </p>
      <p><strong>Students:</strong> {project.members.map((m) => `${m.name} (${m.roll})`).join(" and ")}</p>
      <p><strong>Supervisor:</strong> {project.supervisor.name}{project.supervisor.position ? `, ${project.supervisor.position}` : ""}</p>
      {project.keyPoints && <p style={{ whiteSpace: "pre-wrap" }}><strong>Key points:</strong> {project.keyPoints}</p>}
      {project.domains.length > 0 && <p><strong>Domain:</strong> {project.domains.join(", ")}</p>}

      {parts.length > 1 && (
        <div className="mode-toggle">
          {parts.map((p) => (
            <button key={p} type="button" className={p === part ? "active" : ""} onClick={() => { setPart(p); setOpenId(null); }}>
              Part {p} ({partTerms[p] || "—"})
            </button>
          ))}
        </div>
      )}

      {error && <p className="error" role="alert">{error}</p>}

      <h3>Weekly record</h3>
      {shown.length === 0 && <p className="hint">No week yet. Press “Add week” to start.</p>}
      {shown.length > 0 && (
        <div style={{ overflowX: "auto" }}>
          <table>
            <thead>
              <tr><th>Week</th><th>Date</th><th>Visit</th><th>Performance</th><th>Report</th><th>Supervisor's comment</th><th></th></tr>
            </thead>
            <tbody>
              {shown.map((w) => (
                <FragmentRow key={w.id} w={w} open={openId === w.id} onToggle={() => setOpenId(openId === w.id ? null : w.id)}
                  role={role} projectId={project.id} editable={isCurrent} run={run} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {isCurrent && <button type="button" onClick={addWeek}>+ Add week</button>}
    </div>
  );
}

function FragmentRow({ w, open, onToggle, role, projectId, editable, run }) {
  return (
    <>
      <tr>
        <td><strong>{w.weekNo}</strong></td>
        <td>{w.meetingDate || "—"}</td>
        <td>{VISIT_LABEL[w.visitStatus]}</td>
        <td>{cap(w.performance)}</td>
        <td>{w.report.submittedAt ? "Submitted" : "Not submitted"}</td>
        <td style={{ maxWidth: 260, whiteSpace: "pre-wrap" }}>{w.supervisorComment || "—"}</td>
        <td><button type="button" className="secondary" onClick={onToggle}>{open ? "Close" : "Open"}</button></td>
      </tr>
      {open && (
        <tr>
          <td colSpan={7}>
            <WeekDetail w={w} role={role} projectId={projectId} editable={editable} run={run} />
          </td>
        </tr>
      )}
    </>
  );
}

function WeekDetail({ w, role, projectId, editable, run }) {
  const locked = Boolean(w.reviewedAt);
  const [report, setReport] = useState({
    prevSummary: w.report.prevSummary || "",
    currentActivity: w.report.currentActivity || "",
    nextPlan: [0, 1, 2].map((i) => w.report.nextPlan[i] || ""),
  });
  const [review, setReview] = useState({
    visitStatus: w.visitStatus,
    meetingDate: w.meetingDate || "",
    performance: w.performance || "",
    comment: w.supervisorComment || "",
  });
  const setR = (key) => (e) => setReport((r) => ({ ...r, [key]: e.target.value }));
  const setV = (key) => (e) => setReview((r) => ({ ...r, [key]: e.target.value }));

  const canWrite = role === "member" && !locked && editable;

  return (
    <div className="subsection">
      <h4>Weekly progress report — week {w.weekNo}</h4>
      {w.report.submittedAt && (
        <p className="hint">Submitted by {w.report.submittedBy} on {new Date(w.report.submittedAt).toLocaleString()}</p>
      )}
      {canWrite ? (
        <form onSubmit={(e) => { e.preventDefault(); run(() => api.saveWeekReport(projectId, w.id, report), "Report saved. Your supervisor was notified."); }}>
          <label>
            A. Summary of works performed in the previous week
            <textarea value={report.prevSummary} onChange={setR("prevSummary")} />
          </label>
          <label>
            B. Description of current week's activity
            <textarea value={report.currentActivity} onChange={setR("currentActivity")} required />
          </label>
          <div>
            <strong>C. Proposed works for the next week</strong>
            {report.nextPlan.map((p, i) => (
              <input key={i} value={p} placeholder={`${i + 1}.`} style={{ display: "block", marginTop: 6 }}
                onChange={(e) => setReport((r) => ({ ...r, nextPlan: r.nextPlan.map((x, j) => (j === i ? e.target.value : x)) }))} />
            ))}
          </div>
          <button type="submit">{w.report.submittedAt ? "Update report" : "Submit report"}</button>
        </form>
      ) : (
        <div>
          <p><strong>A. Previous week:</strong> <span style={{ whiteSpace: "pre-wrap" }}>{w.report.prevSummary || "—"}</span></p>
          <p><strong>B. This week:</strong> <span style={{ whiteSpace: "pre-wrap" }}>{w.report.currentActivity || "—"}</span></p>
          <p><strong>C. Next week:</strong></p>
          {w.report.nextPlan.length ? <ol>{w.report.nextPlan.map((p, i) => <li key={i}>{p}</li>)}</ol> : <p className="hint">—</p>}
          {role === "member" && locked && <p className="hint">Your supervisor has reviewed this week, so the report is locked. Ask them to reopen it to make a change.</p>}
        </div>
      )}

      <h4>Supervisor's review</h4>
      {role === "supervisor" && editable ? (
        <form onSubmit={(e) => { e.preventDefault(); run(() => api.reviewWeek(projectId, w.id, review), "Review saved. The students were notified."); }}>
          <label>
            Visit
            <select value={review.visitStatus} onChange={setV("visitStatus")}>
              <option value="pending">Not yet marked</option>
              <option value="visited">Visited</option>
              <option value="not_visited">Not visited</option>
            </select>
          </label>
          <label>
            Date of the meeting
            <input type="date" value={review.meetingDate} onChange={setV("meetingDate")} />
          </label>
          <label>
            Performance
            <select value={review.performance} onChange={setV("performance")}>
              <option value="">Not rated</option>
              {PERFORMANCE.map((p) => <option key={p} value={p}>{cap(p)}</option>)}
            </select>
          </label>
          <label>
            Comment on weekly progress
            <textarea value={review.comment} onChange={setV("comment")} />
          </label>
          <button type="submit">Save review</button>{" "}
          {locked && <button type="button" className="secondary" onClick={() => run(() => api.reviewWeek(projectId, w.id, { reopen: true }), "Report reopened for the students.")}>Reopen report for editing</button>}{" "}
          {!w.report.submittedAt && !locked && (
            <button type="button" className="danger" onClick={() => run(() => api.deleteWeek(projectId, w.id), "Week removed.")}>Remove this week</button>
          )}
        </form>
      ) : (
        <div>
          <p><strong>Visit:</strong> {VISIT_LABEL[w.visitStatus]}{w.meetingDate ? ` · ${w.meetingDate}` : ""}</p>
          <p><strong>Performance:</strong> {cap(w.performance)}</p>
          <p><strong>Comment:</strong> <span style={{ whiteSpace: "pre-wrap" }}>{w.supervisorComment || "No comment yet."}</span></p>
        </div>
      )}
    </div>
  );
}
