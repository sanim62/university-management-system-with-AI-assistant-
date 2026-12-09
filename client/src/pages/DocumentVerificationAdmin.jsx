import { useEffect, useState } from "react";
import { api, getAdminScope } from "../api/client";
import { StatusBadge, RequestDetail, formatDate } from "./verificationShared";

import { useFlash } from "../ToastContext";
const TERM_CODES = ["1-1", "1-2", "2-1", "2-2", "3-1", "3-2", "4-1", "4-2"];

/**
 * Admin-side document verification:
 *   1. Department heads — who verifies each department's notices
 *   2. Submit a notice — it goes to that department's head automatically
 *   3. Monitor every request; assign a reviewer by hand when nobody matched
 *   4. Fallback routing rules for university-wide documents
 */
export default function DocumentVerificationAdmin() {
  const [refreshKey, setRefreshKey] = useState(0);
  const bump = () => setRefreshKey((k) => k + 1);

  const [categories, setCategories] = useState([]);
  const [departmentGroups, setDepartmentGroups] = useState(null);
  const [heads, setHeads] = useState([]);

  // What this admin may do here: main = everything; administrative = university-level notices + managing
  // heads/rules; department = only their own department's notices.
  const scope = getAdminScope() || { level: "main" };
  const canManageRouting = scope.level !== "department";

  function loadCategories() {
    api.verificationCategories().then(setCategories).catch(() => {});
  }
  function loadHeads() {
    api.departmentHeads().then(setHeads).catch(() => {});
  }

  useEffect(() => {
    loadCategories();
    loadHeads();
    api.adminDepartments({ all: true }).then(setDepartmentGroups).catch(() => {});
  }, []);

  return (
    <section>
      <h3>Document Verification</h3>
      <p className="hint">
        {scope.level === "department"
          ? `Submit notices for ${scope.department}. Each goes to the head of your department, who opens it from their own account and clicks Verify; only then is it published to your department's students.`
          : scope.level === "administrative"
          ? "Submit whole-university notices, and manage who verifies what. A department's own notices are submitted by that department's admin and verified by its head."
          : "A notice for a department goes to that department's head. The head opens it from their own account and clicks Verify; only then is it published to that department's students. Step 1: assign each department's head. Step 2: submit notices."}
      </p>

      {canManageRouting && <DepartmentHeadsManager heads={heads} onChanged={() => { loadHeads(); bump(); }} />}
      <SubmitDocumentForm
        categories={categories}
        departmentGroups={departmentGroups}
        heads={heads}
        scope={scope}
        onSubmitted={bump}
      />
      <RequestMonitor refreshKey={refreshKey} scope={scope} />
      {canManageRouting && (
        <RoutingManager
          categories={categories}
          departmentGroups={departmentGroups}
          onCategoriesChanged={loadCategories}
          onRulesChanged={bump}
        />
      )}
    </section>
  );
}

function DepartmentSelect({ value, onChange, departmentGroups, anyLabel }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{anyLabel}</option>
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
  );
}

/* ------------------------------------------------------------------ */

