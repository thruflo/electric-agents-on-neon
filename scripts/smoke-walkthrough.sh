#!/usr/bin/env bash
# Smoke test: the agents-walkthrough debate, end to end on the `walkthrough` Neon Function.
# Requires the Functions deployed and registered (`pnpm bootstrap`). spawn /manager/<id> -> send "debate" ->
# manager spawns a judge -> judge spawns 2 assistants -> arguments, rebuttals (child wakes) -> judge verdict ->
# manager relays it. Waits for each stage in turn (all within SMOKE_TIMEOUT s, default 360), then asserts exactly
# 2 assistants under the judge, 2 completed runs each for judge and manager (no premature or failed run), and a
# verdict-shaped relay. On failure it prints every entity's runs, wakes, state and last events.
source "$(dirname "$0")/smoke-env.sh"
ID="/manager/smoke-$(date +%s)"
TOPIC="${1:-tabs vs spaces}"
DEADLINE=$((SECONDS + ${SMOKE_TIMEOUT:-360}))
JUDGE=""
ASSISTANTS=""

on_fail() {
  $E agents ps --parent "$ID" 2>&1 || true
  [[ -n "$JUDGE" ]] && { $E agents ps --parent "$JUDGE" 2>&1 || true; }
  for url in "$ID" $JUDGE $ASSISTANTS; do stream "$url" summary 6 || true; done
}
left() { echo $((DEADLINE - SECONDS)); }
judge_spawned() { JUDGE=$($E agents ps --parent "$ID" 2>/dev/null | grep -o '/judge/[^ ]*' | head -1); [[ -n "$JUDGE" ]]; }
assistants() { $E agents ps --parent "$JUDGE" 2>/dev/null | grep -o '/assistant/[^ ]*' || true; }
two_assistants() { ASSISTANTS=$(assistants); (( $(echo "$ASSISTANTS" | grep -c /assistant/) >= 2 )); }
judge_phase() { stream "$JUDGE" state state:debate current | grep -qE "\"phase\":\"($1)\""; }
judge_verdict() { stream "$JUDGE" reply --after-wake; }
manager_relay() { stream "$ID" reply --after-wake | grep -qiE 'verdict|win'; }
runs_settled() { local r; r=$(stream "$1" runs) && [[ "$r" != *=started* ]]; }

$E agents spawn "$ID"
$E agents send "$ID" "Please run a debate on: $TOPIC"
wait_for "$(left)" "manager spawned a judge" judge_spawned
wait_for "$(left)" "$JUDGE spawned 2 assistants" two_assistants
wait_for "$(left)" "judge has both arguments (phase critiquing)" judge_phase 'critiquing|done'
wait_for "$(left)" "judge has both rebuttals (phase done)" judge_phase done
wait_for "$(left)" "judge wrote its verdict (completed reply after the last child wake)" judge_verdict
wait_for "$(left)" "manager relayed a verdict (reply after the judge's wake mentions verdict/win)" manager_relay
wait_for "$(left)" "manager's relay run finished" runs_settled "$ID"

ASSISTANTS=$(assistants)
n=$(echo "$ASSISTANTS" | grep -c /assistant/ || true)
(( n == 2 )) || fail "judge has $n assistants, want exactly 2"
[[ "$(stream "$JUDGE" runs)" == "run-0=completed run-1=completed" ]] || fail "judge runs: $(stream "$JUDGE" runs), want 2 completed (start, verdict)"
[[ "$(stream "$ID" runs)" == "run-0=completed run-1=completed" ]] || fail "manager runs: $(stream "$ID" runs), want 2 completed (request, relay)"
[[ "$(stream "$ID" last-wake)" == "$JUDGE completed" ]] || fail "manager's last wake: $(stream "$ID" last-wake), want $JUDGE completed"
echo "--- manager relay (head)"
stream "$ID" reply | grep -v '^\s*$' | sed -n 1,12p || true
echo "SMOKE OK: $ID -> $JUDGE -> $(echo $ASSISTANTS) -> verdict relayed"
