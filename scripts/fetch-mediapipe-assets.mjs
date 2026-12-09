#!/usr/bin/env node
/**
 * Cross-platform fetch/setup for self-hosted MediaPipe GestureRecognizer assets.
 * Runs automatically via `predev` and `prebuild` in web/package.json so heavy
 * WASM/model binaries do not need to be tracked in git.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

const WASM_SRC_DIR = path.join(
  REPO_ROOT,
  "web",
  "node_modules",
  "@mediapipe",
  "tasks-vision",
  "wasm"
);
const WASM_DEST_DIR = path.join(REPO_ROOT, "web", "public", "mediapipe");
const WASM_FILES = [
  "vision_wasm_internal.js",
  "vision_wasm_internal.wasm",
  "vision_wasm_module_internal.js",
  "vision_wasm_module_internal.wasm",
];

const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task";
const MODEL_DEST_DIR = path.join(REPO_ROOT, "web", "public", "models");
const MODEL_DEST_FILE = path.join(MODEL_DEST_DIR, "gesture_recognizer.task");

const MAX_RETRIES = 3;

function fileReady(filePath) {
  try {
    return fs.statSync(filePath).size > 0;
  } catch {
    return false;
  }
}

function copyWasmAssets() {
  fs.mkdirSync(WASM_DEST_DIR, { recursive: true });
  const allPresent = WASM_FILES.every((name) => fileReady(path.join(WASM_DEST_DIR, name)));
  if (allPresent) {
    console.log("[mediapipe] WASM assets already present in web/public/mediapipe/.");
    return;
  }
  if (!fs.existsSync(WASM_SRC_DIR)) {
    throw new Error(
      `Missing ${WASM_SRC_DIR}. Run 'npm install' (or 'npm ci') inside web/ first.`
    );
  }
  let copied = 0;
  for (const name of WASM_FILES) {
    const src = path.join(WASM_SRC_DIR, name);
    const dst = path.join(WASM_DEST_DIR, name);
    if (fileReady(dst)) continue;
    if (!fileReady(src)) {
      throw new Error(`Expected MediaPipe file not found in node_modules: ${src}`);
    }
    fs.copyFileSync(src, dst);
    copied += 1;
  }
  console.log(`[mediapipe] Copied ${copied} WASM/JS asset(s) to web/public/mediapipe/.`);
}

async function downloadGestureModel() {
  fs.mkdirSync(MODEL_DEST_DIR, { recursive: true });
  if (fileReady(MODEL_DEST_FILE)) {
    console.log("[mediapipe] gesture_recognizer.task already present in web/public/models/.");
    return;
  }

  let lastErr = null;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt += 1) {
    const tmpPath = `${MODEL_DEST_FILE}.tmp`;
    try {
      console.log(
        `[mediapipe] Downloading gesture_recognizer.task (attempt ${attempt}/${MAX_RETRIES})...`
      );
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 30_000);
      const res = await fetch(MODEL_URL, { signal: controller.signal });
      clearTimeout(timeout);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText} from ${MODEL_URL}`);
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength < 100_000) {
        throw new Error(`Downloaded model looks unexpectedly small (${buf.byteLength} bytes).`);
      }
      fs.writeFileSync(tmpPath, buf);
      fs.renameSync(tmpPath, MODEL_DEST_FILE);
      console.log(
        `[mediapipe] Saved gesture_recognizer.task (${buf.byteLength} bytes) to web/public/models/.`
      );
      return;
    } catch (err) {
      lastErr = err;
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // ignore cleanup error
      }
      if (attempt < MAX_RETRIES) {
        const waitMs = attempt * 1500;
        await new Promise((r) => setTimeout(r, waitMs));
      }
    }
  }

  throw new Error(
    `Failed to download MediaPipe gesture_recognizer.task after ${MAX_RETRIES} attempts from ${MODEL_URL}: ${
      lastErr instanceof Error ? lastErr.message : String(lastErr)
    }`
  );
}

async function main() {
  copyWasmAssets();
  await downloadGestureModel();
}

main().catch((err) => {
  console.error(`[mediapipe] ERROR: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
