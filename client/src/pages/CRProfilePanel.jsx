import { useEffect, useState } from "react";
import { api } from "../api/client";

import { useFlash } from "../ToastContext";
/** CR / ACR: see my role and keep my mobile, WhatsApp and Gmail up to date for teachers. */
export default function CRProfilePanel({ onSaved }) {
  const [info, setInfo] = useState(null);
  const [form, setForm] = useState({ mobile: "", whatsapp: "", contactEmail: "" });
  const [message, setMessage] = useFlash("success");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api
      .classRepMe()
      .then((data) => {
        setInfo(data);
        if (data.isRep) {
          setForm({
            mobile: data.profile.mobile || "",
            whatsapp: data.profile.whatsapp || "",
            contactEmail: data.profile.contactEmail || "",
          });
        }
      })
      .catch((err) => setError(err.message));
  }, []);

  async function handleSave(e) {
    e.preventDefault();
    setError("");
    setMessage("");
    setSaving(true);
    try {
      await api.updateCrContact(form);
      setMessage("Your contact details were saved. Teachers can now see them.");
      onSaved?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  if (error && !info) return <div className="panel"><p className="error" role="alert">{error}</p></div>;
  if (!info) return <div className="panel"><p className="hint">Loading...</p></div>;
  if (!info.isRep) return <div className="panel"><p className="hint">You are not a CR or ACR right now.</p></div>;

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  return (
    <div className="panel">
      <h2>{info.position === "CR" ? "Class Representative (CR)" : "Assistant Class Representative (ACR)"}</h2>
      <table>
        <tbody>
          <tr><th>Name</th><td>{info.profile.fullName}</td></tr>
          <tr><th>Roll</th><td>{info.profile.roll}</td></tr>
          <tr><th>Department</th><td>{info.department}</td></tr>
          <tr><th>Session / Term</th><td>{info.session} · {info.term}</td></tr>
          <tr><th>Section</th><td>{info.section || "—"}</td></tr>
          {info.partner && (
            <tr><th>{info.partner.position}</th><td>{info.partner.name} ({info.partner.roll})</td></tr>
          )}
        </tbody>
      </table>

      <h3>Contact details teachers will see</h3>
      <p className="hint">Your name, roll and section come from the university record and can't be changed here.</p>
      <form onSubmit={handleSave}>
        <label>
          Mobile number
          <input value={form.mobile} onChange={set("mobile")} placeholder="01XXXXXXXXX" inputMode="tel" />
        </label>
        <label>
          WhatsApp number
          <input value={form.whatsapp} onChange={set("whatsapp")} placeholder="01XXXXXXXXX" inputMode="tel" />
        </label>
        <label>
          Gmail
          <input type="email" value={form.contactEmail} onChange={set("contactEmail")} placeholder="name@gmail.com" />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" disabled={saving} aria-busy={saving}>{saving ? "Saving..." : "Save details"}</button>
      </form>
    </div>
  );
}
