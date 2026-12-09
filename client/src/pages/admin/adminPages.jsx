import AnalyticsPage from "./AnalyticsPage";
import PreVerificationPage from "./PreVerificationPage";
import StudentStatusPage from "./StudentStatusPage";
import PromoteStudentsPage from "./PromoteStudentsPage";
import ClassRepresentativesPage from "./ClassRepresentativesPage";
import AdvisorsPage from "./AdvisorsPage";
import ProjectSupervisorsPage from "./ProjectSupervisorsPage";
import ProjectFormsPage from "./ProjectFormsPage";
import ProjectGroupsPage from "./ProjectGroupsPage";
import StaffPositionsPage from "./StaffPositionsPage";
import PublishNoticePage from "./PublishNoticePage";
import AddCoursePage from "./AddCoursePage";
import CourseOfferingsPage from "./CourseOfferingsPage";
import ResultBatchesPage from "./ResultBatchesPage";
import EquipmentImportPage from "./EquipmentImportPage";
import EquipmentDemandPage from "./EquipmentDemandPage";
import BorrowDesk from "../BorrowDesk";
import AdminAccounts from "../AdminAccounts";
import DocumentVerificationAdmin from "../DocumentVerificationAdmin";

/**
 * One entry per admin page. `capability` is checked against the capability list
 * the server returns for the logged-in admin, so each admin type only sees the
 * pages it may use. `group` is the sidebar heading the page appears under.
 */
export const ADMIN_PAGES = [
  { id: "admin-analytics", label: "Analytics", icon: "admin-analytics", group: "Administration", capability: "analytics", Component: AnalyticsPage },
  { id: "admin-accounts", label: "Admin Accounts", icon: "admin-accounts", group: "Administration", capability: "admin_accounts", Component: AdminAccounts },

  { id: "admin-preverify", label: "Add Pre-Verification", icon: "admin-preverify", group: "People & Students", capability: "preverify", Component: PreVerificationPage },
  { id: "admin-students", label: "Edit Student", icon: "admin-students", group: "People & Students", capability: "students", Component: StudentStatusPage },
  { id: "admin-promote", label: "Promote Students", icon: "admin-promote", group: "People & Students", capability: "students", Component: PromoteStudentsPage },
  { id: "admin-class-reps", label: "Class Representatives", icon: "admin-class-reps", group: "People & Students", capability: "class_reps", Component: ClassRepresentativesPage },

  { id: "admin-advisors", label: "Advisors", icon: "admin-advisors", group: "Advisors & Projects", capability: "supervision", Component: AdvisorsPage },
  { id: "admin-supervisors", label: "Project Supervisors", icon: "admin-supervisors", group: "Advisors & Projects", capability: "supervision", Component: ProjectSupervisorsPage },
  { id: "admin-project-forms", label: "Project Forms", icon: "admin-project-forms", group: "Advisors & Projects", capability: "supervision", Component: ProjectFormsPage },
  { id: "admin-project-groups", label: "Project Groups", icon: "admin-project-groups", group: "Advisors & Projects", capability: "supervision", Component: ProjectGroupsPage },

  { id: "admin-staff-positions", label: "Staff Positions", icon: "admin-staff-positions", group: "Staff & Labs", capability: "staff_positions", Component: StaffPositionsPage },

  { id: "admin-courses", label: "Add Course", icon: "admin-courses", group: "Results Management", capability: "results", Component: AddCoursePage },
  { id: "admin-offerings", label: "Course Offerings", icon: "admin-offerings", group: "Results Management", capability: "results", Component: CourseOfferingsPage },
  { id: "admin-batches", label: "Result Batches", icon: "admin-batches", group: "Results Management", capability: "results", Component: ResultBatchesPage },

  { id: "admin-publish", label: "Publish Notice", icon: "admin-publish", group: "Notices & Documents", capability: "publish_direct", Component: PublishNoticePage },
  { id: "admin-verification", label: "Document Verification", icon: "admin-verification", group: "Notices & Documents", capability: "verification_submit", Component: DocumentVerificationAdmin },

  { id: "admin-equipment-import", label: "Equipment Import", icon: "admin-equipment-import", group: "Equipment", capability: "equipment_add", Component: EquipmentImportPage },
  { id: "admin-borrow-desk", label: "Borrow Desk", icon: "admin-borrow-desk", group: "Equipment", capability: "borrow_desk", Component: BorrowDesk },
  { id: "admin-equipment-demand", label: "Equipment Demand", icon: "admin-equipment-demand", group: "Equipment", capability: "equipment_demand", Component: EquipmentDemandPage },
];

/** Pages this admin may use, in sidebar order. */
export function adminPagesFor(scope) {
  if (!scope) return [];
  return ADMIN_PAGES.filter((p) => scope.capabilities.includes(p.capability));
}
