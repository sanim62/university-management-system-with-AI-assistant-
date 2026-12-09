/**
 * Lab rooms and staff positions (lab assistant, medical assistant, department staff).
 */
const pool = require("../config/db");

const POSITION_KINDS = ["lab_assistant", "medical_assistant", "department_staff"];
const POSITION_LABELS = {
  lab_assistant: "Lab Assistant",
  medical_assistant: "Medical Assistant",
  department_staff: "Department Staff",
};

/**
 * The lab room an item is stored in, as it should be saved. When the department already has a
 * room with that name (any capitalisation) its official spelling is used; otherwise the room is
 * registered, so it shows up in the room lists. Equipment with no department keeps the typed name.
 */
async function canonicalLabRoom(department, typedName, createdBy, db = pool) {
  const name = String(typedName || "").trim().replace(/\s+/g, " ");
  if (!name || !department) return name;
  const found = await db.query(`SELECT name FROM lab_rooms WHERE department = $1 AND lower(name) = lower($2)`, [department, name]);
  if (found.rows[0]) return found.rows[0].name;
  const created = await db.query(
    `INSERT INTO lab_rooms (department, name, created_by) VALUES ($1, $2, $3)
     ON CONFLICT (department, lower(name)) DO UPDATE SET name = lab_rooms.name RETURNING name`,
    [department, name, createdBy || null]
  );
  return created.rows[0].name;
}

/** Medical assistants of a department: [{ user_id, full_name }]. */
async function medicalAssistantsOf(department, db = pool) {
  const r = await db.query(
    `SELECT DISTINCT u.id AS user_id, u.full_name FROM staff_positions sp JOIN users u ON u.id = sp.user_id
     WHERE sp.kind = 'medical_assistant' AND sp.department = $1`,
    [department]
  );
  return r.rows;
}

module.exports = { POSITION_KINDS, POSITION_LABELS, canonicalLabRoom, medicalAssistantsOf };
