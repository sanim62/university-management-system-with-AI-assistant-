import { useState, useEffect } from "react";
import { api } from "../../api/client";
import { TERM_CODES } from "./shared";

import { useFlash } from "../../ToastContext";
import { useToast } from "../../ToastContext";
export default function PromoteStudentsForm() {
  const [department, setDepartment] = useState("");
  const [session, setSession] = useState("");
  const [fromTerm, setFromTerm] = useState("1-1");
  const toast = useToast();
  const [error, setError] = useFlash("error");
  const [loading, setLoading] = useState(false);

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

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const data = await api.promoteStudents({ department, session, fromTerm });
      toast.success(`Promoted ${data.promotedCount} student(s) from ${data.fromTerm} to ${data.toTerm}.${data.repsEnded > 0 ? ` ${data.repsEnded} CR/ACR role(s) of the finished term were ended.` : ""}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section>
      <h3>Promote Students to Next Term</h3>
      <p className="hint">
        Once a batch has finished its exams for a term (e.g. all 1-1 students are done), use this to
        move every active student in that department + session + term to the next term in sequence
        (e.g. 1-1 → 1-2) in one action. A student who needs to repeat a term can be corrected
        individually from the Edit Student page.
      </p>
      <form onSubmit={handleSubmit}>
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
        <label>
          Session (admission batch, e.g. 2022)
          <input value={session} onChange={(e) => setSession(e.target.value)} required />
        </label>
        <label>
          Promote FROM term
          <select value={fromTerm} onChange={(e) => setFromTerm(e.target.value)}>
            {TERM_CODES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={loading} aria-busy={loading}>
          {loading ? "Promoting..." : "Promote This Batch"}
        </button>
      </form>
    </section>
  );
}
