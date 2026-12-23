#!/usr/bin/env bash
set -euo pipefail

# G1: Run 2 Krikbuzz Live backend instances synced over Redis Pub/Sub!
# Instance 1 (port 4001) runs the live demo ball simulator.
# Instance 2 (port 4002) receives every ball/chat/prediction/summary over Redis Pub/Sub
# and fans it out to clients connected to port 4002.

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR/backend"

echo "Starting Krikbuzz Live instance api-1 on :4001 (simulator ON)..."
PORT=4001 INSTANCE_ID=api-1 SIMULATOR_ENABLED=true npm start &
PID1=$!

sleep 1

echo "Starting Krikbuzz Live instance api-2 on :4002 (simulator OFF, synced via Redis)..."
PORT=4002 INSTANCE_ID=api-2 SIMULATOR_ENABLED=false npm start &
PID2=$!

trap 'echo "Stopping cluster..."; kill $PID1 $PID2 2>/dev/null || true' EXIT INT TERM
wait
