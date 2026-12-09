const express = require("express");
const pool = require("../config/db");
const { requireAuth, requireAdminLevel } = require("../middleware/auth");
const { POSITION_KINDS, POSITION_LABELS } = require("../services/staffPositions");
const { notifyUsers } = require("../services/supervision");

const router = express.Router();

const PHONE_RE = /^\+?[0-9]{8,15}$/;

function clean(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Positions are handed out by the administrative admin (and the main admin). */
const positionsAdmin = [requireAuth, requireAdminLevel("main", "administrative")];

/* ============================================================
 * Administrative admin
 * ============================================================ */

/**
 * GET /api/staff-positions/admin/overview?department=
 * The department's lab rooms and staff positions, and the registered staff accounts that could receive one.
 */
router.get("/admin/overview", ...positionsAdmin, async (req, res) => {
  const department = clean(req.query.department);
  try {
    const candidates = await pool.query(
      `SELECT id, full_name, email, mobile, position, department FROM users
       WHERE role = 'other' AND is_verified ORDER BY full_name LIMIT 500`
    );
    let rooms = [];
    let positions = [];
    if (department) {
      rooms = (
        await pool.query(
          `SELECT r.id, r.name,
                  (SELECT count(*) FROM staff_positions sp WHERE sp.lab_room_id = r.id)::int AS assistants,
                  (SELECT count(*) FROM equipment e WHERE e.department = r.department AND lower(e.lab_room) = lower(r.name))::int AS items
           FROM lab_rooms r WHERE r.department = $1 ORDER BY r.name`,
          [department]
        )
      ).rows;
      positions = (
        await pool.query(
          `SELECT sp.id, sp.kind, sp.mobile, sp.assigned_at, u.id AS user_id, u.full_name, u.email, r.name AS lab_room
           FROM staff_positions sp JOIN users u ON u.id = sp.user_id LEFT JOIN lab_rooms r ON r.id = sp.lab_room_id
           WHERE sp.department = $1 ORDER BY sp.kind, r.name NULLS LAST, u.full_name`,
          [department]
        )
      ).rows;
    }
    return res.json({
      candidates: candidates.rows.map((c) => ({
        userId: c.id, name: c.full_name, email: c.email, mobile: c.mobile, jobTitle: c.position, department: c.department,
      })),
      rooms: rooms.map((r) => ({ id: r.id, name: r.name, assistants: r.assistants, items: r.items })),
      positions: positions.map((p) => ({
        id: p.id, kind: p.kind, kindLabel: POSITION_LABELS[p.kind], userId: p.user_id, name: p.full_name, email: p.email,
        mobile: p.mobile, labRoom: p.lab_room, assignedAt: p.assigned_at,
      })),
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load staff positions" });
  }
});

/** POST /api/staff-positions/admin/rooms  body: { department, name } */
router.post("/admin/rooms", ...positionsAdmin, async (req, res) => {
  const department = clean(req.body.department);
  const name = clean(req.body.name)?.replace(/\s+/g, " ");
  if (!department || !name) return res.status(400).json({ error: "department and lab room name are required" });
  if (name.length > 80) return res.status(400).json({ error: "The lab room name is too long" });
  try {
    const dept = await pool.query(`SELECT 1 FROM departments WHERE name = $1`, [department]);
    if (!dept.rows[0]) return res.status(400).json({ error: "Unknown department" });
    const created = await pool.query(
      `INSERT INTO lab_rooms (department, name, created_by) VALUES ($1, $2, $3) RETURNING id, name`,
      [department, name, req.user.id]
    );
    return res.status(201).json(created.rows[0]);
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: "This department already has a lab room with that name" });
    console.error(err);
    return res.status(500).json({ error: "Could not add the lab room" });
  }
});

/** DELETE /api/staff-positions/admin/rooms/:id — only a room with no assistant and no equipment. */
router.delete("/admin/rooms/:id", ...positionsAdmin, async (req, res) => {
  try {
    const found = await pool.query(
      `SELECT r.id, r.name,
              (SELECT count(*) FROM staff_positions sp WHERE sp.lab_room_id = r.id)::int AS assistants,
              (SELECT count(*) FROM equipment e WHERE e.department = r.department AND lower(e.lab_room) = lower(r.name))::int AS items
       FROM lab_rooms r WHERE r.id = $1`,
      [req.params.id]
    );
    const room = found.rows[0];
    if (!room) return res.status(404).json({ error: "Lab room not found" });
    if (room.assistants > 0) return res.status(409).json({ error: "A lab assistant is still assigned to this room. Remove the assistant first." });
    if (room.items > 0) return res.status(409).json({ error: `${room.items} equipment item(s) are stored in this room, so it can't be removed.` });
    await pool.query(`DELETE FROM lab_rooms WHERE id = $1`, [room.id]);
    return res.json({ message: `${room.name} removed.` });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not remove the lab room" });
  }
});

/**
 * POST /api/staff-positions/admin/positions
 * body: { userId, kind, department, mobile, labRoomId? }   (labRoomId is required for a lab assistant, and only then)
 * The person must already have registered as staff ("other"). The name is the account's own.
 */
router.post("/admin/positions", ...positionsAdmin, async (req, res) => {
  const userId = Number(req.body.userId);
  const kind = req.body.kind;
  const department = clean(req.body.department);
  const mobile = String(req.body.mobile || "").replace(/[\s\-()]/g, "");
  const labRoomId = req.body.labRoomId ? Number(req.body.labRoomId) : null;
  if (!Number.isInteger(userId) || !POSITION_KINDS.includes(kind) || !department) {
    return res.status(400).json({ error: "staff member, position and department are required" });
  }
  if (!PHONE_RE.test(mobile)) return res.status(400).json({ error: "Mobile number must be 8–15 digits, optionally starting with +" });
  if (kind === "lab_assistant" && !Number.isInteger(labRoomId)) return res.status(400).json({ error: "Choose the lab room of this lab assistant" });
  if (kind !== "lab_assistant" && labRoomId) return res.status(400).json({ error: "Only a lab assistant has a lab room" });

  try {
    const person = await pool.query(`SELECT id, full_name, role, is_verified FROM users WHERE id = $1`, [userId]);
    const staff = person.rows[0];
    if (!staff || staff.role !== "other") return res.status(404).json({ error: "That staff account was not found. The person must register as staff first." });
    if (!staff.is_verified) return res.status(400).json({ error: "This staff member has not verified their account yet" });

    const dept = await pool.query(`SELECT 1 FROM departments WHERE name = $1`, [department]);
    if (!dept.rows[0]) return res.status(400).json({ error: "Unknown department" });
    let roomName = null;
    if (kind === "lab_assistant") {
      const room = await pool.query(`SELECT name FROM lab_rooms WHERE id = $1 AND department = $2`, [labRoomId, department]);
      if (!room.rows[0]) return res.status(400).json({ error: "That lab room does not belong to this department" });
      roomName = room.rows[0].name;
    }

    await pool.query(
      `INSERT INTO staff_positions (user_id, kind, department, lab_room_id, mobile, assigned_by) VALUES ($1,$2,$3,$4,$5,$6)`,
      [userId, kind, department, labRoomId, mobile, req.user.id]
    );
    await notifyUsers(
      pool, [userId], `You are now a ${POSITION_LABELS[kind]}`,
      `${POSITION_LABELS[kind]} of ${department}${roomName ? `, ${roomName}` : ""}. ${
        kind === "lab_assistant" ? "Open Borrow Desk to handle borrow requests for your lab room."
        : kind === "medical_assistant" ? "Open Medical Papers to review the medical papers of the department's students." : ""}`.trim()
    );
    return res.status(201).json({ message: `${staff.full_name} is now ${POSITION_LABELS[kind]} of ${department}${roomName ? ` (${roomName})` : ""}.` });
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: "This person already has that position" });
    console.error(err);
    return res.status(500).json({ error: "Could not save the position" });
  }
});

