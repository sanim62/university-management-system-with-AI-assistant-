import { useEffect, useMemo, useState } from "react";
import { api } from "../api/client";
import NavIcon from "./NavIcons";
import Loader from "./Loader";

function initials(name = "") {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase() || "K";
}

function roleName(user) {
  if (user.role === "admin") {
    if (user.adminLevel === "department") return "Department administrator";
    if (user.adminLevel === "administrative") return "Administrative administrator";
    return "Main administrator";
  }
  return user.role === "other" ? "University staff" : user.role[0].toUpperCase() + user.role.slice(1);
}

const FEATURE_META = {
  ask: { title: "AI University Assistant", description: "Ask about academic rules, notices, courses and university services.", eyebrow: "RAG + Gemini", tone: "violet", icon: "ask", action: "Open assistant" },
  notifications: { title: "Notifications", description: "Stay informed about notices, results, reviews and updates relevant to you.", eyebrow: "Your updates", tone: "blue", icon: "notifications", action: "View notifications" },
  results: { title: "Academic results", description: "Privately access your published grades and semester performance.", eyebrow: "Student records", tone: "cyan", icon: "results", action: "View my results" },
  attendance: { title: "My attendance", description: "Track course attendance and exam eligibility in one place.", eyebrow: "Academics", tone: "green", icon: "attendance", action: "Check attendance" },
  "take-attendance": { title: "Take attendance", description: "Open your course rosters and record class attendance.", eyebrow: "Faculty tools", tone: "green", icon: "take-attendance", action: "Manage attendance" },
  official: { title: "Official documents", description: "Browse verified university documents and department notices.", eyebrow: "Knowledge hub", tone: "rose", icon: "official", action: "Browse documents" },
  equipment: { title: "Equipment finder", description: "Discover lab equipment with semantic search and request to borrow available items.", eyebrow: "Lab resources", tone: "orange", icon: "equipment", action: "Find equipment" },
  "borrow-desk": { title: "Borrow desk", description: "Review equipment requests and hand items over after matching the student's roll number.", eyebrow: "Lab operations", tone: "orange", icon: "borrow-desk", action: "Open borrow desk" },
  "class-notices": { title: "Class notices", description: "CT, lab, project and class notices from your class representatives.", eyebrow: "Your class", tone: "blue", icon: "class-notices", action: "Read notices" },
  "cr-notices": { title: "Publish class notice", description: "Send CT, lab, project and class notices to your classmates.", eyebrow: "CR / ACR tools", tone: "violet", icon: "cr-notices", action: "Publish a notice" },
  "cr-profile": { title: "CR / ACR profile", description: "Keep your mobile, WhatsApp and Gmail up to date for teachers.", eyebrow: "CR / ACR tools", tone: "cyan", icon: "cr-profile", action: "Update my details" },
  "class-reps": { title: "CR & ACR", description: "See the representatives of the classes you teach and how to reach them.", eyebrow: "Faculty tools", tone: "green", icon: "class-reps", action: "View CR & ACR" },
  advisees: { title: "My advisees", description: "Search a student by roll and see their CGPA, batch, term and status.", eyebrow: "Advisor tools", tone: "blue", icon: "advisees", action: "Open advisees" },
  "supervised-projects": { title: "Supervised projects", description: "Review the weekly reports and meetings of the groups under you.", eyebrow: "Supervisor tools", tone: "violet", icon: "projects", action: "Open projects" },
  projects: { title: "Projects", description: "Submit the project form, then keep your weekly record with your supervisor.", eyebrow: "Thesis and system development project", tone: "cyan", icon: "projects", action: "Open projects" },
  absence: { title: "Absence issue", description: "Send a medical or other absence request to your advisor and department head.", eyebrow: "Your studies", tone: "orange", icon: "absence", action: "Open absence issue" },
  "absence-requests": { title: "Absence requests", description: "Read students' absence mails and approve or decline them.", eyebrow: "Head and advisor tools", tone: "rose", icon: "absence-requests", action: "Open requests" },
  "medical-papers": { title: "Medical papers", description: "Review the medical papers sent by your department's students.", eyebrow: "Medical assistant tools", tone: "green", icon: "medical-papers", action: "Open papers" },
  review: { title: "Document review queue", description: "Review submitted documents and complete the department verification workflow.", eyebrow: "Approval workflow", tone: "orange", icon: "review", action: "Open review queue" },
  admin: { title: "Administration", description: "Manage university records, academic information, notices and system access.", eyebrow: "Control center", tone: "violet", icon: "admin", action: "Open administration" },
};

