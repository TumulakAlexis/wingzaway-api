const express = require("express");
const { getDbPool } = require("../config/db");

const router = express.Router();

// Latest consistent telemetry per unit (carries forward last non-null voltage & current)
router.get("/latest", async (req, res, next) => {
  try {
    const pool = await getDbPool();
    const result = await pool.request().query(`
      SELECT
        COALESCE(latest_row.id, 0) AS id,
        u.unit_code,
        COALESCE(latest_row.voltage, last_v.voltage) AS voltage,
        COALESCE(latest_row.current_amps, last_i.current_amps) AS current_amps,
        COALESCE(
          latest_row.power_watts,
          last_p.power_watts,
          CASE
            WHEN COALESCE(latest_row.voltage, last_v.voltage) IS NOT NULL
             AND COALESCE(latest_row.current_amps, last_i.current_amps) IS NOT NULL
            THEN ROUND(
              COALESCE(latest_row.voltage, last_v.voltage) * COALESCE(latest_row.current_amps, last_i.current_amps),
              2
            )
            ELSE NULL
          END
        ) AS power_watts,
        latest_row.raw_payload,
        latest_row.recorded_at,
        u.status AS unit_status,
        u.location,
        u.name
      FROM dbo.units u
      OUTER APPLY (
        SELECT TOP 1 *
        FROM dbo.telemetry t
        WHERE t.unit_code = u.unit_code
        ORDER BY t.id DESC
      ) latest_row
      OUTER APPLY (
        SELECT TOP 1 voltage
        FROM dbo.telemetry t
        WHERE t.unit_code = u.unit_code AND t.voltage IS NOT NULL
        ORDER BY t.id DESC
      ) last_v
      OUTER APPLY (
        SELECT TOP 1 current_amps
        FROM dbo.telemetry t
        WHERE t.unit_code = u.unit_code AND t.current_amps IS NOT NULL
        ORDER BY t.id DESC
      ) last_i
      OUTER APPLY (
        SELECT TOP 1 power_watts
        FROM dbo.telemetry t
        WHERE t.unit_code = u.unit_code AND t.power_watts IS NOT NULL
        ORDER BY t.id DESC
      ) last_p
      ORDER BY u.unit_code ASC;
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