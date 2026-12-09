import { useEffect, useState } from "react";
import { api } from "../api/client";

import { useFlash } from "../ToastContext";
/**
 * Main admin only: appoint department admins (one per department) and
 * administrative admins, or take their access away.
 *
 * Accounts can't be created from here — the person must already have a
 * verified faculty/staff account. Students can never become admins.
 */
export default function AdminAccounts() {
  const [accounts, setAccounts] = useState([]);
  const [departmentGroups, setDepartmentGroups] = useState(null);
  const [error, setError] = useFlash("error");
  const [message, setMessage] = useFlash("success");

  // appoint form
  const [query, setQuery] = useState("");
  const [candidates, setCandidates] = useState([]);
  const [picked, setPicked] = useState(null);
  const [level, setLevel] = useState("department");
  const [department, setDepartment] = useState("");

  function load() {
    api.adminAccounts().then(setAccounts).catch((err) => setError(err.message));
  }

  useEffect(() => {
    load();
    api.adminDepartments({ all: true }).then(setDepartmentGroups).catch(() => {});
  }, []);

  // search as the person types (after 2+ characters)
  useEffect(() => {
    if (query.trim().length < 2) {
      setCandidates([]);
      return undefined;
    }
    const t = setTimeout(() => {
      api.adminCandidates(query.trim()).then(setCandidates).catch(() => setCandidates([]));
    }, 250);
    return () => clearTimeout(t);
  }, [query]);

  async function appoint(e) {
    e.preventDefault();
    setError("");
    setMessage("");
    try {
      const r = await api.grantAdminAccess({
        userId: picked.id,
        level,
        department: level === "department" ? department : undefined,
      });
      setMessage(`${r.fullName} is now ${level === "department" ? `the admin of ${r.department}` : "an administrative admin"}. ${r.note}`);
      setPicked(null);
      setQuery("");
      setCandidates([]);
      setDepartment("");
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function revoke(a) {
    if (!window.confirm(`Remove admin access from ${a.full_name}? They go back to being ${a.previous_role === "faculty" ? "faculty" : "staff"}.`)) return;
    setError("");
    setMessage("");
    try {
      const r = await api.revokeAdminAccess(a.id);
      setMessage(r.message);
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  const typeLabel = (a) =>
    a.admin_level === "main"
      ? "Main admin"
      : a.admin_level === "administrative"
      ? "Administrative admin"
      : `Department admin — ${a.admin_department.replace(/^Department of /, "")}`;

  return (
    <section>
      <h3>Admin Accounts</h3>
      <p className="hint">
        <strong>Main admin</strong> (you): everything. <strong>Department admin</strong>: one per department, manages only
        that department. <strong>Administrative admin</strong>: university-level work such as whole-university notices,
        department heads, and routing rules.
      </p>

      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Type</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {accounts.map((a) => (
            <tr key={a.id}>
              <td>
                <strong>{a.full_name}</strong>
                <div className="hint">{a.email}</div>
              </td>
              <td>{typeLabel(a)}</td>
              <td>
                {a.admin_level !== "main" && (
                  <button type="button" className="secondary" onClick={() => revoke(a)}>
                    Remove access
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <h4>Appoint an admin</h4>
      <p className="hint">
        Find an existing faculty or staff account (they must have registered already). While someone is an admin they
        can't use faculty-only features such as taking attendance.
      </p>
      {!picked ? (
        <>
          <input
            className="filter-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by name or email…"
            aria-label="Search accounts"
          />
          {query.trim().length >= 2 && candidates.length === 0 && <p className="hint">No matching faculty or staff accounts.</p>}
          <ul className="candidate-list">
            {candidates.map((c) => (
              <li key={c.id}>
                <div>
                  <strong>{c.full_name}</strong>
                  <div className="hint">
                    {c.email} · {c.role}
                    {c.position ? ` · ${c.position}` : ""}
                  </div>
                </div>
                <button type="button" className="secondary" onClick={() => setPicked(c)}>
                  Select
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <form onSubmit={appoint}>
          <p>
            Appointing <strong>{picked.full_name}</strong> <span className="hint">({picked.email})</span>{" "}
            <button type="button" className="secondary" onClick={() => setPicked(null)}>
              Change
            </button>
          </p>
          <label>
            Type of admin
            <select value={level} onChange={(e) => setLevel(e.target.value)}>
              <option value="department">Department admin (one department)</option>
              <option value="administrative">Administrative admin (university-level)</option>
            </select>
          </label>
          {level === "department" && (
            <label>
              Department
              <select value={department} onChange={(e) => setDepartment(e.target.value)} required>
                <option value="">Choose department…</option>
                {departmentGroups?.faculties.map((g) => (
                  <optgroup key={g.faculty} label={g.faculty}>
                    {g.departments.map((d) => (
                      <option key={d.id} value={d.name}>
                        {d.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
                {departmentGroups?.institutes.length > 0 && (
                  <optgroup label="Institutes">
                    {departmentGroups.institutes.map((i) => (
                      <option key={i.id} value={i.name}>
                        {i.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
          )}
          <button type="submit" disabled={level === "department" && !department}>
            Make admin
          </button>
        </form>
      )}
    </section>
  );
}
