import { useState, useEffect } from "react";
import { api } from "../../api/client";

import { useFlash } from "../../ToastContext";
export default function EquipmentBulkImportForm() {
  const [mode, setMode] = useState("file"); // "file" | "text"
  const [file, setFile] = useState(null);
  const [text, setText] = useState("");
  const [labRoom, setLabRoom] = useState("");
  const [department, setDepartment] = useState("");
  const [borrowProcedure, setBorrowProcedure] = useState("");
  const [contactPerson, setContactPerson] = useState("");
  const [result, setResult] = useState(null);
  const [error, setError] = useFlash("error");
  const [loading, setLoading] = useState(false);

  const [rooms, setRooms] = useState([]); // lab rooms registered for the chosen department
  const [newRoom, setNewRoom] = useState(false);

  const [departmentGroups, setDepartmentGroups] = useState(null);
  useEffect(() => {
    api.adminDepartments().then(setDepartmentGroups).catch(() => {});
  }, []);

  useEffect(() => {
    setLabRoom("");
    setNewRoom(false);
    if (!department) return setRooms([]);
    api.labRooms(department).then(setRooms).catch(() => setRooms([]));
  }, [department]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setResult(null);
    if (!labRoom) {
      setError("Lab room is required");
      return;
    }
    if (mode === "file" && !file) {
      setError("Choose a PDF, DOCX, or TXT file first");
      return;
    }
    if (mode === "text" && !text.trim()) {
      setError("Paste the equipment list text first");
      return;
    }

    setLoading(true);
    try {
      const data = await api.bulkUploadEquipment({
        file: mode === "file" ? file : null,
        text: mode === "text" ? text : null,
        labRoom,
        department,
        borrowProcedure,
        contactPerson,
      });
      setResult(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section>
      <h3>Bulk Import Equipment List</h3>
      <p className="hint">
        Upload an inventory sheet (PDF/DOCX/TXT) or paste its text. Gemini parses it into
        individual searchable items — including expanding grouped entries like "Soil/Water/pH
        Sensor" into each specific sensor — and adds them to Equipment Finder's search. All items
        in one upload are assumed to belong to the same lab room.
      </p>
      <div className="mode-toggle">
        <button type="button" className={mode === "file" ? "active" : ""} onClick={() => setMode("file")}>
          Upload file
        </button>
        <button type="button" className={mode === "text" ? "active" : ""} onClick={() => setMode("text")}>
          Paste text
        </button>
      </div>
      <form onSubmit={handleSubmit}>
        <label>
          Department (optional)
          <select value={department} onChange={(e) => setDepartment(e.target.value)}>
            <option value="">No specific department</option>
            {departmentGroups?.faculties.map((group) => (
              <optgroup key={group.faculty} label={group.faculty}>
                {group.departments.map((d) => (
                  <option key={d.id} value={d.name}>
                    {d.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <label>
          Lab Room (applies to every item in this upload)
          {department && rooms.length > 0 && !newRoom ? (
            <select
              value={labRoom}
              onChange={(e) => {
                if (e.target.value === "__new") { setNewRoom(true); setLabRoom(""); } else setLabRoom(e.target.value);
              }}
              required
            >
              <option value="">Select lab room</option>
              {rooms.map((r) => <option key={r.id} value={r.name}>{r.name}</option>)}
              <option value="__new">+ A lab room that is not in the list</option>
            </select>
          ) : (
            <input value={labRoom} onChange={(e) => setLabRoom(e.target.value)} placeholder="e.g. IoT Lab, Room 304" required />
          )}
        </label>
        {newRoom && rooms.length > 0 && (
          <button type="button" className="secondary" onClick={() => { setNewRoom(false); setLabRoom(""); }}>Choose from the list instead</button>
        )}
        {department && <p className="hint">Choose the department first: its lab rooms appear in the list. A new room name is added to the department's rooms.</p>}
        <label>
          Borrow Procedure (optional, applies to all items)
          <input value={borrowProcedure} onChange={(e) => setBorrowProcedure(e.target.value)} />
        </label>
        <label>
          Contact Person (optional)
          <input value={contactPerson} onChange={(e) => setContactPerson(e.target.value)} />
        </label>

        {mode === "file" ? (
          <label>
            File
            <input type="file" accept=".pdf,.docx,.txt" onChange={(e) => setFile(e.target.files?.[0] || null)} />
          </label>
        ) : (
          <label>
            Equipment list text
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} />
          </label>
        )}

        {result && (
          <div className="success" role="status">
            <p>
              Parsed {result.parsedItems} items, inserted {result.inserted}.{" "}
              {result.studentsNotified > 0 &&
                `Notified ${result.studentsNotified} student(s) who'd searched for one of these.`}
            </p>
            <ul className="hint">
              {result.items.slice(0, 10).map((it, i) => (
                <li key={i}>
                  {it.name} ({it.category}) — qty {it.quantity}
                </li>
              ))}
              {result.items.length > 10 && <li>...and {result.items.length - 10} more</li>}
            </ul>
          </div>
        )}
        <button type="submit" disabled={loading} aria-busy={loading}>
          {loading ? "Parsing and importing..." : "Import"}
        </button>
      </form>
    </section>
  );
}
