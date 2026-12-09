import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api/client";
import Loader from "./Loader";

import { useToast } from "../ToastContext";
const REQUIRED_CLASSES = 19;
const THRESHOLD = 60;
const TYPE_LABEL = { theory: "Theory", sessional: "Lab", other: "Other" };

/** Today's date in the teacher's own time zone, as YYYY-MM-DD. */
function today() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function dutyTitle(duty) {
  return `${duty.course_code}${duty.title ? ` — ${duty.title}` : ""}`;
}

/* ------------------------------------------------------------------ */
/* One duty = one course part, for one batch, in one term              */
/* ------------------------------------------------------------------ */
function DutyCard({ duty, onOpen }) {
  const held = Number(duty.classes_held);
  const progress = Math.min((held / REQUIRED_CLASSES) * 100, 100);
  return (
    <article className={`duty-card type-${duty.course_type}`}>
      <header>
        <span className="duty-type">{TYPE_LABEL[duty.course_type] || "Course"}</span>
        {Number(duty.parts) > 1 && <span className="badge badge-unrouted">Part {duty.teacher_order} of {duty.parts}</span>}
      </header>
      <h4>{duty.course_code}</h4>
      <p className="duty-title">{duty.title || "Untitled course"}</p>

      <dl className="duty-meta">
        <div><dt>Term</dt><dd>{duty.term_code}</dd></div>
        <div><dt>Batch</dt><dd>{duty.session}</dd></div>
        <div><dt>Students</dt><dd>{duty.student_count}</dd></div>
      </dl>

      <div className="att-bar" role="img" aria-label={`${held} of ${REQUIRED_CLASSES} classes held`}>
        <span className="att-fill" style={{ width: `${progress}%` }} />
      </div>
      <p className="duty-progress">
        <strong>{held}</strong> of {REQUIRED_CLASSES} classes held
        {duty.last_class_date && <span> · last on {formatDate(duty.last_class_date)}</span>}
      </p>

      <button type="button" onClick={() => onOpen(duty.offering_teacher_id)}>Open</button>
    </article>
  );
}

