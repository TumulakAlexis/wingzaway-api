const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const sharp = require("sharp");

const gatewayUrl = process.env.EDGE_GATEWAY_URL || "http://localhost:1984";
const cameraName = process.env.EDGE_CAMERA_NAME || "vigi_cam1";
const clipsDir = path.resolve(process.env.LOCAL_CLIPS_DIR || "./recordings");

let prevFrame = null;
let isRecording = false;
let lastTriggerAt = 0;

async function fetchSnapshotBuffer() {
  const url = `${gatewayUrl}/api/frame.jpeg?src=${encodeURIComponent(cameraName)}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Snapshot fetch failed with status ${res.status}`);
  }
  const arrayBuffer = await res.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

async function hasMotion(jpegBuffer) {
  const { data } = await sharp(jpegBuffer)
    .resize(160, 90, { fit: "fill" })
    .grayscale()
    .raw()
    .toBuffer({ resolveWithObject: true });

  if (!prevFrame || prevFrame.length !== data.length) {
    prevFrame = data;
    return false;
  }

  let changedPixels = 0;
  const pixelThreshold = 25;
  for (let i = 0; i < data.length; i++) {
    if (Math.abs(data[i] - prevFrame[i]) > pixelThreshold) {
      changedPixels++;
    }
  }

  prevFrame = data;
  return changedPixels / data.length > 0.04;
}

function recordClipLocally(durationSec = 15) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(clipsDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const outputFile = path.join(clipsDir, `${cameraName}_${stamp}.mp4`);
    const sourceUrl = `${gatewayUrl}/api/stream.mp4?src=${encodeURIComponent(cameraName)}`;

    const args = [
      "-y",
      "-i",
      sourceUrl,
      "-t",
      String(durationSec),
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "28",
      "-an",
      outputFile,
    ];

    const ff = spawn("ffmpeg", args, { stdio: "ignore" });
    ff.on("error", reject);
    ff.on("close", (code) => {
      if (code === 0) resolve(outputFile);
      else reject(new Error(`ffmpeg exited with code ${code}`));
    });
  });
}

async function checkAndRecordEvent() {
  const now = Date.now();
  const cooldownMs = 20000;

  if (isRecording || now - lastTriggerAt < cooldownMs) return;

  try {
    const snap = await fetchSnapshotBuffer();
    const motionDetected = await hasMotion(snap);

    if (!motionDetected) return;

    isRecording = true;
    lastTriggerAt = now;
    console.log(`[CCTV] Motion detected on ${cameraName} — recording clip...`);

    const savedPath = await recordClipLocally(15);
    console.log(`[CCTV] Saved local clip (Azure Blob upload pending credentials): ${savedPath}`);

    // Future hook once Azure Blob Storage credentials are ready:
    // await uploadClipToAzureBlob(savedPath);
  } catch (err) {
    console.error("[CCTV] Monitor error:", err.message);
  } finally {
    isRecording = false;
  }
}

function startCctvMonitor(intervalMs = 2000) {
  console.log(`[CCTV] Starting monitor for ${cameraName} via ${gatewayUrl}`);
  return setInterval(checkAndRecordEvent, intervalMs);
}

module.exports = {
  startCctvMonitor,
  fetchSnapshotBuffer,
  recordClipLocally,
};