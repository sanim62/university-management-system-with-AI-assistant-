import { useState } from "react";
import { api } from "../../api/client";
import { TERM_CODES, useAllDepartments } from "./shared";

import { useFlash } from "../../ToastContext";
function BatchManager({ departments }) {
  const [form, setForm] = useState({
    department: "",
    session: "",
    termCode: "3-1",
    examinationYear: new Date().getFullYear(),
  });
  const [batch, setBatch] = useState(null);
  const [csv, setCsv] = useState("roll,courseCode,grade\n");
  const [uploadResult, setUploadResult] = useState(null);
  const [message, setMessage] = useFlash("success");
  const [error, setError] = useFlash("error");
  const [batchList, setBatchList] = useState(null);

  function update(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  async function handleOpenBatch(e) {
    e.preventDefault();
    setError("");
    setMessage("");
    setUploadResult(null);
    try {
      const data = await api.createBatch({ ...form, examinationYear: Number(form.examinationYear) });
      setBatch(data);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleUploadGrades(e) {
    e.preventDefault();
    setError("");
    setUploadResult(null);
    try {
      const data = await api.uploadBatchGrades(batch.id, csv);
      setUploadResult(data);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleLock() {
    setError("");
    try {
      const data = await api.lockBatch(batch.id);
      setBatch((b) => ({ ...b, status: data.status }));
    } catch (err) {
      setError(err.message);
    }
  }

  async function handlePublish() {
    setError("");
    try {
      const data = await api.publishBatch(batch.id);
      setMessage(`Published — ${data.notified} student(s) notified.`);
      setBatch((b) => ({ ...b, status: "published" }));
    } catch (err) {
      setError(err.message);
    }
  }

  async function loadBatchList() {
    try {
      setBatchList(await api.listBatches());
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div style={{ marginTop: "20px" }}>
      <h3>Result Batches</h3>
      <p className="hint">Manage each batch through the draft → locked → published workflow.</p>
      <form onSubmit={handleOpenBatch}>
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
          Session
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
        <button type="submit">Open / Create Batch</button>
      </form>


      {batch && (
        <div style={{ marginTop: "14px" }}>
          <p>
            Batch #{batch.id} — status: <strong>{batch.status}</strong>
          </p>

          {batch.status === "draft" && (
            <form onSubmit={handleUploadGrades}>
              <label>
                Grades CSV (roll, courseCode, grade — course offerings must already exist)
                <textarea value={csv} onChange={(e) => setCsv(e.target.value)} rows={6} />
              </label>
              <button type="submit">Upload Grades</button>
            </form>
          )}

          {uploadResult && (
            <div className="hint">
              <p>Inserted: {uploadResult.inserted}</p>
              {uploadResult.skipped.length > 0 && (
                <ul>
                  {uploadResult.skipped.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {batch.status === "draft" && <button onClick={handleLock}>Lock Batch</button>}
          {batch.status === "locked" && <button onClick={handlePublish}>Publish Batch</button>}
          {batch.status === "published" && <p className="success" role="status">Published — students have been notified.</p>}
        </div>
      )}

      <div style={{ marginTop: "16px" }}>
        <button type="button" onClick={loadBatchList}>
          {batchList === null ? "Load all batches" : "Refresh"}
        </button>
        {batchList && batchList.length > 0 && (
          <table>
            <thead>
              <tr>
                <th>Department</th>
                <th>Session</th>
                <th>Term</th>
                <th>Year</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {batchList.map((b) => (
                <tr key={b.id}>
                  <td>{b.department}</td>
                  <td>{b.session}</td>
                  <td>{b.term_code}</td>
                  <td>{b.examination_year}</td>
                  <td>{b.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export default function ResultBatchesPage() {
  const departments = useAllDepartments();
  return <BatchManager departments={departments} />;
}
