#!/usr/bin/env bash
# Step 3b smoke test: Horton (claude-opus-4-7) + worker (claude-sonnet-4-6) on the `horton` Neon Function.
# Requires `pnpm dev` running and `pnpm register` done for the current tunnel.
#  1. spawn /horton/<id>, send a chat message, wait for Horton's reply (expects "391").
#  2. ask Horton to delegate to a worker (spawn_worker, bash tool), wait for the relayed worker output.
# Pass `--chat-only` to skip step 2.
set -euo pipefail
cd "$(dirname "$0")/.."
E=node_modules/.bin/electric-ax
ID="/horton/smoke-$(date +%s)"
TIMEOUT="${SMOKE_TIMEOUT:-240}"

wait_for() { # <grep pattern> <label>
  local start=$(date +%s)
  while (( $(date +%s) - start < TIMEOUT )); do
    sleep 5
    if $E agents view "$ID" 2>/dev/null | sed -n '/^\/horton\//,$p' | grep -q "$1"; then
      echo "t=$(( $(date +%s) - start ))s $2 ok"
      return 0
    fi
  done
  echo "SMOKE FAILED: no $2 from $ID within ${TIMEOUT}s" >&2
  exit 1
}

$E agents spawn "$ID"
$E agents send "$ID" "Hi Horton! In one short sentence: what is 17 * 23?"
wait_for '391' 'chat reply'

if [[ "${1:-}" != "--chat-only" ]]; then
  $E agents send "$ID" "Please use spawn_worker to dispatch a worker (tools: bash) that runs 'echo hello-from-worker && uname -s' and reports the output. Then tell me exactly what it printed."
  wait_for 'Linux' 'worker result relayed'
  $E agents ps --parent "$ID"
fi
echo "--- horton (tail) ---"
$E agents view "$ID" 2>/dev/null | tail -8
echo "SMOKE OK: $ID"
