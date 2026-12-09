import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../AuthContext";
import NavIcon from "./NavIcons";
import OverviewPanel from "./OverviewPanel";
import AskPanel from "./AskPanel";
import ResultsPanel from "./ResultsPanel";
import NotificationsPanel from "./NotificationsPanel";
import EquipmentPanel from "./EquipmentPanel";
import BorrowDesk from "./BorrowDesk";
import TeacherAttendancePanel from "./TeacherAttendancePanel";
import StudentAttendancePanel from "./StudentAttendancePanel";
import OfficialDocumentsPanel from "./OfficialDocumentsPanel";
import ReviewQueuePanel from "./ReviewQueuePanel";
import ClassNoticesPanel from "./ClassNoticesPanel";
import CRNoticesPanel from "./CRNoticesPanel";
import CRProfilePanel from "./CRProfilePanel";
import TeacherClassRepsPanel from "./TeacherClassRepsPanel";
import MyAdviseesPanel from "./MyAdviseesPanel";
import SupervisedProjectsPanel from "./SupervisedProjectsPanel";
import StudentProjectsPanel from "./StudentProjectsPanel";
import AbsencePanel from "./AbsencePanel";
import AbsenceApprovalsPanel from "./AbsenceApprovalsPanel";
import MedicalPapersPanel from "./MedicalPapersPanel";
import ThemeMenu from "./ThemeMenu";
import AdminPage from "./admin/AdminPage";
import { adminPagesFor } from "./admin/adminPages";
import { api, setAdminScope } from "../api/client";

const COLLAPSE_KEY = "sidebarCollapsed";
const STAFF_ROLES = ["admin", "faculty", "other"];

function readCollapsed() {
  try { return localStorage.getItem(COLLAPSE_KEY) === "1"; }
  catch { return false; }
}

function roleLabel(user, repInfo) {
  if (user.role === "student" && repInfo?.isRep) return `Student · ${repInfo.position}`;
  if (user.role !== "admin") return user.role === "other" ? "University staff" : user.role;
  if (user.adminLevel === "department") return "Department admin";
  if (user.adminLevel === "administrative") return "Administrative admin";
  return "Main admin";
}

function initials(name = "") {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "K";
}

