const nodemailer = require("nodemailer");
const { getDbPool } = require("../config/db");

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

async function sendAlertEmail({
  type = "turned_off",
  unitCode = "UNKNOWN",
  location = "",
  timestamp = new Date().toISOString(),
  message = "",
}) {
  const columnMap = {
    turned_on: "notify_on_online",
    turned_off: "notify_on_offline",
    suspicious: "notify_on_suspicious",
  };

  const filterColumn = columnMap[type] || "notify_on_offline";
  const pool = await getDbPool();

  const result = await pool.request().query(`
    SELECT email
    FROM dbo.alert_recipients
    WHERE is_active = 1 AND ${filterColumn} = 1
  `);

  const recipients = (result.recordset || [])
    .map((row) => String(row.email || "").trim())
    .filter(Boolean);

  if (recipients.length === 0) {
    return {
      sent: false,
      reason: "No active recipients subscribed to this alert type",
    };
  }

  const transporter = createTransporter();
  if (!transporter) {
    return { sent: false, reason: "SMTP credentials not configured" };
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
    message ||
      (type === "turned_off"
        ? `AC power is no longer detected on ${unitCode}.`
        : `AC power is present on ${unitCode}.`),
  ].join("\n");

  await transporter.sendMail({
    from: process.env.ALERT_EMAIL_FROM || process.env.SMTP_USER,
    to: recipients.join(", "),
    subject,
    text: textBody,
  });

  return { sent: true, recipientsCount: recipients.length };
}

module.exports = { sendAlertEmail };