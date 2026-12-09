import { useState } from "react";
import { api } from "../../api/client";

import { useFlash } from "../../ToastContext";
export default function AnalyticsDashboard() {
  const [data, setData] = useState(null);
  const [error, setError] = useFlash("error");
  const [loading, setLoading] = useState(false);

  async function load() {
    setError("");
    setLoading(true);
    try {
      const result = await api.analyticsOverview();
      setData(result);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section>
      <h3>Analytics</h3>
      <button onClick={load} disabled={loading} aria-busy={loading}>
        {loading ? "Loading..." : data === null ? "Load analytics" : "Refresh"}
      </button>

      {data && (
        <>
          <div className="stat-grid">
            <div className="stat-card">
              <span className="stat-value">{data.totalQueries}</span>
              <span className="stat-label">Total queries</span>
            </div>
            <div className="stat-card">
              <span className="stat-value">{data.distinctUsers}</span>
              <span className="stat-label">Distinct users</span>
            </div>
            <div className="stat-card">
              <span className="stat-value">
                {data.unansweredRate !== null ? `${(data.unansweredRate * 100).toFixed(0)}%` : "—"}
              </span>
              <span className="stat-label">Unanswered rate</span>
            </div>
            <div className="stat-card">
              <span className="stat-value">{data.avgTopScore !== null ? data.avgTopScore : "—"}</span>
              <span className="stat-label">Avg. top relevance score</span>
            </div>
            <div className="stat-card">
              <span className="stat-value">
                {data.cacheHitRate !== null ? `${(data.cacheHitRate * 100).toFixed(0)}%` : "—"}
              </span>
              <span className="stat-label">Cache hit rate (Gemini calls saved)</span>
            </div>
          </div>

          <h4>Most asked questions</h4>
          {data.mostAskedQuestions.length === 0 ? (
            <p className="hint">No queries logged yet.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Question</th>
                  <th>Times asked</th>
                  <th>Distinct students</th>
                </tr>
              </thead>
              <tbody>
                {data.mostAskedQuestions.map((q, i) => (
                  <tr key={i}>
                    <td>{q.question}</td>
                    <td>{q.timesAsked}</td>
                    <td>{q.distinctStudents}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <h4>Recent unanswered questions</h4>
          {data.recentUnanswered.length === 0 ? (
            <p className="hint">Nothing unanswered recently.</p>
          ) : (
            <ul className="notification-list">
              {data.recentUnanswered.map((q, i) => (
                <li key={i}>
                  <strong>{q.query_text}</strong>
                  <p className="hint">
                    score: {q.top_score !== null ? Number(q.top_score).toFixed(2) : "n/a"} —{" "}
                    {new Date(q.created_at).toLocaleString()}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
