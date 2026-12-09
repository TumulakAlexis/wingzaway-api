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

// Recent raw telemetry rows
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

// Today's timeline + multi-day daily rollup (last 14 days)
router.get("/history", async (req, res, next) => {
  try {
    const pool = await getDbPool();

    const todayResult = await pool.request().query(`
      SELECT * FROM (
        SELECT TOP 200
          id,
          unit_code,
          voltage,
          current_amps,
          power_watts,
          recorded_at
        FROM dbo.telemetry
        WHERE CAST(recorded_at AS DATE) = CAST(SYSUTCDATETIME() AS DATE)
        ORDER BY id DESC
      ) recent_today
      ORDER BY id ASC;
    `);

    const dailyResult = await pool.request().query(`
      SELECT
        CONVERT(VARCHAR(10), CAST(recorded_at AS DATE), 23) AS day,
        ROUND(AVG(voltage), 2) AS avg_voltage,
        ROUND(MAX(current_amps), 3) AS max_current,
        ROUND(AVG(power_watts), 2) AS avg_power,
        ROUND(MAX(power_watts), 2) AS peak_power,
        ROUND((AVG(COALESCE(power_watts, 0)) * 24.0) / 1000.0, 4) AS est_kwh,
        COUNT(*) AS reading_count
      FROM dbo.telemetry
      WHERE recorded_at >= DATEADD(DAY, -14, SYSUTCDATETIME())
      GROUP BY CAST(recorded_at AS DATE)
      ORDER BY CAST(recorded_at AS DATE) ASC;
    `);

    res.json({
      today: todayResult.recordset,
      daily: dailyResult.recordset,
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;