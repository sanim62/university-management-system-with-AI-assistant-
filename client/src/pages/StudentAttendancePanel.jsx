import { useEffect, useMemo, useState } from "react";
import { api } from "../api/client";
import Loader from "./Loader";

const TYPE_LABEL = { theory: "Theory", sessional: "Lab / Sessional", other: "Other" };
const NEAR_LIMIT = 5; // within this many points above the threshold counts as "close to the limit"

/** Works out how one course should be shown: its tone, label and bar colour. */
function statusOf(course, threshold) {
  if (course.dropped) return { tone: "idle", label: "Dropped" };
  if (course.classesHeld === 0) return { tone: "idle", label: "Not started" };
  if (course.percentage >= threshold + NEAR_LIMIT) return { tone: "ok", label: "Eligible" };
  if (course.percentage >= threshold) return { tone: "warn", label: "Eligible · close to the limit" };
  return { tone: "bad", label: "Not eligible" };
}

function formatDate(value) {
  if (!value) return null;
  const date = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function CourseCard({ course, threshold }) {
  const status = statusOf(course, threshold);
  const started = course.classesHeld > 0 && !course.dropped;
  const lastClass = formatDate(course.lastClassDate);
  return (
    <article className={`att-card tone-${status.tone}`}>
      <header>
        <div>
          <span className="att-code">{course.courseCode}</span>
          <h4>{course.title || "Untitled course"}</h4>
        </div>
        <span className={`att-status att-${status.tone}`}>{status.label}</span>
      </header>

      <div className="att-tags">
        <span className="badge badge-unrouted">{TYPE_LABEL[course.courseType] || "Course"}</span>
        {course.credit != null && <span className="badge badge-unrouted">{course.credit} credit</span>}
        {course.parts > 1 && <span className="badge badge-unrouted">Part {course.teacherPart} of {course.parts}</span>}
      </div>
      {course.teacherName && <p className="att-teacher">Taught by {course.teacherName}</p>}

      <div className="att-bar" role="img" aria-label={`${course.percentage}% attendance, ${threshold}% required`}>
        <span className="att-fill" style={{ width: `${started ? Math.min(course.percentage, 100) : 0}%` }} />
        <span className="att-mark" style={{ left: `${threshold}%` }} title={`${threshold}% required`} />
      </div>

      <footer>
        <div>
          <strong className={`att-percent att-${status.tone}`}>{started ? `${course.percentage}%` : "—"}</strong>
          <small>attendance</small>
        </div>
        <div>
          <strong>{course.presentCount}<span>/{course.classesHeld}</span></strong>
          <small>present / held</small>
        </div>
        <div>
          <strong>{course.classesHeld}<span>/{course.requiredClasses}</span></strong>
          <small>classes so far</small>
        </div>
      </footer>
      {lastClass && <p className="att-last">Last class: {lastClass}</p>}
    </article>
  );
}

export default function StudentAttendancePanel() {
  const [data, setData] = useState(null);
  const [term, setTerm] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .myAttendance()
      .then((result) => {
        setData(result);
        setTerm(result.currentTerm || result.terms[result.terms.length - 1]?.code || null);
      })
      .catch((err) => setError(err.message));
  }, []);

  const threshold = data?.passThreshold ?? 60;
  const termCourses = useMemo(() => (data ? data.courses.filter((c) => c.termCode === term) : []), [data, term]);
  const stats = useMemo(() => {
    const started = termCourses.filter((c) => c.classesHeld > 0 && !c.dropped);
    const eligible = started.filter((c) => c.percentage >= threshold);
    const average = started.length ? Math.round(started.reduce((sum, c) => sum + c.percentage, 0) / started.length) : null;
    return { total: termCourses.length, started: started.length, eligible: eligible.length, atRisk: started.length - eligible.length, average };
  }, [termCourses, threshold]);

  if (error) return <div className="panel"><p className="error" role="alert">{error}</p></div>;
  if (!data) return <div className="panel"><Loader label="Loading your attendance…" lines={3} /></div>;

  const activeTerm = data.terms.find((t) => t.code === term);

  return (
    <div className="panel att-panel">
      <h2>My Attendance</h2>
      <p className="hint">
        You need at least {threshold}% attendance (extra classes don't count toward this) to be eligible for the exam in each course.
        Choose a term to see its courses.
      </p>

      {data.terms.length === 0 ? (
        <p className="empty-state">No term is set on your account yet. Ask the admin to set your current term.</p>
      ) : (
        <>
          <div className="term-tabs" role="tablist" aria-label="Term">
            {data.terms.map((t) => (
              <button
                key={t.code}
                type="button"
                role="tab"
                aria-selected={t.code === term}
                className={`term-tab${t.code === term ? " active" : ""}`}
                onClick={() => setTerm(t.code)}
              >
                <strong>{t.code}</strong>
                {t.isCurrent && <span className="term-now">Current</span>}
              </button>
            ))}
          </div>

          <p className="att-term-title">
            {activeTerm?.label || `Term ${term}`}
            {activeTerm?.isCurrent && <span className="badge badge-approved">Your current term</span>}
          </p>

          <div className="att-stats">
            <div><strong>{stats.total}</strong><small>Courses</small></div>
            <div><strong className="att-ok">{stats.eligible}</strong><small>Eligible</small></div>
            <div><strong className={stats.atRisk ? "att-bad" : ""}>{stats.atRisk}</strong><small>Below {threshold}%</small></div>
            <div><strong>{stats.average == null ? "—" : `${stats.average}%`}</strong><small>Average</small></div>
          </div>

          {termCourses.length === 0 ? (
            <p className="empty-state">No courses have been added for {term} yet. They appear here once the admin sets up this term's courses.</p>
          ) : (
            <div className="att-grid">
              {termCourses.map((course) => (
                <CourseCard key={course.offeringTeacherId} course={course} threshold={threshold} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
