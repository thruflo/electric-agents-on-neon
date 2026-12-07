#!/usr/bin/env bash
# Step 2 smoke test: electric-ax CLI spawn + send to an `echo` entity backed by the trivial local handler.
# Requires `pnpm dev` running (agents-server on :4437 + tunnel). Starts/stops the handler itself.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p logs
E=node_modules/.bin/electric-ax
ID="/echo/smoke-$(date +%s)"

node scripts/trivial-handler.mjs > logs/handler.log 2>&1 &
HANDLER=$!
trap 'kill $HANDLER 2>/dev/null || true' EXIT
for _ in $(seq 1 30); do grep -q 'registered types' logs/handler.log && break; sleep 0.5; done

$E agents spawn "$ID"
$E agents send "$ID" "hello neon"
for _ in $(seq 1 30); do
  if $E agents view "$ID" 2>/dev/null | grep -q 'echo: hello neon'; then
    $E agents view "$ID"
    echo "SMOKE OK: $ID replied"
    exit 0
  fi
  sleep 1
done
echo "SMOKE FAILED: no reply from $ID (see logs/handler.log, logs/dev.log)" >&2
exit 1
