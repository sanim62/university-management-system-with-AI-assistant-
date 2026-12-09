import { useState } from "react";
import { api } from "../../api/client";
import { useAllDepartments } from "./shared";

import { useFlash } from "../../ToastContext";
function AddCourseForm({ departments }) {
  const [form, setForm] = useState({ courseCode: "", title: "", credit: "", courseType: "theory", department: "" });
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
      await api.createCourse({ ...form, credit: Number(form.credit) });
      setMessage(`Course ${form.courseCode} saved.`);
      setForm({ courseCode: "", title: "", credit: "", courseType: "theory", department: form.department });
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div style={{ marginTop: "14px" }}>
      <h3>Add Curriculum Course</h3>
      <form onSubmit={handleSubmit}>
        <label>
          Course Code
          <input value={form.courseCode} onChange={(e) => update("courseCode", e.target.value)} placeholder="CSE 3101" required />
        </label>
        <label>
          Title (optional)
          <input value={form.title} onChange={(e) => update("title", e.target.value)} />
        </label>
        <label>
          Credit
          <input type="number" step="0.25" value={form.credit} onChange={(e) => update("credit", e.target.value)} required />
        </label>
        <label>
          Type
          <select value={form.courseType} onChange={(e) => update("courseType", e.target.value)}>
            <option value="theory">Theory</option>
            <option value="sessional">Sessional (Lab)</option>
            <option value="other">Other</option>
          </select>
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
        <button type="submit">Save Course</button>
      </form>
    </div>
  );
}

export default function AddCoursePage() {
  const departments = useAllDepartments();
  return <AddCourseForm departments={departments} />;
}
