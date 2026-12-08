#!/usr/bin/env bash
# Smoke test: Horton (claude-opus-4-7) + worker (claude-sonnet-4-6) on the `horton` Neon Function.
# Requires the Functions deployed and registered (`pnpm bootstrap`). Asserts, each within SMOKE_TIMEOUT s (120):
#  1. chat: Horton's reply contains "391" (17 * 23).
#  2. delegation (Horton also has bash, so its reply alone proves nothing): a /worker/ child of Horton exists,
#     the worker's own bash tool call returned "hello-from-worker", and Horton's latest reply relays it.
# Pass `--chat-only` to skip step 2.
source "$(dirname "$0")/smoke-env.sh"
ID="/horton/smoke-$(date +%s)"
TIMEOUT="${SMOKE_TIMEOUT:-120}"
WORKER=""

on_fail() {
  $E agents ps --parent "$ID" 2>&1 || true
  stream "$ID" summary 8 || true
  [[ -n "$WORKER" ]] && stream "$WORKER" summary 8 || true
}
reply_has() { stream "$ID" reply | grep -q "$1"; }
worker_spawned() { WORKER=$($E agents ps --parent "$ID" 2>/dev/null | grep -o '/worker/[^ ]*' | head -1); [[ -n "$WORKER" ]]; }
worker_ran_bash() { stream "$WORKER" tool bash | grep -q 'hello-from-worker'; }

$E agents spawn "$ID"
$E agents send "$ID" "Hi Horton! In one short sentence: what is 17 * 23?"
wait_for "$TIMEOUT" "chat: Horton replies 391" reply_has 391

if [[ "${1:-}" != "--chat-only" ]]; then
  $E agents send "$ID" "Please use spawn_worker to dispatch a worker (tools: bash) that runs 'echo hello-from-worker && uname -s' and reports the output. Then tell me exactly what it printed."
  wait_for "$TIMEOUT" "delegation: a /worker/ child of $ID" worker_spawned
  wait_for "$TIMEOUT" "delegation: $WORKER's bash returned hello-from-worker" worker_ran_bash
  wait_for "$TIMEOUT" "delegation: Horton relays hello-from-worker" reply_has hello-from-worker
fi
echo "--- horton reply"
stream "$ID" reply | sed -n 1,8p
echo "SMOKE OK: $ID${WORKER:+ -> $WORKER}"
