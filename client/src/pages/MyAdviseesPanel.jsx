import { useEffect, useState } from "react";
import { api } from "../api/client";

import { useFlash } from "../ToastContext";
/** Advisor: search a student by roll, or see all the students placed under me. */
export default function MyAdviseesPanel() {
  const [list, setList] = useState(null);
  const [roll, setRoll] = useState("");
  const [found, setFound] = useState(null);
  const [error, setError] = useFlash("error");

  useEffect(() => {
    api.myAdvisees().then(setList).catch((err) => setError(err.message));
  }, []);

  async function handleSearch(e) {
    e.preventDefault();
    setError("");
    setFound(null);
    if (!roll.trim()) return;
    try {
      const rows = await api.myAdvisees(roll.trim());
      setFound(rows[0]);
    } catch (err) {
      setError(err.message);
    }
  }

  const detail = (s) => (
    <table>
      <tbody>
        <tr><th>Name</th><td>{s.name}</td></tr>
        <tr><th>Roll</th><td>{s.roll}</td></tr>
        <tr><th>Current CGPA</th><td>{s.cgpa ?? "No published result yet"}</td></tr>
        <tr><th>Batch</th><td>{s.batch}</td></tr>
        <tr><th>Current term</th><td>{s.term}</td></tr>
        <tr><th>Status</th><td>{s.status === "active" ? "Active" : "Inactive"}</td></tr>
      </tbody>
    </table>
  );

  return (
    <div className="panel">
      <h2>My advisees</h2>
      <form onSubmit={handleSearch}>
        <label>
          Search a student by roll
          <input value={roll} onChange={(e) => setRoll(e.target.value)} placeholder="e.g. 2207074" inputMode="numeric" />
        </label>
        <button type="submit">Search</button>
      </form>
      {found && detail(found)}

      <h3>All my students {list && `(${list.length})`}</h3>
      {list && list.length === 0 && <p className="hint">No student has been placed under you yet.</p>}
      {list && list.length > 0 && (
        <div style={{ overflowX: "auto" }}>
          <table>
            <thead><tr><th>Roll</th><th>Name</th><th>Batch</th><th>Term</th><th>Status</th><th>CGPA</th></tr></thead>
            <tbody>
              {list.map((s) => (
                <tr key={s.userId}><td>{s.roll}</td><td>{s.name}</td><td>{s.batch}</td><td>{s.term}</td><td>{s.status}</td><td>{s.cgpa ?? "—"}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
