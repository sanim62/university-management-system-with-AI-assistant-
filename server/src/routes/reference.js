const express = require("express");
const pool = require("../config/db");

const router = express.Router();

// These are intentionally public (no requireAuth) — a prospective
// student needs the department/hall dropdown on the Register page
// BEFORE they have an account or a JWT.

/**
 * GET /api/reference/departments
 * Returns departments grouped by faculty, plus standalone institutes,
 * for a grouped <select> (optgroup) on Register and the admin
 * pre-verification form.
 */
router.get("/departments", async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT d.id, d.name, d.kind, f.name AS faculty_name
       FROM departments d
       LEFT JOIN faculties f ON f.id = d.faculty_id
       ORDER BY f.name NULLS LAST, d.name`
    );

    const faculties = {};
    const institutes = [];

    for (const row of result.rows) {
      if (row.kind === "institute") {
        institutes.push({ id: row.id, name: row.name });
      } else {
        const facultyName = row.faculty_name || "Other";
        if (!faculties[facultyName]) faculties[facultyName] = [];
        faculties[facultyName].push({ id: row.id, name: row.name });
      }
    }

    return res.json({
      faculties: Object.entries(faculties).map(([name, departments]) => ({
        faculty: name,
        departments,
      })),
      institutes,
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load departments" });
  }
});

/** GET /api/reference/halls */
router.get("/halls", async (req, res) => {
  try {
    const result = await pool.query(`SELECT id, name FROM halls ORDER BY name`);
    return res.json(result.rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load halls" });
  }
});

/**
 * GET /api/reference/positions?category=academic|administrative
 * category is optional — omit it to get both.
 */
router.get("/positions", async (req, res) => {
  const { category } = req.query;
  try {
    const result = category
      ? await pool.query(`SELECT id, name, category FROM positions WHERE category = $1 ORDER BY name`, [category])
      : await pool.query(`SELECT id, name, category FROM positions ORDER BY category, name`);
    return res.json(result.rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load positions" });
  }
});

module.exports = router;