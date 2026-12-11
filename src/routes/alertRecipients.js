const express = require("express");
const { getDbPool, sql } = require("../config/db");

const router = express.Router();

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || "").trim());
}

// GET all recipients
router.get("/", async (req, res, next) => {
  try {
    const pool = await getDbPool();
    const result = await pool
      .request()
      .query(`
        SELECT
          id,
          email,
          label,
          notify_on_online,
          notify_on_offline,
          notify_on_suspicious,
          is_active,
          created_at
        FROM dbo.alert_recipients
        ORDER BY id DESC
      `);
    res.json(result.recordset);
  } catch (err) {
    next(err);
  }
});

// POST add a new recipient
router.post("/", async (req, res, next) => {
  try {
    const email = String(req.body?.email || "").trim().toLowerCase();
    const label = req.body?.label ? String(req.body.label).trim() : null;
    const notifyOnOnline = req.body?.notify_on_online !== false;
    const notifyOnOffline = req.body?.notify_on_offline !== false;
    const notifyOnSuspicious = req.body?.notify_on_suspicious !== false;

    if (!isValidEmail(email)) {
      return res.status(400).json({ error: "Please enter a valid email address" });
    }

    const pool = await getDbPool();
    const result = await pool
      .request()
      .input("email", sql.NVarChar(255), email)
      .input("label", sql.NVarChar(120), label)
      .input("notify_on_online", sql.Bit, notifyOnOnline ? 1 : 0)
      .input("notify_on_offline", sql.Bit, notifyOnOffline ? 1 : 0)
      .input("notify_on_suspicious", sql.Bit, notifyOnSuspicious ? 1 : 0)
      .query(`
        INSERT INTO dbo.alert_recipients (
          email,
          label,
          notify_on_online,
          notify_on_offline,
          notify_on_suspicious,
          is_active
        )
        OUTPUT INSERTED.*
        VALUES (
          @email,
          @label,
          @notify_on_online,
          @notify_on_offline,
          @notify_on_suspicious,
          1
        )
      `);

    res.status(201).json(result.recordset[0]);
  } catch (err) {
    if (err.number === 2627 || err.number === 2601) {
      return res.status(409).json({ error: "That email is already in the alert list" });
    }
    next(err);
  }
});

// PATCH update recipient preferences or active state
router.patch("/:id", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ error: "Invalid recipient ID" });
    }

    const pool = await getDbPool();
    const existingRes = await pool
      .request()
      .input("id", sql.Int, id)
      .query("SELECT * FROM dbo.alert_recipients WHERE id = @id");

    const current = existingRes.recordset[0];
    if (!current) {
      return res.status(404).json({ error: "Recipient not found" });
    }

    const notifyOnOnline =
      req.body?.notify_on_online !== undefined
        ? Boolean(req.body.notify_on_online)
        : Boolean(current.notify_on_online);
    const notifyOnOffline =
      req.body?.notify_on_offline !== undefined
        ? Boolean(req.body.notify_on_offline)
        : Boolean(current.notify_on_offline);
    const notifyOnSuspicious =
      req.body?.notify_on_suspicious !== undefined
        ? Boolean(req.body.notify_on_suspicious)
        : Boolean(current.notify_on_suspicious);
    const isActive =
      req.body?.is_active !== undefined
        ? Boolean(req.body.is_active)
        : Boolean(current.is_active);
    const label =
      req.body?.label !== undefined
        ? req.body.label
          ? String(req.body.label).trim()
          : null
        : current.label;

    const result = await pool
      .request()
      .input("id", sql.Int, id)
      .input("label", sql.NVarChar(120), label)
      .input("notify_on_online", sql.Bit, notifyOnOnline ? 1 : 0)
      .input("notify_on_offline", sql.Bit, notifyOnOffline ? 1 : 0)
      .input("notify_on_suspicious", sql.Bit, notifyOnSuspicious ? 1 : 0)
      .input("is_active", sql.Bit, isActive ? 1 : 0)
      .query(`
        UPDATE dbo.alert_recipients
        SET
          label = @label,
          notify_on_online = @notify_on_online,
          notify_on_offline = @notify_on_offline,
          notify_on_suspicious = @notify_on_suspicious,
          is_active = @is_active
        OUTPUT INSERTED.*
        WHERE id = @id
      `);

    res.json(result.recordset[0]);
  } catch (err) {
    next(err);
  }
});

// DELETE remove a recipient
router.delete("/:id", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ error: "Invalid recipient ID" });
    }

    const pool = await getDbPool();
    const result = await pool
      .request()
      .input("id", sql.Int, id)
      .query("DELETE FROM dbo.alert_recipients OUTPUT DELETED.id WHERE id = @id");

    if (!result.recordset[0]) {
      return res.status(404).json({ error: "Recipient not found" });
    }

    res.json({ deleted: true, id: result.recordset[0].id });
  } catch (err) {
    next(err);
  }
});

module.exports = router;