import { useEffect, useState } from "react";
import { api } from "../api/client";
import Loader from "./Loader";

import { useFlash } from "../ToastContext";
export default function ResultsPanel() {
  const [terms, setTerms] = useState([]);
  const [error, setError] = useFlash("error");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .myResults()
      .then((data) => setTerms(data.terms))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <Loader label="Loading your results…" lines={3} />;

  const latest = terms[terms.length - 1];

  return (
    <div className="panel">
      <h2>My Results</h2>
      <p className="hint">Only your own results are ever shown here — matched by your roll and department.</p>

      {latest && (
        <div className="stat-grid">
          <div className="stat-card">
            <span className="stat-value">{latest.cgpa ?? "—"}</span>
            <span className="stat-label">Current CGPA</span>
          </div>
          <div className="stat-card">
            <span className="stat-value">{latest.totalEarnedCredit}</span>
            <span className="stat-label">Total earned credit</span>
          </div>
        </div>
      )}

      {terms.length === 0 ? (
        <p>No results published yet.</p>
      ) : (
        [...terms].reverse().map((term, i) => (
          <section key={i} style={{ marginTop: "20px" }}>
            <h3>
              Term {term.termCode} — {term.examinationYear}
            </h3>
            <table>
              <thead>
                <tr>
                  <th>Course</th>
                  <th>Title</th>
                  <th>Type</th>
                  <th>Credit</th>
                  <th>Grade</th>
                  <th>GP</th>
                </tr>
              </thead>
              <tbody>
                {term.courses.map((c, j) => (
                  <tr key={j}>
                    <td>{c.courseCode}</td>
                    <td>{c.title}</td>
                    <td>{c.courseType}</td>
                    <td>{c.credit.toFixed(2)}</td>
                    <td>
                      <strong>{c.grade}</strong>
                    </td>
                    <td>{c.gradePoint.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="stat-grid" style={{ marginTop: "10px" }}>
              <div className="stat-card">
                <span className="stat-value">{term.earnedCredit.toFixed(2)}</span>
                <span className="stat-label">Earned credit</span>
              </div>
              <div className="stat-card">
                <span className="stat-value">{term.weightedGp.toFixed(4)}</span>
                <span className="stat-label">Weighted GP</span>
              </div>
              <div className="stat-card">
                <span className="stat-value">{term.gpa}</span>
                <span className="stat-label">GPA (this term)</span>
              </div>
              <div className="stat-card">
                <span className="stat-value">{term.totalEarnedCredit.toFixed(2)}</span>
                <span className="stat-label">Total earned credit</span>
              </div>
              <div className="stat-card">
                <span className="stat-value">{term.cgpa}</span>
                <span className="stat-label">CGPA</span>
              </div>
            </div>
          </section>
        ))
      )}
    </div>
  );
}
