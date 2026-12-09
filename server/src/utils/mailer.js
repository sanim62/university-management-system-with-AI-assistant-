const nodemailer = require("nodemailer");
require("dotenv").config();

let transporter = null;

function getTransporter() {
  if (transporter) return transporter;

  if (!process.env.SMTP_HOST) {
    // No SMTP configured — fall back to logging the code to the console.
    // Useful for local development before real email credentials exist.
    return null;
  }

  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: false,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });

  return transporter;
}

async function sendVerificationCode(toEmail, code) {
  const t = getTransporter();

  if (!t) {
    console.warn(
      `[mailer] SMTP not configured — verification code for ${toEmail}: ${code}`
    );
    return { simulated: true };
  }

  return t.sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    to: toEmail,
    subject: "Your verification code",
    text: `Your verification code is: ${code}\n\nThis code expires in 15 minutes. If you did not request this, ignore this email.`,
  });
}

module.exports = { sendVerificationCode };
