const express = require("express");
const { getDbPool } = require("../config/db");

const router = express.Router();

// Latest telemetry row per unit + recent history
router.get("/latest", async (req, res, next) => {
  try {
    const pool = await getDbPool();
    const result = await pool.request().query(`
      WITH RankedTelemetry AS (
        SELECT
          t.id,
          t.unit_code,
          t.voltage,
          t.current_amps,
          t.power_watts,
          t.raw_payload,
          t.recorded_at,
          u.status AS unit_status,
          u.location,
          u.name,
          ROW_NUMBER() OVER (PARTITION BY t.unit_code ORDER BY t.id DESC) AS rn
        FROM dbo.telemetry t
        LEFT JOIN dbo.units u ON u.unit_code = t.unit_code
      )
      SELECT
        id,
        unit_code,
        voltage,
        current_amps,
        power_watts,
        raw_payload,
        recorded_at,
        unit_status,
        location,
        name
      FROM RankedTelemetry
      WHERE rn = 1
      ORDER BY unit_code ASC;
    `);

    res.json(result.recordset);
  } catch (err) {
    next(err);
  }
});

router.get("/recent", async (req, res, next) => {
  try {
    const pool = await getDbPool();
    const result = await pool.request().query(`
      SELECT TOP 20
        id,
        unit_code,
        voltage,
        current_amps,
        power_watts,
        raw_payload,
        recorded_at
      FROM dbo.telemetry
      ORDER BY id DESC;
    `);

    res.json(result.recordset);
  } catch (err) {
    next(err);
  }
});

module.exports = router;