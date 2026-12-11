const { getDbPool } = require("../config/db");

async function getRecipientEmails(type) {
  const columnMap = {
    turned_on: "notify_on_online",
    turned_off: "notify_on_offline",
    suspicious: "notify_on_suspicious",
  };
  const prefCol = columnMap[type] || "notify_on_suspicious";

  try {
    const pool = await getDbPool();
    const result = await pool.request().query(`
      SELECT email
      FROM dbo.alert_recipients
      WHERE is_active = 1
        AND ${prefCol} = 1
      ORDER BY id ASC
    `);

    const dbEmails = result.recordset
      .map((row) => String(row.email || "").trim())
      .filter(Boolean);

    if (dbEmails.length > 0) {
      return dbEmails;
    }
  } catch (err) {
    console.warn("[AlertMailer] Could not load DB recipients, falling back to env:", err.message);
  }

  return String(process.env.ALERT_EMAIL_TO || "")
    .split(",")
    .map((e) => e.trim())
    .filter(Boolean);
}