import { useState, useEffect } from "react";
import { api, getAdminScope } from "../../api/client";
import { TERM_CODES } from "./shared";

import { useFlash } from "../../ToastContext";
export default function PreVerificationForm() {
  const scope = getAdminScope();
  const staffOnly = scope?.level === "administrative"; // university-level staff only: no students, no department
  const lockedDepartment = scope?.level === "department" ? scope.department : ""; // department admin: their own department
  const [role, setRole] = useState(staffOnly ? "other" : "student");
  const [form, setForm] = useState({
    fullName: "", roll: "", hallName: "", mobile: "", position: "", department: lockedDepartment, section: "",
    session: "", yearSemester: "1-1",
  });
  const [message, setMessage] = useFlash("success");
  const [error, setError] = useFlash("error");

  const [departmentGroups, setDepartmentGroups] = useState(null);
  const [halls, setHalls] = useState([]);
  const [positions, setPositions] = useState([]);
  const [refError, setRefError] = useState("");

  useEffect(() => {
    Promise.all([api.adminDepartments(), api.referenceHalls(), api.referencePositions()])
      .then(([deps, hallList, positionList]) => {
        setDepartmentGroups(deps);
        setHalls(hallList);
        setPositions(positionList);
      })
      .catch((err) => setRefError(err.message));
  }, []);

  function update(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setMessage("");
    try {
      await api.addPreVerification({ ...form, role });
      setMessage("Pre-verification record added.");
      setForm({
        fullName: "", roll: "", hallName: "", mobile: "", position: "", department: lockedDepartment, section: "",
        session: "", yearSemester: "1-1",
      });
    } catch (err) {
      setError(err.message);
    }
  }

  const relevantPositions = positions.filter((p) =>
    role === "faculty" ? true : p.category === "administrative"
  );

  return (
    <section>
      <h3>Add Identity Pre-Verification Record</h3>
      <p className="hint">
        No email is entered here — the person adds their own email when they register. Department,
        hall, and position are dropdowns (not free text) so they always match exactly what's used
        later for result delivery and notification targeting — a typo here would silently break both.
      </p>
      {refError && (
        <p className="error" role="alert">
          Could not load department/hall/position lists ({refError}). Check that migration
          005_academic_structure.sql has been run.
        </p>
      )}
      <form onSubmit={handleSubmit}>
        <label>
          Role
          <select value={role} onChange={(e) => setRole(e.target.value)}>
            {!staffOnly && <option value="student">Student</option>}
            {!staffOnly && <option value="faculty">Faculty</option>}
            <option value="other">Other staff</option>
          </select>
        </label>
        <label>
          Full Name
          <input value={form.fullName} onChange={(e) => update("fullName", e.target.value)} required />
        </label>

        {!staffOnly && (
        <label>
          Department / Institute
          <select value={form.department} onChange={(e) => update("department", e.target.value)}>
            <option value="">Select department or institute</option>
            {departmentGroups?.faculties.map((group) => (
              <optgroup key={group.faculty} label={group.faculty}>
                {group.departments.map((d) => (
                  <option key={d.id} value={d.name}>
                    {d.name}
                  </option>
                ))}
              </optgroup>
            ))}
            {departmentGroups?.institutes.length > 0 && (
              <optgroup label="Institutes">
                {departmentGroups.institutes.map((inst) => (
                  <option key={inst.id} value={inst.name}>
                    {inst.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        )}

        {role === "student" ? (
          <>
            <label>
              Roll
              <input value={form.roll} onChange={(e) => update("roll", e.target.value)} required />
            </label>
            <label>
              Hall Name
              <select value={form.hallName} onChange={(e) => update("hallName", e.target.value)}>
                <option value="">Select hall</option>
                {halls.map((h) => (
                  <option key={h.id} value={h.name}>
                    {h.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Mobile
              <input value={form.mobile} onChange={(e) => update("mobile", e.target.value)} />
            </label>
            <label>
              Section (leave blank if this department has no sections)
              <select value={form.section} onChange={(e) => update("section", e.target.value)}>
                <option value="">No section</option>
                <option value="A">A</option>
                <option value="B">B</option>
              </select>
            </label>
            <label>
              Session (admission batch year, e.g. 2022)
              <input value={form.session} onChange={(e) => update("session", e.target.value)} required />
            </label>
            <label>
              Current Term
              <select value={form.yearSemester} onChange={(e) => update("yearSemester", e.target.value)}>
                {TERM_CODES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          </>
        ) : (
          <label>
            Position
            <select value={form.position} onChange={(e) => update("position", e.target.value)} required>
              <option value="">Select position</option>
              {relevantPositions.map((p) => (
                <option key={p.id} value={p.name}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}

        <button type="submit">Add Record</button>
      </form>
    </section>
  );
}
