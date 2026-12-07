require("dotenv").config();
const express = require("express");
const cors = require("cors");
const unitsRouter = require("./src/routes/units");
const { startMqttIngest } = require("./src/services/mqttIngest");
const telemetryRouter = require("./src/routes/telemetry");

const app = express();
const PORT = process.env.PORT || 4000;

app.use(cors());
app.use(express.json());
app.use("/api/units", unitsRouter);
app.use("/api/telemetry", telemetryRouter);

app.get("/", (req, res) => {
  res.json({ status: "ok", service: "wingzaway-api", endpoints: ["/api/units"] });
});

app.use("/api/units", unitsRouter);

app.use((err, req, res, next) => {
  console.error("API Error:", err);
  res.status(err.status || 500).json({ error: "Internal server error" });
});

app.listen(PORT, () => {
  console.log(`wingzaway-api running on http://localhost:${PORT}`);
  startMqttIngest();
});