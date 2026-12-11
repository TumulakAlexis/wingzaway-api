require("dotenv").config();
const express = require("express");
const cors = require("cors");
const unitsRouter = require("./src/routes/units");
const telemetryRouter = require("./src/routes/telemetry");
const { startMqttIngest } = require("./src/services/mqttIngest");
const { startCctvMonitor } = require("./src/services/cctvRecorder");
const alertRecipientsRouter = require("./src/routes/alertRecipients");
const alertsRouter = require("./src/routes/alerts");
const cctvRouter = require("./src/routes/cctv");

const app = express();
const PORT = process.env.PORT || 4000;

app.use(cors());
app.use(express.json());

app.get("/", (req, res) => {
  res.json({
    status: "ok",
    service: "wingzaway-api",
    endpoints: ["/api/units", "/api/telemetry/latest", "/api/telemetry/recent"],
  });
});

app.use("/api/units", unitsRouter);
app.use("/api/alerts", alertsRouter);
app.use("/api/telemetry", telemetryRouter);
app.use("/api/cctv", cctvRouter);
app.use("/api/alert-recipients", alertRecipientsRouter);

app.use((err, req, res, next) => {
  console.error("API Error:", err);
  res.status(err.status || 500).json({ error: "Internal server error" });
});

app.listen(PORT, () => {
  console.log(`wingzaway-api running on http://localhost:${PORT}`);
  startMqttIngest();
  startCctvMonitor(2000);
});