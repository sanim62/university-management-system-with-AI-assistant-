const pool = require("../config/db");
const { canActOnDepartment } = require("./adminScope");

/**
 * Equipment borrow workflow, in the order it happens in real life:
 *
 *   requested  -> student asked online                       (reviewers are notified)
 *   approved   -> a reviewer said yes; the student may now go to the lab
 *   borrowed   -> the lab assistant matched the student's ROLL NUMBER and handed the item over
 *   returned   -> the student brought it back
 *   rejected   -> a reviewer said no (or cancelled an approval before pickup)
 *
 * Stock only goes down at "borrowed" (the physical handover) and back up at "returned".
 * Approving checks that enough units are still free after the other approved-but-not-yet-
 * collected requests, so two students are never promised the last unit.
 */

const ACTIVE_STATUSES = ["requested", "approved", "borrowed"];
const TRANSITIONS = {
  requested: ["approved", "rejected"],
  approved: ["borrowed", "rejected"],
  borrowed: ["returned"],
};
const MAX_NOTIFIED_REVIEWERS = 25;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const cleanText = (value, max = 300) =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;

/** The department a staff member (faculty / other) belongs to right now, read fresh from the database. */
async function staffDepartment(userId, db = pool) {
  const r = await db.query("SELECT department FROM users WHERE id = $1", [userId]);
  return r.rows[0]?.department || null;
}

/**
 * Who may review requests / hand items over for an item stored in `labRoom` of `department`?
 *   - admins: by their admin type (main = all, department admin = own department,
 *             administrative = university-level equipment with no department)
 *   - faculty: equipment of their own department
 *   - staff ("other"): only the lab assistants the administrative office assigned to THAT lab room
 */
async function canManage(req, department, labRoom, db = pool) {
  if (req.user.role === "admin") return canActOnDepartment(req.adminScope, department);
  if (req.user.role === "other") {
    if (!department || !labRoom) return false;
    const r = await db.query(
      `SELECT 1 FROM staff_positions sp JOIN lab_rooms lr ON lr.id = sp.lab_room_id
       WHERE sp.user_id = $1 AND sp.kind = 'lab_assistant' AND lr.department = $2 AND lower(lr.name) = lower($3)`,
      [req.user.id, department, labRoom]
    );
    return r.rows.length > 0;
  }
  const mine = await staffDepartment(req.user.id, db);
  return Boolean(mine) && mine === department;
}

/** SQL condition (on alias `e` = equipment) limiting a list to what this user may manage. */
async function scopeCondition(req, firstParamIndex) {
  if (req.user.role === "admin") {
    const scope = req.adminScope;
    if (scope.level === "main") return { clause: "TRUE", params: [] };
    if (scope.level === "department") return { clause: `e.department = $${firstParamIndex}`, params: [scope.department] };
    return { clause: "e.department IS NULL", params: [] };
  }
  if (req.user.role === "other") {
    return {
      clause: `EXISTS (SELECT 1 FROM staff_positions sp JOIN lab_rooms lr ON lr.id = sp.lab_room_id
                       WHERE sp.user_id = $${firstParamIndex} AND sp.kind = 'lab_assistant'
                         AND lr.department = e.department AND lower(lr.name) = lower(e.lab_room))`,
      params: [req.user.id],
    };
  }
  const mine = await staffDepartment(req.user.id);
  if (!mine) return { clause: "FALSE", params: [] };
  return { clause: `e.department = $${firstParamIndex}`, params: [mine] };
}

async function notify(db, userIds, title, body) {
  if (userIds.length === 0) return;
  await db.query(
    `INSERT INTO notifications (user_id, title, body, kind)
     SELECT unnest($1::int[]), $2, $3, 'equipment'`,
    [userIds, title, body]
  );
}

/**
 * Tells the people who can act on a new request:
 *   equipment of a department -> that department's admin + lab staff of the department
 *                                (lab assistants assigned to that lab room)
 *   nobody found / no department -> the main admins (and administrative admins for
 *                                university-level equipment)
 */
