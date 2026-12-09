import { useState, useEffect } from "react";
import { api } from "../../api/client";

import { useFlash } from "../../ToastContext";
export default function DocumentUploadForm() {
  const [mode, setMode] = useState("text"); // "text" | "file"
  const [form, setForm] = useState({ title: "", docType: "notice", department: "", content: "" });
  const [file, setFile] = useState(null);
  const [message, setMessage] = useFlash("success");
  const [error, setError] = useFlash("error");
  const [loading, setLoading] = useState(false);

  const [departmentGroups, setDepartmentGroups] = useState(null);

  useEffect(() => {
    api.adminDepartments().then(setDepartmentGroups).catch(() => {});
  }, []);

  function update(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setMessage("");
    setLoading(true);
    try {
      let data;
      if (mode === "file") {
        if (!file) {
          setError("Choose a PDF, DOCX, or TXT file first");
          setLoading(false);
          return;
        }
        data = await api.uploadDocumentFile(file, {
          title: form.title,
          docType: form.docType,
          department: form.department,
        });
      } else {
        data = await api.uploadDocument(form);
      }
      setMessage(
        `Ingested: ${data.chunkCount} chunks, ${data.metadataNotified} notified by dept/session, ${data.interestNotified} notified by interest match.`
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section>
      <h3>Publish Notice / Upload Document</h3>
      <p className="hint">
        Publishes immediately, with no review. For documents that must be authenticated by the responsible
        authority first, use the Document Verification page instead.
      </p>
      <div className="mode-toggle">
        <button type="button" className={mode === "text" ? "active" : ""} onClick={() => setMode("text")}>
          Paste text
        </button>
        <button type="button" className={mode === "file" ? "active" : ""} onClick={() => setMode("file")}>
          Upload file (PDF/DOCX/TXT)
        </button>
      </div>
      <form onSubmit={handleSubmit}>
        <label>
          Title
          <input value={form.title} onChange={(e) => update("title", e.target.value)} required />
        </label>
        <label>
          Type
          <select value={form.docType} onChange={(e) => update("docType", e.target.value)}>
            <option value="notice">Notice</option>
            <option value="syllabus">Syllabus</option>
            <option value="policy">Policy</option>
            <option value="exam_question">Exam Question</option>
            <option value="publication">Publication</option>
            <option value="equipment">Equipment</option>
          </select>
        </label>
        <label>
          Department (optional — leave blank to notify all departments)
          <select value={form.department} onChange={(e) => update("department", e.target.value)}>
            <option value="">All departments</option>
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

        {mode === "text" ? (
          <label>
            Content
            <textarea
              value={form.content}
              onChange={(e) => update("content", e.target.value)}
              rows={6}
              required={mode === "text"}
            />
          </label>
        ) : (
          <label>
            File
            <input
              type="file"
              accept=".pdf,.docx,.txt"
              onChange={(e) => setFile(e.target.files?.[0] || null)}
            />
          </label>
        )}

        <button type="submit" disabled={loading} aria-busy={loading}>
          {loading ? "Publishing..." : "Publish"}
        </button>
      </form>
    </section>
  );
}
