const express = require("express");
const nodemailer = require("nodemailer");
const { getDbPool, sql } = require("../config/db");

const router = express.Router();

function createTransporter() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  if (!host || !user || !pass) {
    return null;
  }

  return nodemailer.createTransport({
    host,
    port,
    secure: process.env.SMTP_SECURE === "true" || port === 465,
    auth: { user, pass },
  });
}

router.post("/email", async (req, res, next) => {
  try {
    const {
      type = "suspicious",
      unitCode = "UNKNOWN",
      location = "",
      timestamp = new Date().toLocaleTimeString(),
      message = "",
    } = req.body || {};

    const columnMap = {
      turned_on: "notify_on_online",
      turned_off: "notify_on_offline",
      suspicious: "notify_on_suspicious",
    };

    const filterColumn = columnMap[type] || "notify_on_suspicious";
    const pool = await getDbPool();

    const result = await pool.request().query(`
      SELECT email, label
      FROM dbo.alert_recipients
      WHERE is_active = 1 AND ${filterColumn} = 1
    `);

    const recipients = (result.recordset || [])
      .map((r) => r.email)
      .filter(Boolean);

    if (recipients.length === 0) {
      return res.json({
        sent: false,
        reason: "No active recipients subscribed to this alert type",
      });
    }

    const transporter = createTransporter();
    if (!transporter) {
      console.warn("Alert email skipped: SMTP_HOST, SMTP_USER, or SMTP_PASS is missing");
      return res.status(503).json({
        sent: false,
        error: "Email service is not configured on the server",
      });
    }

    const subjectMap = {
      turned_on: `[Wingzaway Alert] ${unitCode} is now ONLINE`,
      turned_off: `[Wingzaway Alert] ${unitCode} went OFFLINE`,
      suspicious: `[Wingzaway Alert] Suspicious stagnation on ${unitCode} (1m)`,
    };

    const subject = subjectMap[type] || `[Wingzaway Alert] ${unitCode}`;
    const textBody = [
      `Unit: ${unitCode}${location ? ` (${location})` : ""}`,
      `Alert Type: ${type}`,
      `Time: ${timestamp}`,
      message ? `Details: ${message}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    await transporter.sendMail({
      from: process.env.ALERT_EMAIL_FROM || process.env.SMTP_USER,
      to: recipients.join(", "),
      subject,
      text: textBody,
    });

    res.json({ sent: true, recipientsCount: recipients.length });
  } catch (err) {
    next(err);
  }
});

module.exports = router;