async function notifyReviewers({ requestId, equipment, requester }) {
  let ids = [];
  if (equipment.department) {
    const direct = await pool.query(
      `SELECT id FROM users
       WHERE id <> $2 AND (
         (role = 'admin' AND admin_level = 'department' AND admin_department = $1)
         OR (role = 'faculty' AND department = $1 AND position ILIKE '%lab%')
         OR id IN (SELECT sp.user_id FROM staff_positions sp JOIN lab_rooms lr ON lr.id = sp.lab_room_id
                   WHERE sp.kind = 'lab_assistant' AND lr.department = $1 AND lower(lr.name) = lower($3))
       )
       LIMIT ${MAX_NOTIFIED_REVIEWERS}`,
      [equipment.department, requester.id, equipment.lab_room]
    );
    ids = direct.rows.map((r) => r.id);
  }
  if (ids.length === 0) {
    const fallback = await pool.query(
      `SELECT id FROM users
       WHERE role = 'admin' AND id <> $2
         AND (COALESCE(admin_level, 'main') = 'main' OR ($1::text IS NULL AND admin_level = 'administrative'))
       LIMIT ${MAX_NOTIFIED_REVIEWERS}`,
      [equipment.department || null, requester.id]
    );
    ids = fallback.rows.map((r) => r.id);
  }

  const who = [requester.full_name, requester.roll ? `Roll ${requester.roll}` : null, requester.department]
    .filter(Boolean)
    .join(", ");
  await notify(
    pool,
    ids,
    "New equipment borrow request",
    `${who} asked to borrow ${equipment.name} (${equipment.lab_room}). Open Borrow Desk to review request #${requestId}.`
  );
  return ids.length;
}

/** A student/faculty member asks to borrow an item. */
async function createRequest({ user, equipmentId, purpose }) {
  const eq = await pool.query(
    "SELECT id, name, lab_room, department, quantity_available FROM equipment WHERE id = $1",
    [equipmentId]
  );
  if (eq.rows.length === 0) throw new HttpError(404, "Equipment not found");
  const equipment = eq.rows[0];
  if (equipment.quantity_available <= 0) throw new HttpError(400, "No units currently available to borrow");

  const existing = await pool.query(
    `SELECT status FROM equipment_borrow_requests
     WHERE equipment_id = $1 AND requested_by = $2 AND status = ANY($3::text[]) LIMIT 1`,
    [equipmentId, user.id, ACTIVE_STATUSES]
  );
  if (existing.rows.length > 0) {
    throw new HttpError(409, `You already have an open request for this item (${existing.rows[0].status}). Check "My borrow requests".`);
  }

  let created;
  try {
    created = await pool.query(
      `INSERT INTO equipment_borrow_requests (equipment_id, requested_by, purpose)
       VALUES ($1, $2, $3) RETURNING id, status`,
      [equipmentId, user.id, cleanText(purpose)]
    );
  } catch (err) {
    if (err.code === "23505") throw new HttpError(409, "You already have an open request for this item.");
    throw err;
  }

  // Telling reviewers is best effort: a notification problem must not lose the request.
  try {
    const who = await pool.query("SELECT id, full_name, roll, department FROM users WHERE id = $1", [user.id]);
    await notifyReviewers({ requestId: created.rows[0].id, equipment, requester: who.rows[0] });
  } catch (err) {
    console.warn("Could not notify borrow reviewers:", err.message);
  }
  return created.rows[0];
}

/** The signed-in person's own requests (newest first). */
async function listMine(userId) {
  const r = await pool.query(
    `SELECT r.id, r.status, r.purpose, r.review_note, r.requested_at, r.decided_at, r.handed_over_at, r.returned_at,
            e.name AS equipment_name, e.lab_room, u.roll AS requester_roll
     FROM equipment_borrow_requests r
     JOIN equipment e ON e.id = r.equipment_id
     JOIN users u ON u.id = r.requested_by
     WHERE r.requested_by = $1
     ORDER BY r.requested_at DESC
     LIMIT 50`,
    [userId]
  );
  return r.rows;
}

/**
 * Requests a reviewer / lab assistant may see.
 * @param {object} filters { status: requested|approved|borrowed|active|history, roll?: string, q?: string }
 */
async function listForDesk(req, { status = "active", roll, q }) {
  const params = [];
  const conditions = [];

  if (status === "history") conditions.push("r.status IN ('returned', 'rejected')");
  else if (status === "active") conditions.push("r.status IN ('requested', 'approved', 'borrowed')");
  else if (ACTIVE_STATUSES.includes(status)) {
    params.push(status);
    conditions.push(`r.status = $${params.length}`);
  } else throw new HttpError(400, "Unknown status filter");

  const rollText = cleanText(roll, 30);
  if (rollText) {
    params.push(`${rollText}%`);
    conditions.push(`u.roll ILIKE $${params.length}`);
  }
  const search = cleanText(q, 60);
  if (search) {
    params.push(`%${search}%`);
    conditions.push(`(u.full_name ILIKE $${params.length} OR e.name ILIKE $${params.length})`);
  }

  const scope = await scopeCondition(req, params.length + 1);
  params.push(...scope.params);
  conditions.push(scope.clause);

  const newestFirst = status === "history";
  const result = await pool.query(
    `SELECT r.id, r.status, r.purpose, r.review_note, r.requested_at, r.decided_at, r.handed_over_at, r.returned_at,
            e.name AS equipment_name, e.lab_room, e.department AS equipment_department, e.quantity_available,
            u.full_name AS requester_name, u.roll AS requester_roll, u.role AS requester_role,
            u.department AS requester_department, u.mobile AS requester_mobile
     FROM equipment_borrow_requests r
     JOIN equipment e ON e.id = r.equipment_id
     JOIN users u ON u.id = r.requested_by
     WHERE ${conditions.join(" AND ")}
     ORDER BY r.requested_at ${newestFirst ? "DESC" : "ASC"}
     LIMIT 100`,
    params
  );
  return result.rows;
}

