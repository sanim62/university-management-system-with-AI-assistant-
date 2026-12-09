import { useState } from "react";
import { api } from "../../api/client";
import { TERM_CODES, useAllDepartments } from "./shared";

import { useFlash } from "../../ToastContext";
function CreateOfferingForm({ departments }) {
  const [form, setForm] = useState({
    courseCode: "",
    department: "",
    session: "",
    termCode: "3-1",
    examinationYear: new Date().getFullYear(),
    teacher1: "",
    teacher2: "",
  });
  const [message, setMessage] = useFlash("success");
  const [error, setError] = useFlash("error");

  function update(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setMessage("");
    try {
      const teacherEmails = [form.teacher1, form.teacher2].filter(Boolean);
      const data = await api.createOffering({
        courseCode: form.courseCode,
        department: form.department,
        session: form.session,
        termCode: form.termCode,
        examinationYear: Number(form.examinationYear),
        teacherEmails,
      });
      setMessage(
        `Offering created for ${form.courseCode} (${form.termCode}, ${form.examinationYear}).` +
          (data.assignedTeachers.length ? ` Teachers: ${data.assignedTeachers.join(", ")}` : "")
      );
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div style={{ marginTop: "20px" }}>
      <h3>Create Course Offering</h3>
      <p className="hint">Up to 2 teachers — enter their registered faculty email. Leave the second blank if only one.</p>
      <form onSubmit={handleSubmit}>
        <label>
          Course Code
          <input value={form.courseCode} onChange={(e) => update("courseCode", e.target.value)} placeholder="CSE 3101" required />
        </label>
        <label>
          Department
          <select value={form.department} onChange={(e) => update("department", e.target.value)} required>
            <option value="">Select department</option>
            {departments.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
        <label>
          Session (admission batch, e.g. 2022)
          <input value={form.session} onChange={(e) => update("session", e.target.value)} required />
        </label>
        <label>
          Term
          <select value={form.termCode} onChange={(e) => update("termCode", e.target.value)}>
            {TERM_CODES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label>
          Examination Year
          <input type="number" value={form.examinationYear} onChange={(e) => update("examinationYear", e.target.value)} required />
        </label>
        <label>
          Teacher 1 email
          <input value={form.teacher1} onChange={(e) => update("teacher1", e.target.value)} placeholder="teacher@kuet.ac.bd" />
        </label>
        <label>
          Teacher 2 email (optional)
          <input value={form.teacher2} onChange={(e) => update("teacher2", e.target.value)} />
        </label>
        <button type="submit">Create Offering</button>
      </form>
    </div>
  );
}

export default function CourseOfferingsPage() {
  const departments = useAllDepartments();
  return <CreateOfferingForm departments={departments} />;
}
