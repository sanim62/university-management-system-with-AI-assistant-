import { useEffect, useMemo, useState } from "react";
import { api } from "../../api/client";
import { useDepartmentChoice } from "./shared";

import { useFlash } from "../../ToastContext";
const KINDS = [
  { id: "lab_assistant", label: "Lab Assistant" },
  { id: "medical_assistant", label: "Medical Assistant" },
  { id: "department_staff", label: "Department Staff" },
];

/**
 * Administrative admin: give a registered staff member a position in a department — Lab Assistant
 * (for one lab room), Medical Assistant or Department Staff — and manage the lab rooms.
 */
export default function StaffPositionsPage() {
  const { department, setDepartment, departments } = useDepartmentChoice();
  const [data, setData] = useState(null);
  const [kind, setKind] = useState("lab_assistant");
  const [search, setSearch] = useState("");
  const [userId, setUserId] = useState("");
  const [mobile, setMobile] = useState("");
  const [labRoomId, setLabRoomId] = useState("");
  const [roomName, setRoomName] = useState("");
  const [message, setMessage] = useFlash("success");
  const [error, setError] = useFlash("error");

  async function load(dep = department) {
    setData(await api.staffPositionsOverview(dep));
  }

  useEffect(() => {
    load().catch((err) => setError(err.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [department]);

  const candidates = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.candidates || []).filter((c) => !q || `${c.name} ${c.email} ${c.mobile || ""}`.toLowerCase().includes(q));
  }, [data, search]);

  async function run(action) {
    setError("");
    setMessage("");
    try {
      const result = await action();
      if (result?.message) setMessage(result.message);
      await load();
      return result;
    } catch (err) {
      setError(err.message);
    }
  }

  function pickStaff(id) {
    setUserId(id);
    const person = data.candidates.find((c) => String(c.userId) === id);
    if (person?.mobile) setMobile(person.mobile);
  }

  async function handleGive(e) {
    e.preventDefault();
    const result = await run(() => api.addStaffPosition({ userId: Number(userId), kind, department, mobile, labRoomId: kind === "lab_assistant" ? Number(labRoomId) : undefined }));
    if (result) { setUserId(""); setLabRoomId(""); }
  }

  return (
    <section>
      <h3>Staff Positions</h3>
      <p className="hint">
        A staff member first registers as <strong>Staff</strong>. Then give them a position here: <strong>Lab Assistant</strong> (for one lab
        room), <strong>Medical Assistant</strong> or <strong>Department Staff</strong>.
      </p>

      <label>
        Department
        <select value={department} onChange={(e) => setDepartment(e.target.value)}>
          <option value="">Select department</option>
          {departments.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
      </label>

      {department && data && (
        <>
          <div className="subsection">
            <h4>Lab rooms of {department}</h4>
            <p className="hint">Equipment is imported into a lab room, and a lab assistant handles borrow requests of the room assigned to them.</p>
            {data.rooms.length === 0 && <p className="hint">No lab room yet.</p>}
            <table>
              <tbody>
                {data.rooms.map((r) => (
                  <tr key={r.id}>
                    <td><strong>{r.name}</strong></td>
                    <td>{r.assistants} assistant(s)</td>
                    <td>{r.items} item(s)</td>
                    <td><button type="button" className="secondary" onClick={() => run(() => api.removeLabRoom(r.id))}>Remove</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="admin-row" style={{ gap: 8, flexWrap: "wrap", marginTop: 8 }}>
              <input value={roomName} onChange={(e) => setRoomName(e.target.value)} placeholder="New lab room, e.g. IoT Lab (Room 304)" />
              <button type="button" disabled={!roomName.trim()} onClick={() => run(async () => { const r = await api.addLabRoom({ department, name: roomName }); setRoomName(""); return { message: `${r.name} added.` }; })}>Add lab room</button>
            </div>
          </div>

          <div className="subsection">
            <h4>Give a position</h4>
            <form onSubmit={handleGive}>
              <label>
                Position
                <select value={kind} onChange={(e) => setKind(e.target.value)}>
                  {KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
                </select>
              </label>
              {kind === "lab_assistant" && (
                <label>
                  Lab room
                  <select value={labRoomId} onChange={(e) => setLabRoomId(e.target.value)} required>
                    <option value="">Select lab room</option>
                    {data.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </select>
                </label>
              )}
              <label>
                Find the staff member (name, email or mobile)
                <input value={search} onChange={(e) => setSearch(e.target.value)} />
              </label>
              <label>
                Staff member
                <select value={userId} onChange={(e) => pickStaff(e.target.value)} required>
                  <option value="">Select a registered staff account</option>
                  {candidates.map((c) => <option key={c.userId} value={c.userId}>{c.name}{c.mobile ? ` · ${c.mobile}` : ""}</option>)}
                </select>
              </label>
              <label>
                Mobile number
                <input value={mobile} onChange={(e) => setMobile(e.target.value)} inputMode="tel" placeholder="01XXXXXXXXX" required />
              </label>
              <button type="submit" disabled={kind === "lab_assistant" && data.rooms.length === 0}>Save position</button>
              {kind === "lab_assistant" && data.rooms.length === 0 && <p className="hint">Add a lab room first.</p>}
            </form>
          </div>

          {KINDS.map((k) => {
            const rows = data.positions.filter((p) => p.kind === k.id);
            return (
              <div key={k.id} className="subsection">
                <h4>{k.label}s of {department}</h4>
                {rows.length === 0 ? <p className="hint">None yet.</p> : (
                  <table>
                    <tbody>
                      {rows.map((p) => (
                        <tr key={p.id}>
                          <td><strong>{p.name}</strong></td>
                          {k.id === "lab_assistant" && <td>{p.labRoom}</td>}
                          <td>{p.mobile}</td>
                          <td><button type="button" className="danger" onClick={() => run(() => api.removeStaffPosition(p.id))}>Remove</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            );
          })}
        </>
      )}
    </section>
  );
}
