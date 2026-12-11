const mqtt = require("mqtt");
const { getDbPool, sql } = require("../config/db");
const { sendAlertEmail } = require("./alertMailer");

const lastStatusByUnit = new Map();

function parseNumber(val) {
  const match = String(val).match(/-?\d+(\.\d+)?/);
  return match ? Number(match[0]) : null;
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

    const parts = receivedTopic.split("/");
    // Expected pattern: wingzaway/{deviceId}/{metric}
    const unitCode = parts[1] || "device001";
    const metric = parts[2] || "";

    try {
      const pool = await getDbPool();

      if (metric === "ac_status") {
        let nextStatus = null;
        if (rawText === "AC_PRESENT") nextStatus = "online";
        if (rawText === "AC_NOT_PRESENT" || rawText === "AC_OFF") {
          nextStatus = "offline";
        }

        if (nextStatus) {
          const prevStatus = lastStatusByUnit.get(unitCode);

          await pool
            .request()
            .input("unit_code", sql.NVarChar(50), unitCode)
            .input("status", sql.NVarChar(30), nextStatus)
            .query(`
              UPDATE dbo.units
              SET status = @status, updated_at = SYSUTCDATETIME()
              WHERE unit_code = @unit_code
            `);

          lastStatusByUnit.set(unitCode, nextStatus);

          if (prevStatus && prevStatus !== nextStatus && nextStatus === "offline") {
            sendAlertEmail({
              type: "turned_off",
              unitCode,
              timestamp: new Date().toISOString(),
              message: `AC power lost (${rawText}) on ${unitCode}.`,
            }).catch((err) => {
              console.error("Failed to send turn-off email:", err.message);
            });
          }
        }
      }

      if (metric === "voltage" || metric === "current") {
        const numericVal = parseNumber(rawText);
        if (numericVal !== null && Number.isFinite(numericVal)) {
          const voltage = metric === "voltage" ? numericVal : null;
          const currentAmps = metric === "current" ? numericVal : null;

          await pool
            .request()
            .input("unit_code", sql.NVarChar(50), unitCode)
            .input("voltage", sql.Float, voltage)
            .input("current_amps", sql.Float, currentAmps)
            .input(
              "raw_payload",
              sql.NVarChar(sql.MAX),
              `${receivedTopic}: ${rawText}`
            )
            .query(`
              INSERT INTO dbo.telemetry (unit_code, voltage, current_amps, raw_payload)
              VALUES (@unit_code, @voltage, @current_amps, @raw_payload)
            `);
        }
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