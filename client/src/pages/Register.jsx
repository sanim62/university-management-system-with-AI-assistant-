import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api/client";
import PasswordField from "./PasswordField";
import AuthShell, { AuthAlert, AuthBrand, SignupSteps } from "./AuthShell";

import { useFlash } from "../ToastContext";
const ROLES = [
  { id: "student", label: "Student" },
  { id: "faculty", label: "Faculty" },
  { id: "other", label: "Other staff" },
];

export default function Register() {
  const [role, setRole] = useState("student");
  const [form, setForm] = useState({
    fullName: "",
    email: "",
    password: "",
    roll: "",
    hallName: "",
    mobile: "",
    position: "",
    department: "",
  });
  const [error, setError] = useState("");
  const [message, setMessage] = useFlash("success");
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  const [departmentGroups, setDepartmentGroups] = useState(null); // { faculties: [...], institutes: [...] }
  const [halls, setHalls] = useState([]);
  const [positions, setPositions] = useState([]);
  const [refError, setRefError] = useState("");

  useEffect(() => {
    Promise.all([api.referenceDepartments(), api.referenceHalls(), api.referencePositions()])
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

  // Position choices differ per role, so a previous pick must not carry over.
  function chooseRole(next) {
    setRole(next);
    setForm((f) => ({ ...f, position: "" }));
  }

  // Arrow keys move between the roles, like any radio group.
  function handleRoleKey(e) {
    const dir = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!dir) return;
    e.preventDefault();
    const i = ROLES.findIndex((r) => r.id === role);
    const next = ROLES[(i + dir + ROLES.length) % ROLES.length];
    chooseRole(next.id);
    e.currentTarget.querySelector(`[data-role="${next.id}"]`)?.focus();
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setMessage("");
    setLoading(true);
    try {
      const payload = { ...form, role };
      const data = await api.register(payload);
      setMessage(data.message);
      navigate("/verify", { state: { email: form.email } });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  const relevantPositions = positions.filter((p) =>
    role === "faculty" ? true : p.category === "administrative"
  );

  return (
    <AuthShell>
      <div className="auth-page auth-card auth-page--wide">
        <AuthBrand />
        <SignupSteps current={1} />
        <h1>Create your account</h1>
        <p className="auth-intro">
          Your name must already be in the university's records, added by an admin. Only KUET
          academic emails are accepted.
        </p>
        {refError && (
          <AuthAlert tone="warning">
            Department, hall and position lists didn't load ({refError}). You can still register,
            but ask an admin to confirm the exact spelling used in your record.
          </AuthAlert>
        )}

        <form className="form-grid" onSubmit={handleSubmit}>
          <div className="span-2 field-group">
            <span className="field-label" id="role-label">I am a</span>
            <div className="auth-seg" role="radiogroup" aria-labelledby="role-label" onKeyDown={handleRoleKey}>
              {ROLES.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  role="radio"
                  data-role={r.id}
                  aria-checked={role === r.id}
                  tabIndex={role === r.id ? 0 : -1}
                  onClick={() => chooseRole(r.id)}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          <label className="span-2">
            Full name
            <input
              value={form.fullName}
              onChange={(e) => update("fullName", e.target.value)}
              autoComplete="name"
              required
            />
            <small className="field-hint">Must match your university record exactly.</small>
          </label>

          <label>
            KUET email
            <input
              type="email"
              value={form.email}
              onChange={(e) => update("email", e.target.value)}
              placeholder="you@student.kuet.ac.bd"
              autoComplete="email"
              required
            />
          </label>

          <PasswordField
            value={form.password}
            onChange={(v) => update("password", v)}
            autoComplete="new-password"
            minLength={8}
            hint="At least 8 characters."
          />

          <label className="span-2">
            Department / institute
            <select value={form.department} onChange={(e) => update("department", e.target.value)} required>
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

          {role === "student" && (
            <>
              <label>
                Roll number
                <input value={form.roll} onChange={(e) => update("roll", e.target.value)} required />
              </label>
              <label>
                Hall
                <select value={form.hallName} onChange={(e) => update("hallName", e.target.value)}>
                  <option value="">Select hall</option>
                  {halls.map((h) => (
                    <option key={h.id} value={h.name}>
                      {h.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="span-2">
                <span>Mobile number <span className="field-optional">(optional)</span></span>
                <input
                  type="tel"
                  value={form.mobile}
                  onChange={(e) => update("mobile", e.target.value)}
                  autoComplete="tel"
                />
              </label>
            </>
          )}

          {role !== "student" && (
            <label className="span-2">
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

          <div className="span-2 auth-messages">
            <AuthAlert tone="error">{error}</AuthAlert>
          </div>

          <button className="span-2" type="submit" disabled={loading} aria-busy={loading}>
            {loading ? "Creating account…" : "Create account"}
          </button>
        </form>

        <div className="auth-foot">
          <span>Already registered? <Link to="/login">Sign in</Link></span>
          <Link to="/verify-document">Verify a document</Link>
        </div>
      </div>
    </AuthShell>
  );
}
