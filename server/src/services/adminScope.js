/**
 * Admin types, and the capability list that decides which sections the Admin tab
 * shows for each. The real gates are enforced per route (requireAdminLevel in each
 * route file, plus blockedForDepartment / canActOnDepartment inside handlers) —
 * keep this list in step with them when permissions change.
 *
 *   main            the original admin; unrestricted.
 *   department      acts only on data belonging to their own department.
 *   administrative  university-level work; acts only on data that belongs to
 *                   no department (whole-university notices, staff records…).
 *
 * An admin row with a NULL admin_level (seeded by SQL before this feature
 * existed) is a main admin.
 */

const LABELS = {
  main: "Main admin",
  department: "Department admin",
  administrative: "Administrative admin",
};

const CAPABILITIES = {
  main: [
    "analytics",
    "preverify",
    "students",
    "class_reps",
    "supervision",
    "staff_positions",
    "results",
    "equipment_add",
    "equipment_demand",
    "borrow_desk",
    "publish_direct",
    "verification_submit",
    "verification_monitor",
    "verification_manage",
    "admin_accounts",
  ],
  department: ["preverify", "students", "class_reps", "supervision", "results", "equipment_add", "borrow_desk", "verification_submit", "verification_monitor"],
  administrative: [
    "analytics",
    "preverify",
    "staff_positions",
    "equipment_add",
    "equipment_demand",
    "borrow_desk",
    "verification_submit",
    "verification_monitor",
    "verification_manage",
  ],
};

function normalizeScope(row) {
  return { level: row.admin_level || "main", department: row.admin_department || null };
}

function can(scope, capability) {
  return Boolean(scope && CAPABILITIES[scope.level]?.includes(capability));
}

/**
 * May this admin act on data belonging to `department`?
 * `department` empty/null means the data is university-level (belongs to no department).
 */
function canActOnDepartment(scope, department) {
  if (!scope) return false;
  if (scope.level === "main") return true;
  if (scope.level === "department") return Boolean(department) && department === scope.department;
  return !department; // administrative: university-level data only
}

function denialMessage(scope) {
  if (scope.level === "department") {
    return `You can only manage your own department (${scope.department}).`;
  }
  return "Administrative admins handle university-level work only. Department matters belong to that department's admin.";
}

/**
 * Sends 403 and returns true when `scope` may NOT act on `department`.
 * Usage:  if (blockedForDepartment(req, res, department)) return;
 */
function blockedForDepartment(req, res, department) {
  if (canActOnDepartment(req.adminScope, department)) return false;
  res.status(403).json({ error: denialMessage(req.adminScope) });
  return true;
}

module.exports = { LABELS, CAPABILITIES, normalizeScope, can, canActOnDepartment, denialMessage, blockedForDepartment };