export default function Dashboard() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [tab, setTab] = useState("overview");
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [adminScope, setScope] = useState(null); // which kind of admin this is — decides the admin pages
  const [repInfo, setRepInfo] = useState(null); // students only: are they currently a CR / ACR?
  const [advisorInfo, setAdvisorInfo] = useState(null); // teachers only: are they an advisor?
  const [projectInfo, setProjectInfo] = useState(null); // supervisor kinds, my projects, open project forms
  const [absenceInfo, setAbsenceInfo] = useState(null); // head / advisor / medical assistant: what is waiting for me

  function handleLogout() {
    logout();
    navigate("/login");
  }

  function toggleCollapsed() {
    setCollapsed((current) => {
      try { localStorage.setItem(COLLAPSE_KEY, current ? "0" : "1"); }
      catch { /* local storage may be unavailable */ }
      return !current;
    });
  }

  function selectTab(id) {
    setTab(id);
    setDrawerOpen(false);
  }

  useEffect(() => {
    if (!drawerOpen) return undefined;
    const onKey = (event) => event.key === "Escape" && setDrawerOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  useEffect(() => {
    if (user.role !== "admin") return;
    api
      .adminScope()
      .then((scope) => {
        setAdminScope(scope);
        setScope(scope);
      })
      .catch(() => {});
  }, [user.role]);

  useEffect(() => {
    if (user.role !== "student") return;
    api.classRepMe().then(setRepInfo).catch(() => {});
  }, [user.role]);
  const isRep = Boolean(repInfo?.isRep);

  useEffect(() => {
    if (user.role === "faculty") api.advisorMe().then(setAdvisorInfo).catch(() => {});
    if (user.role === "faculty" || user.role === "student") api.projectsMe().then(setProjectInfo).catch(() => {});
  }, [user.role]);
  useEffect(() => {
    if (user.role === "faculty" || user.role === "other") api.absenceMe().then(setAbsenceInfo).catch(() => {});
  }, [user.role]);
  const isApprover = Boolean(absenceInfo?.isApprover);
  const isMedicalAssistant = Boolean(absenceInfo?.isMedicalAssistant);
  const refreshAbsence = () => api.absenceMe().then(setAbsenceInfo).catch(() => {});
  const isAdvisor = Boolean(advisorInfo?.isAdvisor);
  const isSupervisor = (projectInfo?.supervisorKinds?.length || 0) > 0;
  const hasProjects = user.role === "student" && ((projectInfo?.openForms || 0) > 0 || (projectInfo?.projectCount || 0) > 0);

  // Each admin option is its own page, listed under its own sidebar heading.
  const adminPages = useMemo(() => (user.role === "admin" ? adminPagesFor(adminScope) : []), [user.role, adminScope]);
  const adminGroups = useMemo(() => {
    const result = [];
    for (const page of adminPages) {
      let group = result.find((g) => g.label === page.group);
      if (!group) {
        group = { label: page.group, items: [] };
        result.push(group);
      }
      group.items.push({ id: page.id, label: page.label });
    }
    return result;
  }, [adminPages]);

  const groups = useMemo(() => [
    { label: "Workspace", items: [
      { id: "overview", label: "Overview" },
      { id: "ask", label: "AI Assistant", badge: "AI" },
      { id: "notifications", label: "Notifications" },
    ] },
    { label: "Academics", items: [
      ...(user.role === "student" ? [{ id: "results", label: "My Results" }, { id: "attendance", label: "My Attendance" }, { id: "class-notices", label: "Class Notices" }, { id: "absence", label: "Absence Issue" }, ...(hasProjects ? [{ id: "projects", label: "Projects" }] : [])] : []),
      ...(user.role === "faculty" ? [{ id: "take-attendance", label: "Take Attendance" }, { id: "class-reps", label: "CR & ACR" }, ...(isApprover ? [{ id: "absence-requests", label: "Absence Requests", badge: absenceInfo.pendingApprovals > 0 ? String(absenceInfo.pendingApprovals) : undefined }] : []), ...(isAdvisor ? [{ id: "advisees", label: "My Advisees" }] : []), ...(isSupervisor ? [{ id: "supervised-projects", label: "Supervised Projects" }] : [])] : []),
      ...(user.role === "other" && isMedicalAssistant ? [{ id: "medical-papers", label: "Medical Papers", badge: absenceInfo.pendingMedical > 0 ? String(absenceInfo.pendingMedical) : undefined }] : []),
    ] },
    { label: "Class Representative", items: isRep ? [
      { id: "cr-notices", label: "Publish Notice" },
      { id: "cr-profile", label: "CR Profile" },
    ] : [] },
    { label: "Knowledge & Resources", items: [
      { id: "official", label: "Official Documents" },
      ...(user.role !== "admin" ? [{ id: "equipment", label: "Equipment Finder" }] : []), // admins use the Equipment pages under Administration
      ...(["faculty", "other"].includes(user.role) ? [{ id: "borrow-desk", label: "Borrow Desk" }] : []), // admins use Borrow Desk under Administration
    ] },
    { label: "Governance", items: [
      ...(STAFF_ROLES.includes(user.role) ? [{ id: "review", label: "Review Queue" }] : []),
    ] },
    ...adminGroups,
  ].filter((group) => group.items.length > 0), [user.role, adminGroups, isRep, isAdvisor, isSupervisor, hasProjects, isApprover, isMedicalAssistant, absenceInfo]);

  const adminIds = new Set(adminPages.map((page) => page.id));
  const features = [
    ...groups.flatMap((group) => group.items).filter((item) => item.id !== "overview" && !adminIds.has(item.id)),
    ...(adminPages.length > 0 ? [{ id: "admin", label: "Administration" }] : []),
  ];
  // The overview's "Administration" card opens the first admin page this admin may use.
  const navigate_ = (id) => selectTab(id === "admin" ? adminPages[0]?.id || "overview" : id);
  const currentItem = groups.flatMap((group) => group.items).find((item) => item.id === tab);
  const currentLabel = currentItem?.label || "Overview";
  const pageDescriptions = {
    overview: "Your university at a glance.",
    ask: "Get answers grounded in trusted university information.",
    notifications: "Important updates selected for your university account.",
    results: "Your academic performance and published grades.",
    attendance: "Monitor attendance records and exam eligibility.",
    "class-notices": "CT, lab, project and class notices for your class.",
    absence: "Send a medical or other absence request to your advisor and department head.",
    "absence-requests": "Read students' absence mails and approve or decline them.",
    "medical-papers": "Review the medical papers sent by your department's students.",
    "admin-staff-positions": "Make a registered staff member a lab assistant, medical assistant or department staff, and manage lab rooms.",
    advisees: "Search your students by roll and see their CGPA, batch, term and status.",
    "supervised-projects": "Review weekly reports, mark visits and comment on the groups under you.",
    projects: "Submit the project form and keep your weekly record with your supervisor.",
    "admin-advisors": "Promote teachers to advisor and place students under them by department, batch and roll.",
    "admin-supervisors": "Promote teachers to thesis or system development project supervisor, and set the project terms.",
    "admin-project-forms": "Release the project form in the term break and manage its domains and answers.",
    "admin-project-groups": "Place students under a supervisor: groups of two for the system development project, one student for thesis.",
    "class-reps": "The CR and ACR of the classes you teach, with their contact details.",
    "cr-notices": "Publish CT, lab, project and class notices to your class.",
    "cr-profile": "Your CR / ACR role and the contact details teachers can see.",
    "admin-class-reps": "Promote the CR and ACR a class has chosen, and end their role at the end of the term.",
    "take-attendance": "Manage class attendance for your courses.",
    official: "Verified notices, policies and official university documents.",
    equipment: "Search lab resources and request equipment access.",
    "borrow-desk": "Review equipment requests and hand items over after matching the roll number.",
    review: "Review and verify documents submitted for publication.",
    "admin-analytics": "Usage and answer-quality insights for the AI assistant.",
    "admin-accounts": "Appoint or remove department and administrative admins.",
    "admin-preverify": "Register identity records so people can sign up and verify.",
    "admin-students": "Look up a student and update their term, status or department.",
    "admin-promote": "Move a whole batch to the next term in one action.",
    "admin-courses": "Add courses to the curriculum.",
    "admin-offerings": "Assign teachers to a course for the year.",
    "admin-batches": "Manage result batches from draft to published.",
    "admin-publish": "Publish a notice or document immediately, without review.",
    "admin-verification": "Submit notices for verification and monitor their status.",
    "admin-equipment-import": "Bulk-import lab equipment lists.",
    "admin-equipment-demand": "See equipment students searched for that no lab has.",
    "admin-borrow-desk": "Review equipment requests and hand items over after matching the roll number.",
  };

  return (
    <div className={`dashboard${collapsed ? " collapsed" : ""}${drawerOpen ? " drawer-open" : ""}`}>
      <div className="route-progress" key={tab} aria-hidden="true" />
      <aside className="sidebar" id="app-sidebar">
        <div className="sidebar-brand">
          <div className="kuet-emblem" aria-hidden="true"><span>K</span><i /></div>
          <div className="brand-copy"><strong>KUET</strong><small>University intelligence</small></div>
          <button type="button" className="sidebar-icon-btn collapse-btn" onClick={toggleCollapsed} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} title={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
            <NavIcon name={collapsed ? "expand" : "collapse"} size={17} />
          </button>
          <button type="button" className="sidebar-icon-btn drawer-close" onClick={() => setDrawerOpen(false)} aria-label="Close menu"><NavIcon name="close" size={18} /></button>
        </div>

        <nav aria-label="Main navigation">
          {groups.map((group) => (
            <div className="nav-group" key={group.label}>
              <div className="nav-group-label">{group.label}</div>
              {group.items.map((item) => (
                <button key={item.id} type="button" className={tab === item.id ? "active" : ""} aria-current={tab === item.id ? "page" : undefined} title={collapsed ? item.label : undefined} onClick={() => selectTab(item.id)}>
                  <span className="nav-icon-wrap"><NavIcon name={item.id} /></span>
                  <span className="nav-label">{item.label}</span>
                  {item.badge && <span className="nav-badge">{item.badge}</span>}
                </button>
              ))}
            </div>
          ))}
        </nav>

        <button type="button" className="sidebar-ai-card" onClick={() => selectTab("ask")}>
          <span className="sidebar-ai-orb"><NavIcon name="spark" size={18} /></span>
          <strong>Need a quick answer?</strong>
          <small>Ask your university AI assistant.</small>
          <span className="sidebar-ai-link">Start a conversation <b aria-hidden="true"><NavIcon name="arrow" size={14} /></b></span>
        </button>

        <div className="sidebar-user">
          <span className="avatar" aria-hidden="true">{initials(user.fullName)}</span>
          <div className="user-meta"><div className="user-name">{user.fullName}</div><div className="user-role">{roleLabel(user, repInfo)}</div></div>
          <button type="button" className="sidebar-icon-btn logout-btn" onClick={handleLogout} aria-label="Logout" title="Logout"><NavIcon name="logout" size={18} /></button>
        </div>
      </aside>

      {drawerOpen && <button type="button" className="sidebar-overlay" onClick={() => setDrawerOpen(false)} aria-label="Close navigation" />}

      <div className="content-area">
        <header className="topbar">
          <div className="topbar-left">
            <button type="button" className="menu-btn" onClick={() => setDrawerOpen(true)} aria-label="Open menu" aria-controls="app-sidebar" aria-expanded={drawerOpen}><NavIcon name="menu" /></button>
            <div className="breadcrumb"><span>KUET</span><b>/</b><strong>{currentLabel}</strong></div>
          </div>
          <div className="topbar-actions">
            <span className="topbar-system-status"><i /> AI assistant online</span>
            <ThemeMenu />
            <button type="button" className="topbar-icon-btn" onClick={() => selectTab("notifications")} aria-label="Open notifications" title="Notifications"><NavIcon name="notifications" size={19} /></button>
            <button type="button" className="topbar-ask-btn btn-gradient" onClick={() => selectTab("ask")}><span aria-hidden="true"><NavIcon name="spark" size={16} /></span><span className="btn-label">Ask AI</span></button>
            <div className="topbar-profile"><span className="topbar-avatar">{initials(user.fullName)}</span><div><strong>{user.fullName}</strong><small>{roleLabel(user, repInfo)}</small></div></div>
          </div>
        </header>
        <main>
          <div className="page-intro"><h1>{currentLabel}</h1><p>{pageDescriptions[tab] || "Your university workspace."}</p></div>
          {tab === "overview" && <OverviewPanel user={user} features={features} onNavigate={navigate_} />}
          {tab === "ask" && <AskPanel />}
          {tab === "results" && user.role === "student" && <ResultsPanel />}
          {tab === "attendance" && user.role === "student" && <StudentAttendancePanel />}
          {tab === "class-notices" && user.role === "student" && <ClassNoticesPanel />}
          {tab === "absence" && user.role === "student" && <AbsencePanel />}
          {tab === "absence-requests" && isApprover && <AbsenceApprovalsPanel onChanged={refreshAbsence} />}
          {tab === "medical-papers" && isMedicalAssistant && <MedicalPapersPanel onChanged={refreshAbsence} />}
          {tab === "advisees" && isAdvisor && <MyAdviseesPanel />}
          {tab === "supervised-projects" && isSupervisor && <SupervisedProjectsPanel />}
          {tab === "projects" && user.role === "student" && <StudentProjectsPanel />}
          {tab === "class-reps" && user.role === "faculty" && <TeacherClassRepsPanel />}
          {tab === "cr-notices" && isRep && <CRNoticesPanel />}
          {tab === "cr-profile" && isRep && <CRProfilePanel onSaved={() => api.classRepMe().then(setRepInfo).catch(() => {})} />}
          {tab === "take-attendance" && user.role === "faculty" && <TeacherAttendancePanel />}
          {tab === "notifications" && <NotificationsPanel />}
          {tab === "official" && <OfficialDocumentsPanel />}
          {tab === "review" && STAFF_ROLES.includes(user.role) && <ReviewQueuePanel />}
          {tab === "equipment" && user.role !== "admin" && <EquipmentPanel />}
          {tab === "borrow-desk" && ["faculty", "other"].includes(user.role) && <div className="panel"><BorrowDesk /></div>}
          {adminPages.map(
            (page) =>
              tab === page.id && (
                <AdminPage key={page.id} scope={adminScope}>
                  <page.Component />
                </AdminPage>
              )
          )}
        </main>
        <footer className="app-footer"><span>© {new Date().getFullYear()} KUET, Khulna University of Engineering &amp; Technology</span><span>Powered by pgvector and Gemini</span></footer>
      </div>
    </div>
  );
}