export default function OverviewPanel({ user, features, onNavigate }) {
  const [notifications, setNotifications] = useState([]);
  const [studentSummary, setStudentSummary] = useState(null);
  const [analytics, setAnalytics] = useState(null);
  const [dataState, setDataState] = useState("loading");

  useEffect(() => {
    let active = true;
    async function loadOverview() {
      const jobs = [api.notifications().catch(() => [])];
      if (user.role === "student") {
        jobs.push(api.myResults().catch(() => null));
        jobs.push(api.myAttendance().catch(() => null));
      } else if (user.role === "admin" && user.adminLevel !== "department") {
        jobs.push(api.analyticsOverview().catch(() => null));
      }
      const results = await Promise.all(jobs);
      if (!active) return;
      setNotifications(Array.isArray(results[0]) ? results[0] : []);
      if (user.role === "student") {
        const resultData = results[1];
        const attendanceData = results[2];
        const terms = resultData?.terms || [];
        const latest = terms.length ? terms[terms.length - 1] : null;
        // Only this term's courses, and only those that have actually started, count here.
        const courses = (attendanceData?.courses || []).filter((course) => course.termCode === attendanceData?.currentTerm);
        const started = courses.filter((course) => course.classesHeld > 0 && !course.dropped);
        const averageAttendance = started.length
          ? Math.round(started.reduce((sum, course) => sum + Number(course.percentage || 0), 0) / started.length)
          : null;
        setStudentSummary({ cgpa: latest?.cgpa ?? null, term: latest ? `${latest.termCode} · ${latest.examinationYear}` : null, courses: courses.length, averageAttendance });
      } else if (user.role === "admin") {
        setAnalytics(results[1] || null);
      }
      setDataState("ready");
    }
    loadOverview();
    return () => { active = false; };
  }, [user.role, user.adminLevel]);

  const unreadCount = useMemo(() => notifications.filter((item) => !item.is_read).length, [notifications]);
  const recentNotifications = notifications.slice(0, 3);
  const availableFeatures = features.filter((feature) => FEATURE_META[feature.id]);

  return (
    <div className="overview-page">
      <section className="welcome-banner">
        <div className="welcome-copy">
          <h2>Welcome back, {user.fullName?.split(" ")[0] || "there"}</h2>
          <p>Your university workspace, connected to trusted academic knowledge and AI-powered assistance.</p>
          <div className="welcome-actions">
            <button type="button" className="primary-action btn-gradient" onClick={() => onNavigate("ask")}>
              <NavIcon name="ask" size={17} /> Ask the AI assistant <span aria-hidden="true"><NavIcon name="arrow" size={14} /></span>
            </button>
            <span className="welcome-caption">Answers grounded in university documents</span>
          </div>
        </div>
        <div className="welcome-art" aria-hidden="true">
          <div className="solar">
            <span className="solar-glow" />
            <div className="solar-turn">
              <div className="solar-orbit o1"><div className="solar-ring"><i className="planet p1" /></div></div>
              <div className="solar-orbit o2"><div className="solar-ring"><i className="planet p2" /></div></div>
              <div className="solar-orbit o3"><div className="solar-ring"><i className="planet p3" /></div></div>
              <div className="solar-orbit o4"><div className="solar-ring"><i className="planet p4" /></div></div>
              <div className="solar-sun"><span>KUET</span><small>RAG AI</small></div>
            </div>
          </div>
        </div>
      </section>

      <section className="overview-profile-row">
        <div className="profile-summary">
          <div className="profile-avatar">{initials(user.fullName)}</div>
          <div className="profile-info">
            <strong>{user.fullName}</strong>
            <span>{roleName(user)}{user.department ? ` · ${user.department}` : ""}</span>
          </div>
        </div>
        <div className="profile-identity">
          {user.roll && <span><small>Roll</small>{user.roll}</span>}
          <span><small>Account</small><b className="verified-label"><NavIcon name="verified" size={15} /> Verified</b></span>
        </div>
      </section>

      <section className="overview-section-heading">
        <h3>Quick access</h3>
        <span className="section-hint">Tools available for your account</span>
      </section>

      <section className="feature-grid">
        {availableFeatures.map((feature) => {
          const meta = FEATURE_META[feature.id];
          return (
            <button type="button" className={`feature-card tone-${meta.tone}`} key={feature.id} onClick={() => onNavigate(feature.id)}>
              <div className="feature-card-top"><span className="feature-icon"><NavIcon name={meta.icon} size={20} /></span><span className="feature-eyebrow">{meta.eyebrow}</span></div>
              <strong>{meta.title}</strong>
              <p>{meta.description}</p>
              <span className="feature-link">{meta.action}<b aria-hidden="true"><NavIcon name="arrow" size={14} /></b></span>
            </button>
          );
        })}
      </section>

      <section className="overview-bottom-grid">
        <div className="surface-card overview-insights">
          <div className="card-heading"><div><h3>{user.role === "student" ? "Academic snapshot" : user.role === "admin" ? "RAG activity" : "Your university feed"}</h3></div><span className="status-pill"><i /> Connected</span></div>
          {user.role === "student" ? (
            <div className="snapshot-grid">
              <div className="snapshot-item tone-green"><span>Latest CGPA</span><strong>{studentSummary?.cgpa ?? "—"}</strong><small>{studentSummary?.term || "No published result yet"}</small></div>
              <div className="snapshot-item tone-blue"><span>Courses tracked</span><strong>{studentSummary?.courses ?? "—"}</strong><small>Attendance records</small></div>
              <div className="snapshot-item tone-orange"><span>Average attendance</span><strong>{studentSummary?.averageAttendance == null ? "—" : `${studentSummary.averageAttendance}%`}</strong><small>Across recorded courses</small></div>
              <div className="snapshot-item tone-rose"><span>Unread updates</span><strong>{dataState === "loading" ? "…" : unreadCount}</strong><small>Notifications for you</small></div>
            </div>
          ) : user.role === "admin" && user.adminLevel !== "department" ? (
            <div className="snapshot-grid">
              <div className="snapshot-item tone-violet"><span>Assistant queries</span><strong>{analytics?.totalQueries ?? "—"}</strong><small>Total recorded questions</small></div>
              <div className="snapshot-item tone-blue"><span>Active users</span><strong>{analytics?.distinctUsers ?? "—"}</strong><small>Users who asked the assistant</small></div>
              <div className="snapshot-item tone-cyan"><span>Average retrieval score</span><strong>{analytics?.avgTopScore == null ? "—" : `${Math.round(analytics.avgTopScore * 100)}%`}</strong><small>Top retrieved match</small></div>
              <div className="snapshot-item tone-rose"><span>Unread updates</span><strong>{dataState === "loading" ? "…" : unreadCount}</strong><small>Administrative notifications</small></div>
            </div>
          ) : (
            <div className="snapshot-grid">
              <div className="snapshot-item tone-rose"><span>Unread updates</span><strong>{dataState === "loading" ? "…" : unreadCount}</strong><small>Notifications for you</small></div>
              <div className="snapshot-item tone-blue"><span>Available tools</span><strong>{availableFeatures.length}</strong><small>Role-based workspace</small></div>
              <div className="snapshot-item tone-green"><span>AI knowledge base</span><strong>Live</strong><small>Hybrid retrieval enabled</small></div>
              <div className="snapshot-item tone-orange"><span>Account role</span><strong>{roleName(user).replace(" administrator", " admin")}</strong><small>Access-controlled workspace</small></div>
            </div>
          )}
          <div className="snapshot-footer"><span>Data shown here is retrieved from your university account.</span><button type="button" onClick={() => onNavigate(user.role === "student" ? "results" : "notifications")}>Explore details <b>→</b></button></div>
        </div>

        <div className="surface-card recent-updates">
          <div className="card-heading"><h3>Recent notifications</h3><button type="button" className="text-action" onClick={() => onNavigate("notifications")}>View all <b aria-hidden="true"><NavIcon name="arrow" size={14} /></b></button></div>
          {dataState === "loading" ? <Loader label="Loading your updates…" lines={2} /> : recentNotifications.length ? (
            <div className="recent-list">
              {recentNotifications.map((item) => (
                <div className="recent-item" key={item.id}>
                  <span className={`recent-marker ${item.is_read ? "read" : "unread"}`} />
                  <div><strong>{item.title}</strong><p>{item.body}</p></div>
                  {!item.is_read && <span className="new-tag">New</span>}
                </div>
              ))}
            </div>
          ) : <div className="empty-state"><span className="empty-icon"><NavIcon name="spark" size={24} /></span><strong>You're all caught up</strong><p>New university updates will appear here.</p></div>}
          <button type="button" className="updates-footer" onClick={() => onNavigate("notifications")}>Open notification center <b>→</b></button>
        </div>
      </section>

      <section className="rag-note">
        <div className="rag-note-icon"><NavIcon name="spark" size={18} /></div>
        <div><strong>University-aware AI, not generic chat.</strong><p>Responses are generated using university knowledge retrieved through semantic and keyword search, with source details attached when available.</p></div>
        <button type="button" className="btn-outline" onClick={() => onNavigate("ask")}>Try the assistant <b aria-hidden="true"><NavIcon name="arrow" size={14} /></b></button>
      </section>
    </div>
  );
}
