// Falls back to "/api" for local dev (Vite's proxy forwards that to
// localhost:4000). For a deployed build, set VITE_API_URL to your real
// backend URL, e.g. https://your-backend.onrender.com/api
const BASE_URL = import.meta.env.VITE_API_URL || "/api";

function getToken() {
  return localStorage.getItem("token");
}

async function request(path, { method = "GET", body, auth = true } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (auth) {
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

/** For multipart/form-data requests (file upload) — no JSON content-type, browser sets it with boundary. */
async function requestForm(path, formData) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers,
    body: formData,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

/** For authenticated file downloads — returns a Blob (the Authorization header can't be sent by a plain <a href>). */
async function requestBlob(path) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${BASE_URL}${path}`, { headers });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return res.blob();
}

/**
 * The logged-in admin's type, cached after the Admin tab loads it. Department
 * admins only get their own department in dropdowns (the server enforces the
 * same limits regardless — this just keeps the UI honest).
 */
let adminScope = null;
export function setAdminScope(scope) {
  adminScope = scope;
}
export function getAdminScope() {
  return adminScope;
}

async function adminDepartments({ all = false } = {}) {
  const data = await request("/reference/departments", { auth: false });
  if (adminScope?.level === "department") {
    const keep = adminScope.department;
    return {
      faculties: data.faculties
        .map((f) => ({ ...f, departments: f.departments.filter((d) => d.name === keep) }))
        .filter((f) => f.departments.length > 0),
      institutes: data.institutes.filter((i) => i.name === keep),
    };
  }
  // Administrative admins handle no department's records, so most forms offer none.
  if (adminScope?.level === "administrative" && !all) return { faculties: [], institutes: [] };
  return data;
}

export const api = {
  register: (payload) => request("/auth/register", { method: "POST", body: payload, auth: false }),
  verify: (payload) => request("/auth/verify", { method: "POST", body: payload, auth: false }),
  resendCode: (payload) => request("/auth/resend-code", { method: "POST", body: payload, auth: false }),
  login: (payload) => request("/auth/login", { method: "POST", body: payload, auth: false }),

  ask: (question, department, history = []) => request("/query", { method: "POST", body: { question, department, history } }),

  myResults: () => request("/results/me"),

  // Curriculum / academic results management (admin)
  createCourse: (payload) => request("/results/courses", { method: "POST", body: payload }),
  listCourses: (department) => request(`/results/courses${department ? `?department=${encodeURIComponent(department)}` : ""}`),
  createOffering: (payload) => request("/results/offerings", { method: "POST", body: payload }),
  listOfferings: ({ department, session, termCode, examinationYear }) =>
    request(
      `/results/offerings?department=${encodeURIComponent(department)}&session=${encodeURIComponent(session)}&termCode=${encodeURIComponent(termCode)}&examinationYear=${encodeURIComponent(examinationYear)}`
    ),
  createBatch: (payload) => request("/results/batches", { method: "POST", body: payload }),
  listBatches: () => request("/results/batches"),
  uploadBatchGrades: (batchId, csv) => request(`/results/batches/${batchId}/grades`, { method: "POST", body: { csv } }),
  lockBatch: (batchId) => request(`/results/batches/${batchId}/lock`, { method: "PATCH" }),
  publishBatch: (batchId) => request(`/results/batches/${batchId}/publish`, { method: "PATCH" }),

  notifications: () => request("/notifications"),
  markNotificationRead: (id) => request(`/notifications/${id}/read`, { method: "PATCH" }),

  searchEquipment: (q) => request(`/equipment/search?q=${encodeURIComponent(q)}`),
  suggestEquipment: (q) => request(`/equipment/suggest?q=${encodeURIComponent(q)}`),
  requestBorrow: (equipmentId, purpose) => request(`/equipment/${equipmentId}/borrow-request`, { method: "POST", body: { purpose } }),
  myBorrowRequests: () => request("/equipment/my-borrow-requests"),
  borrowDeskList: ({ status = "active", roll = "", q = "" } = {}) => {
    const params = new URLSearchParams({ status });
    if (roll) params.set("roll", roll);
    if (q) params.set("q", q);
    return request(`/equipment/borrow-requests?${params.toString()}`);
  },
  updateBorrowRequest: (id, body) => request(`/equipment/borrow-request/${id}`, { method: "PATCH", body }),
  bulkUploadEquipment: ({ file, text, labRoom, department, borrowProcedure, contactPerson }) => {
    const formData = new FormData();
    if (file) formData.append("file", file);
    if (text) formData.append("text", text);
    formData.append("labRoom", labRoom);
    if (department) formData.append("department", department);
    if (borrowProcedure) formData.append("borrowProcedure", borrowProcedure);
    if (contactPerson) formData.append("contactPerson", contactPerson);
    return requestForm("/equipment/bulk-upload", formData);
  },

  addPreVerification: (payload) => request("/admin/pre-verifications", { method: "POST", body: payload }),
  listPreVerifications: () => request("/admin/pre-verifications"),
  listEquipmentDemand: () => request("/admin/equipment-demand"),

  uploadDocument: (payload) => request("/documents", { method: "POST", body: payload }),
  uploadDocumentFile: (file, meta) => {
    const formData = new FormData();
    formData.append("file", file);
    Object.entries(meta).forEach(([key, value]) => {
      if (value) formData.append(key, value);
    });
    return requestForm("/documents/upload", formData);
  },

  analyticsOverview: () => request("/analytics/overview"),

  // Attendance
  myOfferings: () => request("/attendance/my-offerings"),
  attendanceRoster: (offeringTeacherId, section) =>
    request(`/attendance/roster?offeringTeacherId=${offeringTeacherId}${section ? `&section=${encodeURIComponent(section)}` : ""}`),
  submitAttendanceClass: (payload) => request("/attendance/classes", { method: "POST", body: payload }),
  listAttendanceClasses: (offeringTeacherId) => request(`/attendance/classes?offeringTeacherId=${offeringTeacherId}`),
  attendanceSummary: (offeringTeacherId) => request(`/attendance/summary?offeringTeacherId=${offeringTeacherId}`),
  myAttendance: () => request("/attendance/me"),
  setStudentStatus: (roll, department, status) =>
    request(`/admin/students/${encodeURIComponent(roll)}/status`, { method: "PATCH", body: { department, status } }),
  lookupStudent: (roll, department) =>
    request(`/admin/students/${encodeURIComponent(roll)}?department=${encodeURIComponent(department)}`),
  setStudentSection: (roll, department, section) =>
    request(`/admin/students/${encodeURIComponent(roll)}/section`, { method: "PATCH", body: { department, section } }),
  searchStudentByRoll: (roll) => request(`/admin/students-search?roll=${encodeURIComponent(roll)}`),
  setStudentDepartment: (roll, currentDepartment, newDepartment) =>
    request(`/admin/students/${encodeURIComponent(roll)}/department`, {
      method: "PATCH",
      body: { currentDepartment, newDepartment },
    }),
  setStudentAcademicInfo: (roll, department, { session, yearSemester }) =>
    request(`/admin/students/${encodeURIComponent(roll)}/academic-info`, {
      method: "PATCH",
      body: { department, session, yearSemester },
    }),
  promoteStudents: (payload) => request("/admin/promote-students", { method: "POST", body: payload }),

  // Admin types
  adminScope: () => request("/admin/scope"),
  adminDepartments,
  adminAccounts: () => request("/admin/accounts"),
  adminCandidates: (q) => request(`/admin/accounts/candidates?q=${encodeURIComponent(q)}`),
  grantAdminAccess: (payload) => request("/admin/accounts", { method: "POST", body: payload }),
  revokeAdminAccess: (id) => request(`/admin/accounts/${id}`, { method: "DELETE" }),

  // Document verification (category-based routing)
  verificationCategories: () => request("/verification/categories"),
  addVerificationCategory: (payload) => request("/verification/categories", { method: "POST", body: payload }),
  deleteVerificationCategory: (id) => request(`/verification/categories/${id}`, { method: "DELETE" }),
  verificationReviewers: () => request("/verification/reviewers"),
  departmentHeads: () => request("/verification/department-heads"),
  setDepartmentHead: (department, userId) =>
    request("/verification/department-heads", { method: "PUT", body: { department, userId } }),
  removeDepartmentHead: (department) =>
    request(`/verification/department-heads?department=${encodeURIComponent(department)}`, { method: "DELETE" }),
  verificationRules: () => request("/verification/rules"),
  addVerificationRule: (payload) => request("/verification/rules", { method: "POST", body: payload }),
  deleteVerificationRule: (id) => request(`/verification/rules/${id}`, { method: "DELETE" }),
  submitForVerification: (file, meta) => {
    const formData = new FormData();
    formData.append("file", file);
    Object.entries(meta).forEach(([key, value]) => {
      if (value !== "" && value !== undefined && value !== null) formData.append(key, value);
    });
    return requestForm("/verification/requests", formData);
  },
  verificationRequests: (status) => request(`/verification/requests${status ? `?status=${status}` : ""}`),
  verificationInbox: () => request("/verification/inbox"),
  verificationRequest: (id) => request(`/verification/requests/${id}`),
  verificationFile: (id) => requestBlob(`/verification/requests/${id}/file`),
  approveDocument: (id, note) => request(`/verification/requests/${id}/approve`, { method: "POST", body: { note } }),
  rejectDocument: (id, note) => request(`/verification/requests/${id}/reject`, { method: "POST", body: { note } }),
  reassignDocument: (id, reviewerUserId, note) =>
    request(`/verification/requests/${id}/reassign`, { method: "POST", body: { reviewerUserId, note } }),
  publishVerifiedDocument: (id) => request(`/verification/requests/${id}/publish`, { method: "POST" }),
  officialDocuments: (department) =>
    request(`/verification/official${department ? `?department=${encodeURIComponent(department)}` : ""}`),
  verifyCode: (code) => request(`/verification/verify/${encodeURIComponent(code)}`, { auth: false }),
  checkCopyAgainstCode: (code, file) => {
    const formData = new FormData();
    formData.append("file", file);
    return requestForm(`/verification/verify/${encodeURIComponent(code)}/check-file`, formData);
  },

  // Class representatives (CR / ACR)
  classRepMe: () => request("/class-reps/me"),
  updateCrContact: (payload) => request("/class-reps/me/contact", { method: "PATCH", body: payload }),
  teacherClassReps: () => request("/class-reps/teacher"),
  classRepBatch: ({ department, session, term }) =>
    request(`/class-reps/admin/batch?department=${encodeURIComponent(department)}&session=${encodeURIComponent(session)}&term=${encodeURIComponent(term)}`),
  promoteClassRep: (payload) => request("/class-reps/admin/promote", { method: "POST", body: payload }),
  demoteClassRep: (id) => request("/class-reps/admin/demote", { method: "POST", body: { id } }),
  demoteClassRepBatch: (payload) => request("/class-reps/admin/demote-batch", { method: "POST", body: payload }),

  // Class notices (CT / Lab / Project / Class)
  publishClassNotice: (payload) => request("/class-notices", { method: "POST", body: payload }),
  classNotices: (type) => request(`/class-notices${type ? `?type=${type}` : ""}`),
  postedClassNotices: (type) => request(`/class-notices/posted${type ? `?type=${type}` : ""}`),
  deleteClassNotice: (id) => request(`/class-notices/${id}`, { method: "DELETE" }),

  // Advisors
  advisorOverview: (department) => request(`/advisors/admin/overview?department=${encodeURIComponent(department)}`),
  promoteAdvisor: (userId) => request("/advisors/admin/promote", { method: "POST", body: { userId } }),
  demoteAdvisor: (id) => request("/advisors/admin/demote", { method: "POST", body: { id } }),
  advisorAdvisees: (advisorUserId) => request(`/advisors/admin/advisees?advisorUserId=${advisorUserId}`),
  assignAdvisees: (payload) => request("/advisors/admin/assign", { method: "POST", body: payload }),
  unassignAdvisee: (studentUserId) => request("/advisors/admin/unassign", { method: "POST", body: { studentUserId } }),
  advisorMe: () => request("/advisors/me"),
  myAdvisees: (roll) => request(`/advisors/me/advisees${roll ? `?roll=${encodeURIComponent(roll)}` : ""}`),

  // Supervisors, project forms and groups (admin)
  projectSettings: (department) => request(`/project-admin/settings?department=${encodeURIComponent(department)}`),
  saveProjectSettings: (payload) => request("/project-admin/settings", { method: "PUT", body: payload }),
  projectSupervisors: (department) => request(`/project-admin/supervisors?department=${encodeURIComponent(department)}`),
  promoteSupervisor: (payload) => request("/project-admin/supervisors/promote", { method: "POST", body: payload }),
  demoteSupervisor: (id) => request("/project-admin/supervisors/demote", { method: "POST", body: { id } }),
  createProjectForm: (payload) => request("/project-admin/forms", { method: "POST", body: payload }),
  projectForms: ({ department, session, kind }) =>
    request(`/project-admin/forms?department=${encodeURIComponent(department)}&session=${encodeURIComponent(session || "")}&kind=${kind || ""}`),
  addFormDomain: (id, name) => request(`/project-admin/forms/${id}/domains`, { method: "POST", body: { name } }),
  removeFormDomain: (id, domainId) => request(`/project-admin/forms/${id}/domains/${domainId}`, { method: "DELETE" }),
  setFormOpen: (id, isOpen) => request(`/project-admin/forms/${id}/status`, { method: "POST", body: { isOpen } }),
  formSubmissions: (id) => request(`/project-admin/forms/${id}/submissions`),
  adminProjects: ({ department, session, kind }) =>
    request(`/project-admin/projects?department=${encodeURIComponent(department)}&session=${encodeURIComponent(session || "")}&kind=${kind || ""}`),
  createProject: (payload) => request("/project-admin/projects", { method: "POST", body: payload }),
  changeProjectSupervisor: (id, supervisorId) => request(`/project-admin/projects/${id}`, { method: "PATCH", body: { supervisorId } }),
  deleteProject: (id) => request(`/project-admin/projects/${id}`, { method: "DELETE" }),
  advanceThesis: (payload) => request("/project-admin/thesis/advance", { method: "POST", body: payload }),

  // Projects (student / supervisor) and the weekly sheet
  projectsMe: () => request("/projects/me"),
  studentProjectForms: () => request("/projects/student/forms"),
  submitProjectForm: (id, payload) => request(`/projects/student/forms/${id}/submission`, { method: "PUT", body: payload }),
  studentProjects: () => request("/projects/student/projects"),
  supervisorProjects: () => request("/projects/supervisor/projects"),
  projectDetail: (id) => request(`/projects/${id}`),
  addProjectWeek: (id) => request(`/projects/${id}/weeks`, { method: "POST" }),
  saveWeekReport: (id, weekId, payload) => request(`/projects/${id}/weeks/${weekId}/report`, { method: "PUT", body: payload }),
  reviewWeek: (id, weekId, payload) => request(`/projects/${id}/weeks/${weekId}/review`, { method: "PUT", body: payload }),
  deleteWeek: (id, weekId) => request(`/projects/${id}/weeks/${weekId}`, { method: "DELETE" }),

  // Staff positions and lab rooms
  staffPositionsOverview: (department) => request(`/staff-positions/admin/overview?department=${encodeURIComponent(department || "")}`),
  addLabRoom: (payload) => request("/staff-positions/admin/rooms", { method: "POST", body: payload }),
  removeLabRoom: (id) => request(`/staff-positions/admin/rooms/${id}`, { method: "DELETE" }),
  addStaffPosition: (payload) => request("/staff-positions/admin/positions", { method: "POST", body: payload }),
  removeStaffPosition: (id) => request(`/staff-positions/admin/positions/${id}`, { method: "DELETE" }),
  labRooms: (department) => request(`/staff-positions/rooms?department=${encodeURIComponent(department || "")}`),

  // Absence issues
  absenceMe: () => request("/absence/me"),
  absenceCourses: () => request("/absence/student/courses"),
  sendAbsenceRequest: (formData) => requestForm("/absence/student/requests", formData),
  myAbsenceRequests: () => request("/absence/student/requests"),
  absenceApproverRequests: (status) => request(`/absence/approver/requests?status=${status}`),
  decideAbsence: (id, payload) => request(`/absence/approver/requests/${id}/decision`, { method: "POST", body: payload }),
  medicalRequests: (status) => request(`/absence/medical/requests?status=${status}`),
  reviewMedical: (id, payload) => request(`/absence/medical/requests/${id}/review`, { method: "POST", body: payload }),
  absenceFile: (id) => requestBlob(`/absence/files/${id}`),

  // Public reference data (no auth) — needed on the Register page,
  // before the person has an account.
  referenceDepartments: () => request("/reference/departments", { auth: false }),
  referenceHalls: () => request("/reference/halls", { auth: false }),
  referencePositions: (category) =>
    request(`/reference/positions${category ? `?category=${category}` : ""}`, { auth: false }),
};

export { getToken };