/** Moves a request to its next step (approve / reject / hand over / return). */
async function changeStatus({ req, id, status, note, roll }) {
  if (![...Object.values(TRANSITIONS).flat()].includes(status)) {
    throw new HttpError(400, "status must be one of: approved, rejected, borrowed, returned");
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // Lock the request and its equipment row so two people acting at once can't clash.
    const found = await client.query(
      `SELECT r.id, r.status, r.equipment_id, r.requested_by,
              e.name AS equipment_name, e.lab_room, e.department AS equipment_department,
              e.quantity_available, e.quantity_total,
              u.roll AS requester_roll
       FROM equipment_borrow_requests r
       JOIN equipment e ON e.id = r.equipment_id
       JOIN users u ON u.id = r.requested_by
       WHERE r.id = $1
       FOR UPDATE OF r, e`,
      [id]
    );
    if (found.rows.length === 0) throw new HttpError(404, "Borrow request not found");
    const row = found.rows[0];

    if (!(await canManage(req, row.equipment_department, row.lab_room, client))) {
      throw new HttpError(403, req.user.role === "other" ? "You can only handle borrow requests for the lab room you are assigned to." : "You can only handle borrow requests for equipment of your own department.");
    }
    if (!TRANSITIONS[row.status]?.includes(status)) {
      throw new HttpError(409, `This request is "${row.status}", so it can't be changed to "${status}".`);
    }

    const reviewNote = cleanText(note);

    if (status === "approved") {
      const reserved = await client.query(
        `SELECT count(*)::int AS n FROM equipment_borrow_requests
         WHERE equipment_id = $1 AND status = 'approved' AND id <> $2`,
        [row.equipment_id, row.id]
      );
      if (row.quantity_available - reserved.rows[0].n <= 0) {
        throw new HttpError(409, "Every free unit is already promised to other approved requests.");
      }
    }

    if (status === "borrowed") {
      // The physical handover: the roll number the assistant reads from the student's ID
      // must be the roll number this request was made under.
      if (row.requester_roll) {
        const typed = String(roll || "").trim().toLowerCase();
        if (!typed) throw new HttpError(400, "Enter the student's roll number to confirm the handover.");
        if (typed !== row.requester_roll.toLowerCase()) {
          throw new HttpError(400, "That roll number does not match this request. Do not hand the item over.");
        }
      }
      const taken = await client.query(
        "UPDATE equipment SET quantity_available = quantity_available - 1 WHERE id = $1 AND quantity_available > 0",
        [row.equipment_id]
      );
      if (taken.rowCount === 0) throw new HttpError(409, "No unit is available to hand over right now.");
    }

    if (status === "returned") {
      await client.query(
        "UPDATE equipment SET quantity_available = LEAST(quantity_available + 1, quantity_total) WHERE id = $1",
        [row.equipment_id]
      );
    }

    if (status === "approved" || status === "rejected") {
      await client.query(
        `UPDATE equipment_borrow_requests
         SET status = $1, decided_at = now(), decided_by = $2, review_note = $3 WHERE id = $4`,
        [status, req.user.id, reviewNote, row.id]
      );
    } else if (status === "borrowed") {
      await client.query(
        `UPDATE equipment_borrow_requests SET status = 'borrowed', handed_over_at = now(), handed_over_by = $1 WHERE id = $2`,
        [req.user.id, row.id]
      );
    } else {
      await client.query(
        `UPDATE equipment_borrow_requests SET status = 'returned', returned_at = now() WHERE id = $1`,
        [row.id]
      );
    }

    const messages = {
      approved:
        `Approved: ${row.equipment_name}. Go to ${row.lab_room} and show your ` +
        `${row.requester_roll ? `roll number (${row.requester_roll})` : "university ID"} to the lab assistant to collect it.` +
        (reviewNote ? ` Note: ${reviewNote}` : ""),
      rejected: `Not approved: ${row.equipment_name}.` + (reviewNote ? ` Reason: ${reviewNote}` : ""),
      borrowed: `${row.equipment_name} has been handed over to you. Please return it to ${row.lab_room} when you are done.`,
      returned: `${row.equipment_name} is marked as returned. Thank you!`,
    };
    await notify(client, [row.requested_by], "Borrow request update", messages[status]);

    await client.query("COMMIT");
    return { message: "Status updated", status };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { HttpError, createRequest, listMine, listForDesk, changeStatus };
