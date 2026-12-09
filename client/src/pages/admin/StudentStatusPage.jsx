import { useState, useEffect } from "react";
import { api } from "../../api/client";
import { TERM_CODES } from "./shared";

import { useFlash } from "../../ToastContext";
export default function StudentStatusForm() {
  const [roll, setRoll] = useState("");
  const [department, setDepartment] = useState("");
  const [student, setStudent] = useState(null); // looked-up current record
  const [section, setSection] = useState("");
  const [status, setStatus] = useState("active");
  const [editSession, setEditSession] = useState("");
  const [editTerm, setEditTerm] = useState("1-1");
  const [message, setMessage] = useFlash("success");
  const [error, setError] = useFlash("error");
  const [loading, setLoading] = useState(false);

  const [searchResults, setSearchResults] = useState(null); // roll-only fallback search
  const [searchError, setSearchError] = useFlash("error");
  const [fixDepartmentFor, setFixDepartmentFor] = useState(null); // row being corrected
  const [newDepartment, setNewDepartment] = useState("");

  const [departmentGroups, setDepartmentGroups] = useState(null);
  useEffect(() => {
    api.adminDepartments().then(setDepartmentGroups).catch(() => {});
  }, []);
  const allDepartments = departmentGroups
    ? [
        ...departmentGroups.faculties.flatMap((g) => g.departments.map((d) => d.name)),
        ...departmentGroups.institutes.map((inst) => inst.name),
      ]
    : [];

  async function handleLookup(e) {
    e.preventDefault();
    setError("");
    setMessage("");
    setStudent(null);
    setLoading(true);
    try {
      const data = await api.lookupStudent(roll, department);
      setStudent(data);
      setSection(data.section || "");
      setStatus(data.student_status);
      setEditSession(data.session || "");
      setEditTerm(data.year_semester || "1-1");
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleSearchByRollOnly() {
    setSearchError("");
    setSearchResults(null);
    if (!roll) {
      setSearchError("Enter a roll number first");
      return;
    }
    try {
      const data = await api.searchStudentByRoll(roll);
      setSearchResults(data);
    } catch (err) {
      setSearchError(err.message);
    }
  }

  async function handleFixDepartment(row) {
    setSearchError("");
    if (!newDepartment) {
      setSearchError("Select the correct department first");
      return;
    }
    try {
      const data = await api.setStudentDepartment(row.roll, row.department, newDepartment);
      setMessage(`Department corrected to "${data.department}" for ${data.full_name} (${data.roll}).`);
      setSearchResults(null);
      setFixDepartmentFor(null);
      setNewDepartment("");
      setDepartment(data.department);
    } catch (err) {
      setSearchError(err.message);
    }
  }

  async function handleSaveSection() {
    setError("");
    setMessage("");
    try {
      const data = await api.setStudentSection(roll, department, section || null);
      setMessage(`Section updated to "${data.section || "(none)"}" for ${data.full_name} (${data.roll}).`);
      setStudent((s) => ({ ...s, section: data.section }));
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleSaveAcademicInfo() {
    setError("");
    setMessage("");
    try {
      const data = await api.setStudentAcademicInfo(roll, department, {
        session: editSession || null,
        yearSemester: editTerm || null,
      });
      setMessage(`Session/term updated to "${data.session}" / "${data.year_semester}" for ${data.full_name} (${data.roll}).`);
      setStudent((s) => ({ ...s, session: data.session, year_semester: data.year_semester }));
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleSaveStatus() {
    setError("");
    setMessage("");
    try {
      const data = await api.setStudentStatus(roll, department, status);
      setMessage(`${data.full_name} (${data.roll}) is now ${data.student_status}.`);
      setStudent((s) => ({ ...s, student_status: data.student_status }));
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <section>
      <h3>Edit an Already-Registered Student</h3>
      <p className="hint">
        For students who registered before a section was assigned (or before this feature existed) —
        look them up by roll + department, then set/correct their section or active/inactive status
        directly. This edits their account, not a pre-verification record.
      </p>
      <form onSubmit={handleLookup}>
        <label>
          Roll
          <input value={roll} onChange={(e) => setRoll(e.target.value)} required />
        </label>
        <label>
          Department
          <select value={department} onChange={(e) => setDepartment(e.target.value)} required>
            <option value="">Select department</option>
            {allDepartments.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={loading} aria-busy={loading}>
          {loading ? "Looking up..." : "Look Up Student"}
        </button>
      </form>

      <button type="button" className="link-button" style={{ marginTop: "8px" }} onClick={handleSearchByRollOnly}>
        Can't find them? Search by roll only (across all departments)
      </button>

      {searchResults && searchResults.length === 0 && (
        <p className="hint">No account exists with that roll at all — check the roll number is correct.</p>
      )}

      {searchResults && searchResults.length > 0 && (
        <div style={{ marginTop: "10px" }}>
          <p className="hint">
            Found {searchResults.length} account(s) for this roll. If the department shown doesn't match
            the canonical list (e.g. it's an old free-text value like "Computer Science and Engineering"
            instead of "Department of Computer Science and Engineering"), correct it here:
          </p>
          {searchResults.map((row) => (
            <div key={row.id} className="admin-row">
              <p>
                <strong>{row.full_name}</strong> — stored department: <strong>"{row.department}"</strong> —
                session {row.session} — section {row.section || "(none)"} — status {row.student_status}
              </p>
              {fixDepartmentFor === row.id ? (
                <>
                  <select value={newDepartment} onChange={(e) => setNewDepartment(e.target.value)}>
                    <option value="">Select correct department</option>
                    {allDepartments.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                  <button type="button" onClick={() => handleFixDepartment(row)}>
                    Save
                  </button>
                  <button type="button" onClick={() => setFixDepartmentFor(null)}>
                    Cancel
                  </button>
                </>
              ) : (
                <button type="button" onClick={() => setFixDepartmentFor(row.id)}>
                  Fix department
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {student && (
        <div style={{ marginTop: "14px" }}>
          <p>
            Found: <strong>{student.full_name}</strong> ({student.roll}) — session:{" "}
            <strong>{student.session || "(none)"}</strong> — term: <strong>{student.year_semester || "(none)"}</strong> —
            section: <strong>{student.section || "(none)"}</strong> — status:{" "}
            <strong>{student.student_status}</strong>
          </p>

          <label>
            Section
            <select value={section} onChange={(e) => setSection(e.target.value)}>
              <option value="">No section</option>
              <option value="A">A</option>
              <option value="B">B</option>
            </select>
          </label>
          <button type="button" onClick={handleSaveSection}>
            Save Section
          </button>

          <label style={{ marginTop: "10px" }}>
            Session (admission batch year)
            <input value={editSession} onChange={(e) => setEditSession(e.target.value)} />
          </label>
          <label>
            Current Term
            <select value={editTerm} onChange={(e) => setEditTerm(e.target.value)}>
              {TERM_CODES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <button type="button" onClick={handleSaveAcademicInfo}>
            Save Session / Term
          </button>

          <label style={{ marginTop: "10px" }}>
            Status
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </label>
          <button type="button" onClick={handleSaveStatus}>
            Save Status
          </button>

        </div>
      )}
    </section>
  );
}
