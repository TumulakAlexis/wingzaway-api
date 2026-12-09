const mqtt = require("mqtt");
const { getDbPool, sql } = require("../config/db");

function parseNumber(val) {
  if (val === null || val === undefined) return null;
  if (typeof val === "number") return Number.isFinite(val) ? val : null;
  const cleaned = String(val).replace(/[^0-9.-]+/g, "").trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function startMqttIngest() {
  const host = process.env.HIVEMQ_HOST;
  const port = Number(process.env.HIVEMQ_PORT || 8883);
  const topic = process.env.HIVEMQ_TOPIC || "#";

  if (!host || !process.env.HIVEMQ_USERNAME || !process.env.HIVEMQ_PASSWORD) {
    console.warn("MQTT ingest skipped: missing HIVEMQ_* env variables");
    return null;
  }

  const protocol = port === 8883 ? "mqtts" : "mqtt";
  const client = mqtt.connect(`${protocol}://${host}:${port}`, {
    username: process.env.HIVEMQ_USERNAME,
    password: process.env.HIVEMQ_PASSWORD,
    reconnectPeriod: 5000,
  });

  client.on("connect", () => {
    console.log("Connected to HiveMQ Cloud");
    client.subscribe(topic, { qos: 1 }, (err) => {
      if (err) {
        console.error("MQTT subscribe error:", err.message);
      } else {
        console.log(`Subscribed to MQTT topic: ${topic}`);
      }
    });
  });

  client.on("message", async (receivedTopic, payloadBuffer) => {
    const rawText = payloadBuffer.toString("utf8").trim();
    console.log(`[MQTT ${receivedTopic}] ${rawText}`);

    const parts = String(receivedTopic).split("/").filter(Boolean);
    // Expected topic pattern: wingzaway/device001/<metric>
    const unitCode = parts[1] || "device001";
    const metric = (parts[2] || "").toLowerCase();

    let status = null;
    let voltage = null;
    let currentAmps = null;
    let powerWatts = null;

    try {
      const parsed = JSON.parse(rawText);
      if (parsed.unit_code) {
        // Keep parsed unit_code if explicitly provided
      }
      if (parsed.status) {
        const s = String(parsed.status).toUpperCase();
        if (s.includes("AC_NOT_PRESENT") || s.includes("AC_OFF") || s === "OFFLINE") {
          status = "offline";
        } else if (s.includes("AC_PRESENT") || s === "ONLINE") {
          status = "online";
        }
      }
      voltage = parseNumber(parsed.voltage);
      currentAmps = parseNumber(parsed.current_amps ?? parsed.current);
      powerWatts = parseNumber(parsed.power_watts ?? parsed.power);
    } catch {
      const upper = rawText.toUpperCase();
      if (metric === "ac_status" || upper.includes("AC_PRESENT") || upper.includes("AC_NOT_PRESENT")) {
        if (upper.includes("AC_NOT_PRESENT") || upper.includes("AC_OFF")) {
          status = "offline";
        } else if (upper.includes("AC_PRESENT")) {
          status = "online";
        }
      } else if (metric === "voltage") {
        voltage = parseNumber(rawText);
      } else if (metric === "current") {
        currentAmps = parseNumber(rawText);
      } else if (metric === "power") {
        powerWatts = parseNumber(rawText);
      }
    }

    try {
      const pool = await getDbPool();

      if (status) {
        await pool
          .request()
          .input("unit_code", sql.NVarChar(50), unitCode)
          .input("status", sql.NVarChar(30), status)
          .query(`
            UPDATE dbo.units
            SET status = @status, updated_at = SYSUTCDATETIME()
            WHERE unit_code = @unit_code
          `);
      }

      if (voltage !== null || currentAmps !== null || powerWatts !== null) {
        let effectiveVoltage = voltage;
        let effectiveCurrent = currentAmps;

        if (effectiveVoltage === null) {
          const vRes = await pool
            .request()
            .input("unit_code", sql.NVarChar(50), unitCode)
            .query(`
              SELECT TOP 1 voltage
              FROM dbo.telemetry
              WHERE unit_code = @unit_code AND voltage IS NOT NULL
              ORDER BY id DESC
            `);
          effectiveVoltage = parseNumber(vRes.recordset[0]?.voltage);
        }

        if (effectiveCurrent === null) {
          const iRes = await pool
            .request()
            .input("unit_code", sql.NVarChar(50), unitCode)
            .query(`
              SELECT TOP 1 current_amps
              FROM dbo.telemetry
              WHERE unit_code = @unit_code AND current_amps IS NOT NULL
              ORDER BY id DESC
            `);
          effectiveCurrent = parseNumber(iRes.recordset[0]?.current_amps);
        }

        const computedPower =
          powerWatts !== null
            ? powerWatts
            : effectiveVoltage !== null && effectiveCurrent !== null
            ? Number((effectiveVoltage * effectiveCurrent).toFixed(2))
            : null;

        await pool
          .request()
          .input("unit_code", sql.NVarChar(50), unitCode)
          .input("voltage", sql.Float, voltage)
          .input("current_amps", sql.Float, currentAmps)
          .input("power_watts", sql.Float, computedPower)
          .input("raw_payload", sql.NVarChar(sql.MAX), rawText)
          .query(`
            INSERT INTO dbo.telemetry (unit_code, voltage, current_amps, power_watts, raw_payload)
            VALUES (@unit_code, @voltage, @current_amps, @power_watts, @raw_payload)
          `);
      }
    } catch (err) {
      console.error("Failed to process MQTT message:", err.message);
    }
  });

  client.on("error", (err) => {
    console.error("HiveMQ Cloud client error:", err.message);
  });

  return client;
}

module.exports = { startMqttIngest };