/* ------------------------------------------------------------------ */
/* Workspace for one duty: take attendance / history / summary         */
/* ------------------------------------------------------------------ */
function TakeAttendance({ duty, onSaved }) {
  const [section, setSection] = useState("");
  const [roster, setRoster] = useState(null);
  const [statuses, setStatuses] = useState({});
  const [classDate, setClassDate] = useState(today);
  const [isExtra, setIsExtra] = useState(false);
  const [saving, setSaving] = useState(false);
  const toast = useToast();
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");

  const loadRoster = useCallback(async () => {
    setError("");
    setRoster(null);
    try {
      const data = await api.attendanceRoster(duty.offering_teacher_id, section || undefined);
      setRoster(data);
      setStatuses(Object.fromEntries(data.map((s) => [s.roll, "present"])));
    } catch (err) {
      setError(err.message);
      setRoster([]);
    }
  }, [duty.offering_teacher_id, section]);

  useEffect(() => {
    loadRoster();
  }, [loadRoster]);

  const counts = useMemo(() => {
    const tally = { present: 0, absent: 0, dropped: 0 };
    Object.values(statuses).forEach((v) => { tally[v] = (tally[v] || 0) + 1; });
    return tally;
  }, [statuses]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return roster || [];
    return (roster || []).filter((s) => String(s.roll).toLowerCase().includes(q) || String(s.full_name || "").toLowerCase().includes(q));
  }, [roster, query]);

  function markAll(status) {
    setStatuses(Object.fromEntries((roster || []).map((s) => [s.roll, status])));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setSaving(true);
    try {
      const records = roster.map((s) => ({ roll: s.roll, status: statuses[s.roll] || "present" }));
      const data = await api.submitAttendanceClass({ offeringTeacherId: Number(duty.offering_teacher_id), classDate, isExtra, records });
      toast.success(`Saved. Classes held: ${data.classesHeld}/${data.requiredClasses}.${data.notifications?.checked ? ` ${data.notifications.notifiedCount} student(s) notified about their attendance.` : ""}`);
      onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const sections = duty.sections || [];

  return (
    <div className="duty-tab">
      {sections.length > 0 && (
        <div className="section-picker" role="group" aria-label="Section">
          <span>Section</span>
          <button type="button" className={`chip-btn${section === "" ? " active" : ""}`} onClick={() => setSection("")}>All</button>
          {sections.map((s) => (
            <button key={s} type="button" className={`chip-btn${section === s ? " active" : ""}`} onClick={() => setSection(s)}>{s}</button>
          ))}
        </div>
      )}

      {error && <p className="error" role="alert">{error}</p>}
      {roster === null && !error && <Loader label="Loading students…" lines={3} />}

      {roster && roster.length === 0 && !error && (
        <p className="empty-state">
          No active students found for {duty.department}, batch {duty.session}, term {duty.term_code}
          {section ? `, section ${section}` : ""}. A student appears here only when their department, admission batch and
          current term all match this course. If someone is missing, the admin can correct their batch or term under
          Edit Student.
        </p>
      )}

      {roster && roster.length > 0 && (
        <form onSubmit={handleSubmit} className="att-mobile">
          <div className="att-toolbar">
            <label>
              Class date
              <input type="date" value={classDate} onChange={(e) => setClassDate(e.target.value)} required />
            </label>
            <label className="check-row">
              <input type="checkbox" checked={isExtra} onChange={(e) => setIsExtra(e.target.checked)} />
              Extra class
              <small>Doesn't count toward the {REQUIRED_CLASSES}-class rule or the {THRESHOLD}% requirement</small>
            </label>
            <div className="att-quick">
              <button type="button" className="secondary" onClick={() => markAll("present")}>All present</button>
              <button type="button" className="secondary" onClick={() => markAll("absent")}>All absent</button>
            </div>
          </div>

          <input
            type="search"
            className="att-search"
            inputMode="search"
            placeholder="Search roll or name…"
            aria-label="Search students"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />

          <ul className="att-list">
            {shown.map((s) => (
              <li key={s.roll} className={`att-row st-${statuses[s.roll] || "present"}`}>
                <div className="att-who">
                  <span className="att-roll">{s.roll}</span>
                  <span className="att-name">{s.full_name}{s.section && <span className="roll-section">{s.section}</span>}</span>
                </div>
                <div className="seg" role="radiogroup" aria-label={`Attendance for ${s.full_name}`}>
                  {[["present", "Present"], ["absent", "Absent"], ["dropped", "Drop"]].map(([value, label]) => (
                    <label key={value} className={`seg-${value}${statuses[s.roll] === value ? " on" : ""}`}>
                      <input
                        type="radio"
                        name={`status-${duty.offering_teacher_id}-${s.roll}`}
                        checked={statuses[s.roll] === value}
                        onChange={() => setStatuses((prev) => ({ ...prev, [s.roll]: value }))}
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </li>
            ))}
            {shown.length === 0 && <li className="empty-state">No student matches “{query}”.</li>}
          </ul>

          <p className="hint">Saving a date that already has a class updates that class instead of adding a new one. “Drop” means the student dropped this course.</p>

          <div className="att-savebar">
            <div className="att-counter" aria-live="polite">
              <span className="c-present">{counts.present} present</span>
              <span className="c-absent">{counts.absent} absent</span>
              {counts.dropped > 0 && <span className="c-dropped">{counts.dropped} drop</span>}
              <span className="c-total">of {roster.length}</span>
            </div>
            <button type="submit" disabled={saving} aria-busy={saving}>{saving ? "Saving…" : "Save attendance"}</button>
          </div>
        </form>
      )}
    </div>
  );
}

function ClassHistory({ duty }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api.listAttendanceClasses(duty.offering_teacher_id).then(setRows).catch((err) => setError(err.message));
  }, [duty.offering_teacher_id]);

  if (error) return <p className="error" role="alert">{error}</p>;
  if (!rows) return <Loader label="Loading class history…" lines={3} />;
  if (rows.length === 0) return <p className="empty-state">No classes have been recorded for this course yet.</p>;
  let regular = 0;
  return (
    <div className="table-scroll">
      <table>
        <thead><tr><th>#</th><th>Date</th><th>Type</th><th>Present</th><th>Absent</th><th>Dropped</th></tr></thead>
        <tbody>
          {rows.map((row) => {
            if (!row.is_extra) regular += 1;
            return (
              <tr key={row.id}>
                <td>{row.is_extra ? "—" : regular}</td>
                <td>{formatDate(row.class_date)}</td>
                <td><span className={`badge ${row.is_extra ? "badge-pending" : "badge-approved"}`}>{row.is_extra ? "Extra" : "Regular"}</span></td>
                <td>{row.present_count}</td>
                <td>{row.absent_count}</td>
                <td>{row.dropped_count}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function AttendanceSummary({ duty }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api.attendanceSummary(duty.offering_teacher_id).then(setData).catch((err) => setError(err.message));
  }, [duty.offering_teacher_id]);

  if (error) return <p className="error" role="alert">{error}</p>;
  if (!data) return <Loader label="Loading summary…" lines={3} />;
  if (data.students.length === 0) return <p className="empty-state">No attendance has been recorded yet.</p>;
  const eligible = data.students.filter((s) => s.eligibleForExam).length;
  return (
    <>
      <div className="att-stats">
        <div><strong>{data.students.length}</strong><small>Students</small></div>
        <div><strong>{data.classesHeld}<span>/{data.requiredClasses}</span></strong><small>Classes held</small></div>
        <div><strong className="att-ok">{eligible}</strong><small>Eligible</small></div>
        <div><strong className={data.students.length - eligible ? "att-bad" : ""}>{data.students.length - eligible}</strong><small>Not eligible / dropped</small></div>
      </div>
      <div className="table-scroll">
        <table>
          <thead><tr><th>Roll</th><th>Name</th><th>Present</th><th>Attendance</th><th>Exam</th></tr></thead>
          <tbody>
            {data.students.map((s) => (
              <tr key={s.roll}>
                <td>{s.roll}</td>
                <td>{s.fullName}</td>
                <td>{s.presentCount}/{data.classesHeld}</td>
                <td>
                  <div className="mini-bar"><span style={{ width: `${Math.min(s.percentage, 100)}%` }} className={s.eligibleForExam ? "ok" : "bad"} /></div>
                  <small>{s.percentage}%</small>
                </td>
                <td>{s.dropped ? <span className="badge badge-unrouted">Dropped</span> : s.eligibleForExam ? <span className="badge badge-approved">Eligible</span> : <span className="badge badge-rejected">Not eligible</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function DutyWorkspace({ duty, onBack, onSaved }) {
  const [tab, setTab] = useState("take");
  return (
    <div className="duty-workspace">
      <button type="button" className="secondary back-btn" onClick={onBack}>← All my courses</button>
      <header className="duty-head">
        <div>
          <span className="duty-type">{TYPE_LABEL[duty.course_type] || "Course"}</span>
          <h3>{dutyTitle(duty)}</h3>
          <p>
            Term <strong>{duty.term_code}</strong> · Batch <strong>{duty.session}</strong> · {duty.department}
            {Number(duty.parts) > 1 && <> · Part {duty.teacher_order} of {duty.parts}</>} · {duty.student_count} students
          </p>
        </div>
        <div className="duty-count"><strong>{duty.classes_held}</strong><span>/{REQUIRED_CLASSES}</span><small>classes held</small></div>
      </header>

      <div className="tabs-row" role="tablist">
        {[["take", "Take attendance"], ["history", "Class history"], ["summary", "Summary"]].map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={`tab-btn${tab === id ? " active" : ""}`} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>

      {tab === "take" && <TakeAttendance duty={duty} onSaved={onSaved} />}
      {tab === "history" && <ClassHistory duty={duty} />}
      {tab === "summary" && <AttendanceSummary duty={duty} />}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* The panel: every duty, grouped by term and batch                    */
/* ------------------------------------------------------------------ */
export default function TeacherAttendancePanel() {
  const [duties, setDuties] = useState(null);
  const [error, setError] = useState("");
  const [activeId, setActiveId] = useState(null);
  const [termFilter, setTermFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");

  const refresh = useCallback(() => api.myOfferings().then(setDuties).catch((err) => setError(err.message)), []);
  useEffect(() => { refresh(); }, [refresh]);

  const terms = useMemo(() => {
    const seen = new Map();
    (duties || []).forEach((d) => seen.set(d.term_code, Number(d.term_order) || 99));
    return [...seen.entries()].sort((a, b) => a[1] - b[1]).map(([code]) => code);
  }, [duties]);

  const visible = useMemo(
    () => (duties || []).filter((d) => (termFilter === "all" || d.term_code === termFilter) && (typeFilter === "all" || d.course_type === typeFilter)),
    [duties, termFilter, typeFilter]
  );

  // Group the visible duties: one block per term + batch, so each batch's courses sit together.
  const groups = useMemo(() => {
    const map = new Map();
    visible.forEach((d) => {
      const key = `${d.term_code}|${d.session}|${d.department}`;
      if (!map.has(key)) map.set(key, { key, term: d.term_code, termOrder: Number(d.term_order) || 99, session: d.session, department: d.department, items: [] });
      map.get(key).items.push(d);
    });
    return [...map.values()].sort((a, b) => a.termOrder - b.termOrder || String(b.session).localeCompare(String(a.session)));
  }, [visible]);

  if (error && !duties) return <div className="panel"><p className="error" role="alert">{error}</p></div>;
  if (!duties) return <div className="panel"><Loader label="Loading your courses…" lines={3} /></div>;

  const active = duties.find((d) => String(d.offering_teacher_id) === String(activeId));
  if (active) {
    return (
      <div className="panel">
        <DutyWorkspace duty={active} onBack={() => setActiveId(null)} onSaved={refresh} />
      </div>
    );
  }

  const batches = new Set(duties.map((d) => `${d.department}|${d.session}`)).size;
  const heldTotal = duties.reduce((sum, d) => sum + Number(d.classes_held), 0);
  const labCount = duties.filter((d) => d.course_type === "sessional").length;

  return (
    <div className="panel">
      <h2>Take Attendance</h2>
      <p className="hint">
        Every course you teach is listed here, whatever the term or batch. Open one to take attendance, review past
        classes or see who is eligible for the exam. If a course is split between two teachers, you only see your own part.
      </p>

      {duties.length === 0 ? (
        <p className="empty-state">You haven't been assigned to any course yet. The admin assigns teachers when setting up course offerings.</p>
      ) : (
        <>
          <div className="att-stats">
            <div><strong>{duties.length}</strong><small>Courses</small></div>
            <div><strong>{terms.length}</strong><small>Terms</small></div>
            <div><strong>{batches}</strong><small>Batches</small></div>
            <div><strong>{heldTotal}</strong><small>Classes held · {labCount} lab</small></div>
          </div>

          <div className="filter-row">
            <div className="chip-group" role="group" aria-label="Filter by term">
              <span>Term</span>
              <button type="button" className={`chip-btn${termFilter === "all" ? " active" : ""}`} onClick={() => setTermFilter("all")}>All</button>
              {terms.map((t) => (
                <button key={t} type="button" className={`chip-btn${termFilter === t ? " active" : ""}`} onClick={() => setTermFilter(t)}>{t}</button>
              ))}
            </div>
            <div className="chip-group" role="group" aria-label="Filter by type">
              <span>Type</span>
              {[["all", "All"], ["theory", "Theory"], ["sessional", "Lab"]].map(([value, label]) => (
                <button key={value} type="button" className={`chip-btn${typeFilter === value ? " active" : ""}`} onClick={() => setTypeFilter(value)}>{label}</button>
              ))}
            </div>
          </div>

          {groups.length === 0 && <p className="empty-state">No courses match these filters.</p>}
          {groups.map((group) => (
            <section key={group.key} className="duty-group">
              <h3>
                <span className="term-pill">{group.term}</span>
                Batch {group.session} · {group.department}
                <small>{group.items.length} {group.items.length === 1 ? "course" : "courses"}</small>
              </h3>
              <div className="duty-grid">
                {group.items.map((duty) => (
                  <DutyCard key={duty.offering_teacher_id} duty={duty} onOpen={setActiveId} />
                ))}
              </div>
            </section>
          ))}
        </>
      )}
    </div>
  );
}
