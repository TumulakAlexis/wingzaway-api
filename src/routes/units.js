const express = require("express");
const { getDbPool, sql } = require("../config/db");

const router = express.Router();

// READ ALL
router.get("/", async (req, res, next) => {
  try {
    const pool = await getDbPool();
    const result = await pool.request().query("SELECT * FROM dbo.units ORDER BY id DESC");
    res.json(result.recordset);
  } catch (err) {
    next(err);
  }
});

// READ ONE
router.get("/:id", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ error: "Invalid unit ID" });
    }

    const pool = await getDbPool();
    const result = await pool
      .request()
      .input("id", sql.Int, id)
      .query("SELECT * FROM dbo.units WHERE id = @id");

    if (!result.recordset[0]) {
      return res.status(404).json({ error: "Unit not found" });
    }

    res.json(result.recordset[0]);
  } catch (err) {
    next(err);
  }
});

// CREATE
router.post("/", async (req, res, next) => {
  try {
    const { unit_code, name, status = "offline", location = "" } = req.body;
    if (!unit_code || !name) {
      return res.status(400).json({ error: "unit_code and name are required" });
    }

    const pool = await getDbPool();
    const result = await pool
      .request()
      .input("unit_code", sql.NVarChar(50), String(unit_code).trim())
      .input("name", sql.NVarChar(120), String(name).trim())
      .input("status", sql.NVarChar(30), String(status).trim())
      .input("location", sql.NVarChar(120), location ? String(location).trim() : null)
      .query(`
        INSERT INTO dbo.units (unit_code, name, status, location)
        OUTPUT INSERTED.*
        VALUES (@unit_code, @name, @status, @location)
      `);

    res.status(201).json(result.recordset[0]);
  } catch (err) {
    if (err.number === 2627 || err.number === 2601) {
      return res.status(409).json({ error: "unit_code already exists" });
    }
    next(err);
  }
});

// UPDATE
router.put("/:id", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const { unit_code, name, status, location } = req.body;
    if (!Number.isInteger(id)) {
      return res.status(400).json({ error: "Invalid unit ID" });
    }

    const pool = await getDbPool();
    const result = await pool
      .request()
      .input("id", sql.Int, id)
      .input("unit_code", sql.NVarChar(50), String(unit_code).trim())
      .input("name", sql.NVarChar(120), String(name).trim())
      .input("status", sql.NVarChar(30), String(status).trim())
      .input("location", sql.NVarChar(120), location ? String(location).trim() : null)
      .query(`
        UPDATE dbo.units
        SET
          unit_code = @unit_code,
          name = @name,
          status = @status,
          location = @location,
          updated_at = SYSUTCDATETIME()
        OUTPUT INSERTED.*
        WHERE id = @id
      `);

    if (!result.recordset[0]) {
      return res.status(404).json({ error: "Unit not found" });
    }

    res.json(result.recordset[0]);
  } catch (err) {
    next(err);
  }
});

// DELETE
router.delete("/:id", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ error: "Invalid unit ID" });
    }

    const pool = await getDbPool();
    const result = await pool
      .request()
      .input("id", sql.Int, id)
      .query("DELETE FROM dbo.units OUTPUT DELETED.id WHERE id = @id");

    if (!result.recordset[0]) {
      return res.status(404).json({ error: "Unit not found" });
    }

    res.json({ deleted: true, id: result.recordset[0].id });
  } catch (err) {
    next(err);
  }
});

module.exports = router;