function DepartmentHeadsManager({ heads, onChanged }) {
  const [reviewers, setReviewers] = useState([]);
  const [filter, setFilter] = useState("");
  const [error, setError] = useFlash("error");
  const [message, setMessage] = useFlash("success");

  useEffect(() => {
    api.verificationReviewers().then(setReviewers).catch(() => {});
  }, []);

  const shown = heads.filter((h) => h.department.toLowerCase().includes(filter.trim().toLowerCase()));
  const assigned = heads.filter((h) => h.user_id).length;

  async function assign(department, userId) {
    setError("");
    setMessage("");
    try {
      const r = await api.setDepartmentHead(department, Number(userId));
      const extra = [];
      if (r.movedPendingDocuments) extra.push(`${r.movedPendingDocuments} pending document(s) moved to them`);
      if (r.routedWaitingDocuments) extra.push(`${r.routedWaitingDocuments} waiting document(s) routed to them`);
      setMessage(`${r.head.name} is now head of ${department}.${extra.length ? ` ${extra.join("; ")}.` : ""}`);
      onChanged();
    } catch (err) {
      setError(err.message);
    }
  }

  async function remove(department) {
    if (!window.confirm(`Remove the head of ${department}? Notices already sent to them stay with them.`)) return;
    setError("");
    setMessage("");
    try {
      await api.removeDepartmentHead(department);
      onChanged();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="subsection">
      <h4>Department heads</h4>
      <p className="hint">
        The head of a department verifies every notice submitted for that department. Choose a faculty or staff
        account for each department ({assigned} of {heads.length} assigned). One person can head only one department,
        and nobody can verify their own upload.
      </p>
      <input
        className="filter-input"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        placeholder="Filter departments…"
        aria-label="Filter departments"
      />
      <table>
        <thead>
          <tr>
            <th>Department</th>
            <th>Head</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {shown.map((h) => (
            <HeadRow key={h.department} head={h} reviewers={reviewers} onAssign={assign} onRemove={remove} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function HeadRow({ head, reviewers, onAssign, onRemove }) {
  const [choice, setChoice] = useState("");
  // People from this department first, then everyone else.
  const sorted = [...reviewers].sort(
    (a, b) => Number(b.department === head.department) - Number(a.department === head.department)
  );
  return (
    <tr>
      <td>{head.department.replace(/^Department of /, "")}</td>
      <td>
        {head.head_name ? (
          <>
            <strong>{head.head_name}</strong>
            {head.head_position && <div className="hint">{head.head_position}</div>}
          </>
        ) : (
          <span className="hint">— not assigned —</span>
        )}
      </td>
      <td>
        <div className="row-actions">
          <select value={choice} onChange={(e) => setChoice(e.target.value)} aria-label={`Head of ${head.department}`}>
            <option value="">{head.head_name ? "Change to…" : "Choose head…"}</option>
            {sorted.map((r) => (
              <option key={r.id} value={r.id}>
                {r.full_name}
                {r.position ? ` — ${r.position}` : ` (${r.role})`}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!choice}
            onClick={() => {
              onAssign(head.department, choice);
              setChoice("");
            }}
          >
            {head.head_name ? "Change" : "Assign"}
          </button>
          {head.head_name && (
            <button type="button" className="secondary" onClick={() => onRemove(head.department)}>
              Remove
            </button>
          )}
        </div>
      </td>
    </tr>
  );
}

/* ------------------------------------------------------------------ */

function SubmitDocumentForm({ categories, departmentGroups, heads, scope, onSubmitted }) {
  const [form, setForm] = useState({
    title: "",
    docType: "notice",
    department: scope.level === "department" ? scope.department : "", // fixed for a department admin
    categoryId: "",
    section: "",
    session: "",
    yearSemester: "",
    addToKnowledgeBase: true,
  });
  const [file, setFile] = useState(null);
  const [message, setMessage] = useState("");
  const [messageIsWarning, setMessageIsWarning] = useState(false);
  const [error, setError] = useFlash("error");
  const [loading, setLoading] = useState(false);

  function update(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  // Who will be asked to verify this? Shown before submitting so there are no surprises.
  const head = heads.find((h) => h.department === form.department);
  let routingPreview;
  if (form.department && head?.head_name) {
    routingPreview = { ok: true, text: `Will be sent to ${head.head_name}, head of ${form.department}, for verification.` };
  } else if (form.department) {
    routingPreview = {
      ok: false,
      text: `${form.department} has no head assigned yet. Assign one above — until then this notice will wait.`,
    };
  } else {
    routingPreview = {
      ok: false,
      text: "Whole-university notice: it is routed by the fallback rules below (choose a category under More options), or you assign a reviewer by hand.",
    };
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setMessage("");
    if (!file) {
      setError("Choose a file first (PDF, DOCX, TXT, PNG or JPG)");
      return;
    }
    setLoading(true);
    try {
      const result = await api.submitForVerification(file, { ...form, addToKnowledgeBase: String(form.addToKnowledgeBase) });
      if (result.assignedReviewer) {
        setMessageIsWarning(false);
        setMessage(`Sent to ${result.assignedReviewer.name} for verification. They've been notified.`);
      } else {
        setMessageIsWarning(true);
        setMessage(
          "Submitted, but nobody is assigned to verify it yet. Assign a department head above, or open it in the list below and assign a reviewer."
        );
      }
      setForm((f) => ({ ...f, title: "" }));
      setFile(null);
      e.target.reset();
      onSubmitted();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="subsection">
      <h4>Submit a notice for verification</h4>
      <form onSubmit={handleSubmit}>
        <label>
          Title
          <input value={form.title} onChange={(e) => update("title", e.target.value)} maxLength={200} required />
        </label>
        <label>
          File (PDF, DOCX, TXT, PNG, JPG — max 15 MB)
          <input type="file" accept=".pdf,.docx,.txt,.png,.jpg,.jpeg" onChange={(e) => setFile(e.target.files?.[0] || null)} />
        </label>
        {scope.level === "main" ? (
          <label>
            Which department is this notice for?
            <DepartmentSelect
              value={form.department}
              onChange={(v) => update("department", v)}
              departmentGroups={departmentGroups}
              anyLabel="Whole university (all students)"
            />
          </label>
        ) : (
          <p>
            <span className="hint">This notice is for</span>
            <br />
            <strong>{scope.level === "department" ? scope.department : "The whole university (all students)"}</strong>
          </p>
        )}
        <p className={routingPreview.ok ? "success" : "hint warning"}>{routingPreview.text}</p>

        <label>
          Document type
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
          Only for one session? (optional, e.g. 2022)
          <input value={form.session} onChange={(e) => update("session", e.target.value)} />
        </label>
        <label>
          Only for one term? (optional)
          <select value={form.yearSemester} onChange={(e) => update("yearSemester", e.target.value)}>
            <option value="">All terms</option>
            {TERM_CODES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={form.addToKnowledgeBase}
            onChange={(e) => update("addToKnowledgeBase", e.target.checked)}
          />
          Also let the AI assistant answer questions from this notice (only for that department's students)
        </label>

        {scope.level !== "department" && (
        <details className="more-options">
          <summary>More options — fallback routing for whole-university documents</summary>
          <label>
            Category
            <select value={form.categoryId} onChange={(e) => update("categoryId", e.target.value)}>
              <option value="">None</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Section
            <select value={form.section} onChange={(e) => update("section", e.target.value)}>
              <option value="">All / no section</option>
              <option value="A">Section A</option>
              <option value="B">Section B</option>
            </select>
          </label>
        </details>
        )}

        {message && <p className={messageIsWarning ? "hint warning" : "success"}>{message}</p>}
        <button type="submit" disabled={loading} aria-busy={loading}>
          {loading ? "Submitting…" : "Submit for verification"}
        </button>
      </form>
    </div>
  );
}

/* ------------------------------------------------------------------ */

const STATUS_FILTERS = [
  { value: "", label: "All" },
  { value: "unrouted", label: "Needs a reviewer" },
  { value: "pending_review", label: "Pending review" },
  { value: "approved", label: "Verified" },
  { value: "rejected", label: "Rejected" },
];

function RequestMonitor({ refreshKey, scope }) {
  const [status, setStatus] = useState("");
  const [rows, setRows] = useState([]);
  const [error, setError] = useFlash("error");
  const [openId, setOpenId] = useState(null);

  function load() {
    api
      .verificationRequests(status)
      .then((data) => {
        setRows(data);
        setError("");
      })
      .catch((err) => setError(err.message));
  }

  useEffect(load, [status, refreshKey]);

  return (
    <div className="subsection">
      <h4>{scope.level === "department" ? `Verification requests for ${scope.department}` : "All verification requests"}</h4>
      <div className="mode-toggle">
        {STATUS_FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            className={status === f.value ? "active" : ""}
            onClick={() => setStatus(f.value)}
          >
            {f.label}
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <p className="hint">No requests{status ? " with this status" : ""} yet.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Document</th>
              <th>Scope</th>
              <th>Status</th>
              <th>Reviewer</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <FragmentRow key={r.id} row={r} open={openId === r.id} onToggle={() => setOpenId(openId === r.id ? null : r.id)} onChanged={load} />
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function FragmentRow({ row, open, onToggle, onChanged }) {
  return (
    <>
      <tr>
        <td>
          <strong>{row.title}</strong>
          <div className="hint">
            {formatDate(row.created_at)} · by {row.uploader_name}
          </div>
        </td>
        <td>
          {row.department || "Whole university"}
          <div className="hint">
            {row.category_name || ""}
            {row.section ? ` · Sec ${row.section}` : ""}
          </div>
        </td>
        <td>
          <StatusBadge status={row.status} />
        </td>
        <td>{row.reviewer_name || "—"}</td>
        <td>
          <button type="button" className="secondary" onClick={onToggle}>
            {open ? "Close" : "Open"}
          </button>
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={5} className="detail-cell">
            <RequestDetail id={row.id} onChanged={onChanged} />
          </td>
        </tr>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */

function RoutingManager({ categories, departmentGroups, onCategoriesChanged, onRulesChanged }) {
  const [rules, setRules] = useState([]);
  const [reviewers, setReviewers] = useState([]);
  const [error, setError] = useFlash("error");
  const [message, setMessage] = useFlash("success");

  const [newCategory, setNewCategory] = useState("");
  const [ruleForm, setRuleForm] = useState({ categoryId: "", department: "", section: "", reviewerUserId: "" });

  function loadRules() {
    api.verificationRules().then(setRules).catch((err) => setError(err.message));
  }

  useEffect(() => {
    loadRules();
    api.verificationReviewers().then(setReviewers).catch(() => {});
  }, []);

  async function addCategory(e) {
    e.preventDefault();
    setError("");
    setMessage("");
    try {
      await api.addVerificationCategory({ name: newCategory });
      setNewCategory("");
      onCategoriesChanged();
    } catch (err) {
      setError(err.message);
    }
  }

  async function removeCategory(c) {
    if (!window.confirm(`Delete the category "${c.name}"?`)) return;
    setError("");
    setMessage("");
    try {
      await api.deleteVerificationCategory(c.id);
      onCategoriesChanged();
    } catch (err) {
      setError(err.message);
    }
  }

  async function addRule(e) {
    e.preventDefault();
    setError("");
    setMessage("");
    try {
      const result = await api.addVerificationRule({
        ...ruleForm,
        categoryId: Number(ruleForm.categoryId),
        reviewerUserId: Number(ruleForm.reviewerUserId),
      });
      setMessage(
        result.routedWaitingDocuments > 0
          ? `Rule added. ${result.routedWaitingDocuments} waiting document(s) were routed automatically.`
          : "Rule added."
      );
      setRuleForm((f) => ({ ...f, department: "", section: "" }));
      loadRules();
      onRulesChanged();
    } catch (err) {
      setError(err.message);
    }
  }

  async function removeRule(id) {
    if (!window.confirm("Delete this routing rule? Documents already routed keep their reviewer.")) return;
    setError("");
    setMessage("");
    try {
      await api.deleteVerificationRule(id);
      loadRules();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="subsection">
      <h4>Fallback routing rules (whole-university documents)</h4>
      <p className="hint">
        Department notices go to the department head (above). These rules are only the fallback, for whole-university
        documents or a department with no head yet: "documents in this category go to this reviewer". Leave department
        or section blank for "any"; when several rules fit, the most specific wins. Nobody ever reviews their own upload.
      </p>

      {rules.length === 0 ? (
        <p className="hint">No fallback rules yet — such documents will wait for a reviewer to be assigned by hand.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Category</th>
              <th>Department</th>
              <th>Section</th>
              <th>Reviewer</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rules.map((r) => (
              <tr key={r.id}>
                <td>{r.category_name}</td>
                <td>{r.department || <span className="hint">any</span>}</td>
                <td>{r.section || <span className="hint">any</span>}</td>
                <td>
                  {r.reviewer_name}
                  {r.reviewer_position && <div className="hint">{r.reviewer_position}</div>}
                </td>
                <td>
                  <button type="button" className="secondary" onClick={() => removeRule(r.id)}>
                    Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h5>Add a routing rule</h5>
      <form onSubmit={addRule}>
        <label>
          Category
          <select value={ruleForm.categoryId} onChange={(e) => setRuleForm({ ...ruleForm, categoryId: e.target.value })} required>
            <option value="">Choose…</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Department
          <DepartmentSelect
            value={ruleForm.department}
            onChange={(v) => setRuleForm({ ...ruleForm, department: v })}
            departmentGroups={departmentGroups}
            anyLabel="Any department"
          />
        </label>
        <label>
          Section
          <select value={ruleForm.section} onChange={(e) => setRuleForm({ ...ruleForm, section: e.target.value })}>
            <option value="">Any section</option>
            <option value="A">Section A</option>
            <option value="B">Section B</option>
          </select>
        </label>
        <label>
          Reviewer
          <select
            value={ruleForm.reviewerUserId}
            onChange={(e) => setRuleForm({ ...ruleForm, reviewerUserId: e.target.value })}
            required
          >
            <option value="">Choose…</option>
            {reviewers.map((r) => (
              <option key={r.id} value={r.id}>
                {r.full_name}
                {r.position ? ` — ${r.position}` : ` (${r.role})`}
              </option>
            ))}
          </select>
        </label>
        <button type="submit">Add rule</button>
      </form>

      <h5>Categories</h5>
      <ul className="chip-list">
        {categories.map((c) => (
          <li key={c.id} title={c.description || ""}>
            {c.name}
            <button type="button" className="chip-x" aria-label={`Delete ${c.name}`} onClick={() => removeCategory(c)}>
              ×
            </button>
          </li>
        ))}
      </ul>
      <form onSubmit={addCategory} className="inline-form">
        <input value={newCategory} onChange={(e) => setNewCategory(e.target.value)} placeholder="New category name" maxLength={100} />
        <button type="submit" disabled={!newCategory.trim()}>
          Add category
        </button>
      </form>
    </div>
  );
}
