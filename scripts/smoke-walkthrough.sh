#!/usr/bin/env bash
# Step 3a smoke test: the agents-walkthrough debate, end to end on the `walkthrough` Neon Function.
# Requires `pnpm dev` running and `pnpm register` done for the current tunnel.
# spawn /manager/<id> -> send "debate" -> manager spawns judge -> judge spawns 2 assistants -> arguments,
# rebuttals (child wakes) -> judge verdict -> manager relays it. Passes when the manager replies after
# the judge's final completion and the judge saw 4 child wakes.
set -euo pipefail
cd "$(dirname "$0")/.."
E=node_modules/.bin/electric-ax
ID="/manager/smoke-$(date +%s)"
TOPIC="${1:-tabs vs spaces}"
TIMEOUT="${SMOKE_TIMEOUT:-420}"

$E agents spawn "$ID"
$E agents send "$ID" "Please run a debate on: $TOPIC"
START=$(date +%s)
while (( $(date +%s) - START < TIMEOUT )); do
  sleep 5
  JUDGE=$($E agents ps --parent "$ID" 2>/dev/null | grep -o '/judge/[^ ]*' | head -1 || true)
  [[ -z "$JUDGE" ]] && continue
  ASSISTANTS=$($E agents ps --parent "$JUDGE" 2>/dev/null | grep -c '/assistant/' || true)
  JUDGE_WAKES=$($E agents view "$JUDGE" 2>/dev/null | grep -c '^wake:' || true)
  # Manager output after its last wake (= the relayed verdict, once the judge is done).
  VIEW=$($E agents view "$ID" 2>/dev/null)
  LAST_WAKE=$(echo "$VIEW" | grep -n '^wake:' | tail -1 | cut -d: -f1 || true)
  REPLY=""
  [[ -n "$LAST_WAKE" ]] && REPLY=$(echo "$VIEW" | tail -n +"$LAST_WAKE" | sed -n '/^\/manager\//,$p' | grep -v '^\s*$' | grep -v '(no output)' | tail -n +2 || true)
  echo "t=$(( $(date +%s) - START ))s judge=$JUDGE assistants=$ASSISTANTS judge_wakes=$JUDGE_WAKES"
  if (( JUDGE_WAKES >= 4 )) && [[ -n "$REPLY" ]]; then
    $E agents ps --parent "$ID"
    $E agents ps --parent "$JUDGE"
    echo "--- manager reply (head) ---"
    echo "$REPLY" | head -15
    echo "SMOKE OK: $ID -> $JUDGE ($ASSISTANTS assistants, $JUDGE_WAKES child wakes) -> verdict relayed"
    exit 0
  fi
done
echo "SMOKE FAILED: no relayed verdict from $ID within ${TIMEOUT}s" >&2
exit 1
