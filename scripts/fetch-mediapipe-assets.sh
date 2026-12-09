#!/usr/bin/env bash
set -euo pipefail
mkdir -p web/public/models web/public/mediapipe
curl -fsSL "https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task" \
  -o web/public/models/gesture_recognizer.task
cp -r web/node_modules/@mediapipe/tasks-vision/wasm/* web/public/mediapipe/
echo "MediaPipe gesture assets copied to web/public/."
