const express = require("express");
const router = express.Router();

const FUNNEL_ORIGIN = (process.env.CCTV_FUNNEL_URL || "").replace(/\/+$/, "");

const CAMERA_SOURCES = {
  "CAM-01": "vigi_cam1",
};

function resolveSource(camId) {
  return CAMERA_SOURCES[String(camId || "").toUpperCase()] || null;
}

// GET /api/cctv/:camId/snapshot
router.get("/:camId/snapshot", async (req, res, next) => {
  try {
    if (!FUNNEL_ORIGIN) {
      return res.status(503).json({ error: "CCTV_FUNNEL_URL is not configured" });
    }
    const src = resolveSource(req.params.camId);
    if (!src) {
      return res.status(404).json({ error: "Camera not found" });
    }

    const upstream = await fetch(
      `${FUNNEL_ORIGIN}/api/frame.jpeg?src=${encodeURIComponent(src)}`
    );
    if (!upstream.ok) {
      return res.status(502).json({ error: "Camera snapshot unreachable" });
    }

    const buf = Buffer.from(await upstream.arrayBuffer());
    res.setHeader(
      "Content-Type",
      upstream.headers.get("content-type") || "image/jpeg"
    );
    res.setHeader("Cache-Control", "no-store");
    res.send(buf);
  } catch (err) {
    next(err);
  }
});

// GET /api/cctv/:camId/stream.mp4
router.get("/:camId/stream.mp4", async (req, res, next) => {
  try {
    if (!FUNNEL_ORIGIN) {
      return res.status(503).json({ error: "CCTV_FUNNEL_URL is not configured" });
    }
    const src = resolveSource(req.params.camId);
    if (!src) {
      return res.status(404).json({ error: "Camera not found" });
    }

    const upstream = await fetch(
      `${FUNNEL_ORIGIN}/api/stream.mp4?src=${encodeURIComponent(src)}`
    );
    if (!upstream.ok || !upstream.body) {
      return res.status(502).json({ error: "Camera stream unreachable" });
    }

    res.setHeader(
      "Content-Type",
      upstream.headers.get("content-type") || "video/mp4"
    );
    res.setHeader("Cache-Control", "no-store");

    const reader = upstream.body.getReader();
    req.on("close", () => {
      reader.cancel().catch(() => {});
    });

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(Buffer.from(value));
    }
    res.end();
  } catch (err) {
    next(err);
  }
});

module.exports = router;