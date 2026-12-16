const mqtt = require("mqtt");
const { getDbPool, sql } = require("../config/db");
const { sendAlertEmail } = require("./alertMailer");

const STALE_THRESHOLD_MS = 60 * 1000; // 1 minute

// Per-unit state for power transitions and 1-minute stagnation tracking
const unitStateMap = new Map();

function parseNumber(val) {
  const match = String(val).match(/-?\d+(\.\d+)?/);
  return match ? Number(match[0]) : null;
}

function getOrCreateState(unitCode) {
  const key = String(unitCode).trim().toLowerCase();
  if (!unitStateMap.has(key)) {
    unitStateMap.set(key, {
      unitCode: String(unitCode).trim(),
      status: null, // "online" | "offline"
      voltage: null,
      currentAmps: null,
      signature: null,
      unchangedSince: Date.now(),
      suspiciousAlerted: false,
    });
  }
  return unitStateMap.get(key);
}

function startStagnationWatchdog() {
  return setInterval(async () => {
    const now = Date.now();

    for (const state of unitStateMap.values()) {
      // Only flag suspicious stagnation while the unit is online
      if (state.status !== "online") continue;
      if (!state.signature) continue;

      const elapsed = now - state.unchangedSince;
      if (elapsed >= STALE_THRESHOLD_MS && !state.suspiciousAlerted) {
        state.suspiciousAlerted = true;
        try {
          await sendAlertEmail({
            type: "suspicious",
            unitCode: state.unitCode,
            timestamp: new Date().toISOString(),
            message: `SUSPICIOUS: Telemetry values on ${state.unitCode} have remained unchanged for 1 minute while online.`,
          });
        } catch (err) {
          console.error(
            "Failed to send SUSPICIOUS alert email:",
            err.message
          );
        }
      }
    }
  }, 5000);
}

function startMqttIngest() {
  const host = process.env.HIVEMQ_HOST;
  const port = Number(process.env.HIVEMQ_PORT || 8883);
  const topic = process.env.HIVEMQ_TOPIC || "#";

  if (!host || !process.env.HIVEMQ_USERNAME || !process.env.HIVEMQ_PASSWORD) {
    console.warn("MQTT ingest skipped: missing HIVEMQ_* env variables");
    return null;
  }

  startStagnationWatchdog();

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
    const state = getOrCreateState(unitCode);

    try {
      const pool = await getDbPool();

      if (metric === "ac_status") {
        const normalizedPayload = rawText.toUpperCase();
        let nextStatus = null;

        if (
          normalizedPayload === "AC_IS_PRESENT" ||
          normalizedPayload === "AC_PRESENT"
        ) {
          nextStatus = "online";
        } else if (
          normalizedPayload === "AC_IS_NOT_PRESENT" ||
          normalizedPayload === "AC_NOT_PRESENT" ||
          normalizedPayload === "AC_OFF"
        ) {
          nextStatus = "offline";
        }

        if (nextStatus) {
          const prevStatus = state.status;
          state.status = nextStatus;

          if (nextStatus === "offline") {
            state.suspiciousAlerted = false;
          } else if (prevStatus !== "online") {
            state.unchangedSince = Date.now();
            state.suspiciousAlerted = false;
          }

          await pool
            .request()
            .input("unit_code", sql.NVarChar(50), unitCode)
            .input("status", sql.NVarChar(30), nextStatus)
            .query(`
              UPDATE dbo.units
              SET status = @status, updated_at = SYSUTCDATETIME()
              WHERE unit_code = @unit_code
            `);

          if (prevStatus !== null && prevStatus !== nextStatus) {
            const isConnected = nextStatus === "online";
            sendAlertEmail({
              type: isConnected ? "turned_on" : "turned_off",
              unitCode,
              timestamp: new Date().toISOString(),
              message: isConnected
                ? `CONNECTED: ${rawText} detected on ${unitCode}.`
                : `DISCONNECTED: ${rawText} detected on ${unitCode}.`,
            }).catch((err) => {
              console.error(
                `Failed to send ${isConnected ? "CONNECTED" : "DISCONNECTED"} email:`,
                err.message
              );
            });
          }
        }
      }

      if (metric === "voltage" || metric === "current") {
        const numericVal = parseNumber(rawText);
        if (numericVal !== null && Number.isFinite(numericVal)) {
          const voltage = metric === "voltage" ? numericVal : null;
          const currentAmps = metric === "current" ? numericVal : null;

          if (voltage !== null) state.voltage = voltage;
          if (currentAmps !== null) state.currentAmps = currentAmps;

          const nextSig = `${state.voltage ?? "null"}|${state.currentAmps ?? "null"}`;
          if (state.signature !== nextSig) {
            state.signature = nextSig;
            state.unchangedSince = Date.now();
            state.suspiciousAlerted = false;
          }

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