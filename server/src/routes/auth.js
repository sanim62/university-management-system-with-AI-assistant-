const express = require("express");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const pool = require("../config/db");
const { sendVerificationCode } = require("../utils/mailer");
require("dotenv").config();

const router = express.Router();

const ALLOWED_DOMAIN = process.env.ALLOWED_EMAIL_DOMAIN || "kuet.ac.bd";
const CODE_TTL_MINUTES = 15;

function isAllowedEmail(email) {
  return typeof email === "string" && email.toLowerCase().endsWith(ALLOWED_DOMAIN.toLowerCase());
}

function generateCode() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, "0");
}

function signToken(user) {
  return jwt.sign(
    {
      id: user.id,
      role: user.role,
      roll: user.roll,
      department: user.department,
      session: user.session,
      year_semester: user.year_semester,
    },
    process.env.JWT_SECRET,
    { expiresIn: "7d" }
  );
}

router.post("/register", async (req, res) => {
  const { fullName, email, password, role, roll, hallName, mobile, position } = req.body;

  if (!fullName || !email || !password || !role) {
    return res.status(400).json({ error: "fullName, email, password, and role are required" });
  }

  if (!["student", "faculty", "other"].includes(role)) {
    return res.status(400).json({ error: "role must be one of: student, faculty, other" });
  }

  if (!isAllowedEmail(email)) {
    return res.status(400).json({ error: `Email must end in ${ALLOWED_DOMAIN}` });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    let matchQuery;
    let matchParams;
    if (role === "student") {
      if (!roll) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "roll is required for student registration" });
      }
      matchQuery = `
        SELECT * FROM pre_verifications
        WHERE role = 'student' AND used = FALSE
          AND lower(full_name) = lower($1)
          AND roll = $2
        LIMIT 1
      `;
      matchParams = [fullName, roll];
    } else {
      if (!position) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "position is required for faculty/other registration" });
      }
      matchQuery = `
        SELECT * FROM pre_verifications
        WHERE role IN ('faculty', 'other') AND used = FALSE
          AND lower(full_name) = lower($1)
          AND lower(position) = lower($2)
        LIMIT 1
      `;
      matchParams = [fullName, position];
    }

    const matchResult = await client.query(matchQuery, matchParams);
    if (matchResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(403).json({
        error:
          "No matching university record found for the details provided. " +
          "Please contact admin to confirm your identity record exists.",
      });
    }
    const pv = matchResult.rows[0];

    const existing = await client.query("SELECT id FROM users WHERE email = $1", [email]);
    if (existing.rows.length > 0) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "An account with this email already exists" });
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const insertUser = await client.query(
      `INSERT INTO users
        (pre_verification_id, full_name, email, password_hash, role, roll, hall_name, mobile,
         position, department, session, year_semester, section, is_verified)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, FALSE)
       RETURNING id, email, role`,
      [
        pv.id,
        pv.full_name,
        email,
        passwordHash,
        pv.role === "other" ? "other" : pv.role,
        pv.roll || null,
        pv.hall_name || null,
        pv.mobile || null,
        pv.position || null,
        pv.department || null,
        pv.session || null,
        pv.year_semester || null,
        pv.section || null,
      ]
    );
    const newUser = insertUser.rows[0];

    const code = generateCode();
    const expiresAt = new Date(Date.now() + CODE_TTL_MINUTES * 60 * 1000);
    await client.query(
      `INSERT INTO verification_codes (user_id, code, expires_at) VALUES ($1,$2,$3)`,
      [newUser.id, code, expiresAt]
    );

    await client.query("COMMIT");

    await sendVerificationCode(email, code);

    return res.status(201).json({
      message: "Registered. A verification code has been sent to your email.",
      userId: newUser.id,
      email: newUser.email,
    });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    return res.status(500).json({ error: "Registration failed" });
  } finally {
    client.release();
  }
});

router.post("/verify", async (req, res) => {
  const { email, code } = req.body;
  if (!email || !code) {
    return res.status(400).json({ error: "email and code are required" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const userResult = await client.query("SELECT * FROM users WHERE email = $1", [email]);
    if (userResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "No account found for this email" });
    }
    const user = userResult.rows[0];

    if (user.is_verified) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "Account is already verified" });
    }

    const codeResult = await client.query(
      `SELECT * FROM verification_codes
       WHERE user_id = $1 AND code = $2 AND consumed = FALSE AND expires_at > now()
       ORDER BY created_at DESC LIMIT 1`,
      [user.id, code]
    );
    if (codeResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "Invalid or expired verification code" });
    }

    await client.query("UPDATE users SET is_verified = TRUE WHERE id = $1", [user.id]);
    await client.query("UPDATE verification_codes SET consumed = TRUE WHERE id = $1", [
      codeResult.rows[0].id,
    ]);
    if (user.pre_verification_id) {
      await client.query("UPDATE pre_verifications SET used = TRUE WHERE id = $1", [
        user.pre_verification_id,
      ]);
    }

    await client.query("COMMIT");

    const token = signToken(user);
    return res.json({
      message: "Account verified",
      token,
      user: {
        id: user.id,
        fullName: user.full_name,
        email: user.email,
        role: user.role,
        roll: user.roll,
        department: user.department,
        // Only meaningful for admins: which kind of admin this is (a department admin's department is in adminDepartment).
        adminLevel: user.role === "admin" ? user.admin_level || "main" : null,
        adminDepartment: user.role === "admin" ? user.admin_department || null : null,
      },
    });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    return res.status(500).json({ error: "Verification failed" });
  } finally {
    client.release();
  }
});

router.post("/resend-code", async (req, res) => {
  const { email } = req.body;
  if (!email) return res.status(400).json({ error: "email is required" });

  try {
    const userResult = await pool.query("SELECT * FROM users WHERE email = $1", [email]);
    if (userResult.rows.length === 0) {
      return res.status(404).json({ error: "No account found for this email" });
    }
    const user = userResult.rows[0];
    if (user.is_verified) {
      return res.status(400).json({ error: "Account is already verified" });
    }

    const code = generateCode();
    const expiresAt = new Date(Date.now() + CODE_TTL_MINUTES * 60 * 1000);
    await pool.query(
      `INSERT INTO verification_codes (user_id, code, expires_at) VALUES ($1,$2,$3)`,
      [user.id, code, expiresAt]
    );
    await sendVerificationCode(email, code);

    return res.json({ message: "A new verification code has been sent" });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not resend code" });
  }
});

router.post("/login", async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: "email and password are required" });
  }

  try {
    const result = await pool.query("SELECT * FROM users WHERE email = $1", [email]);
    if (result.rows.length === 0) {
      return res.status(401).json({ error: "Invalid email or password" });
    }
    const user = result.rows[0];

    if (!user.is_verified) {
      return res.status(403).json({ error: "Please verify your email before logging in" });
    }

    const passwordOk = await bcrypt.compare(password, user.password_hash);
    if (!passwordOk) {
      return res.status(401).json({ error: "Invalid email or password" });
    }

    const token = signToken(user);
    return res.json({
      token,
      user: {
        id: user.id,
        fullName: user.full_name,
        email: user.email,
        role: user.role,
        roll: user.roll,
        department: user.department,
        // Only meaningful for admins: which kind of admin this is (a department admin's department is in adminDepartment).
        adminLevel: user.role === "admin" ? user.admin_level || "main" : null,
        adminDepartment: user.role === "admin" ? user.admin_department || null : null,
      },
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Login failed" });
  }
});

module.exports = router;