/** DELETE /api/staff-positions/admin/positions/:id */
router.delete("/admin/positions/:id", ...positionsAdmin, async (req, res) => {
  try {
    const removed = await pool.query(`DELETE FROM staff_positions WHERE id = $1 RETURNING user_id, kind`, [req.params.id]);
    if (!removed.rows[0]) return res.status(404).json({ error: "Position not found" });
    await notifyUsers(pool, [removed.rows[0].user_id], `You are no longer a ${POSITION_LABELS[removed.rows[0].kind]}`, "The administrative office ended this position.");
    return res.json({ message: "Position removed." });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not remove the position" });
  }
});

/* ============================================================
 * Everyone who adds equipment, and the logged-in person's own positions
 * ============================================================ */

/** GET /api/staff-positions/rooms?department= — lab rooms to choose from when importing equipment. */
router.get("/rooms", requireAuth, requireAdminLevel("main", "department", "administrative"), async (req, res) => {
  const department = clean(req.query.department);
  if (!department) return res.json([]);
  try {
    const rooms = await pool.query(`SELECT id, name FROM lab_rooms WHERE department = $1 ORDER BY name`, [department]);
    return res.json(rooms.rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load lab rooms" });
  }
});

/** GET /api/staff-positions/me — my positions (the dashboard decides which menus to show). */
router.get("/me", requireAuth, async (req, res) => {
  try {
    if (req.user.role !== "other") return res.json({ positions: [] });
    const result = await pool.query(
      `SELECT sp.kind, sp.department, r.name AS lab_room FROM staff_positions sp LEFT JOIN lab_rooms r ON r.id = sp.lab_room_id
       WHERE sp.user_id = $1 ORDER BY sp.kind, sp.department, r.name`,
      [req.user.id]
    );
    return res.json({ positions: result.rows.map((p) => ({ kind: p.kind, kindLabel: POSITION_LABELS[p.kind], department: p.department, labRoom: p.lab_room })) });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load your positions" });
  }
});

module.exports = router;
