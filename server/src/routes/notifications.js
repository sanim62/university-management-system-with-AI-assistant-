const express = require("express");
const pool = require("../config/db");
const { requireAuth } = require("../middleware/auth");

const router = express.Router();

/** GET /api/notifications — the logged-in user's own notifications only. */
router.get("/", requireAuth, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, title, body, kind, is_read, created_at
       FROM notifications
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 100`,
      [req.user.id]
    );
    return res.json(result.rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not fetch notifications" });
  }
});

/** PATCH /api/notifications/:id/read */
router.patch("/:id/read", requireAuth, async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE notifications SET is_read = TRUE
       WHERE id = $1 AND user_id = $2
       RETURNING id`,
      [req.params.id, req.user.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Notification not found" });
    }
    return res.json({ message: "Marked as read" });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not update notification" });
  }
});

module.exports = router;
