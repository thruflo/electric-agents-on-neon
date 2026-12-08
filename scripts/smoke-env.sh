# Shared smoke preamble (sourced by smoke-horton.sh and smoke-walkthrough.sh).
# Points the electric-ax CLI at the agents Function with its bearer, checks the auth gate, and defines
# `wait_for` (poll a condition), `fail` (calls the smoke's `on_fail` diagnostics, if any) and `stream`
# (scripts/smoke-stream.mjs: questions about an entity's stream).
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
E=node_modules/.bin/electric-ax
# Read single vars: `source .env` breaks on the unquoted, `\n`-escaped PEM line.
env_var() { sed -n "s/^$1=//p" .env; }
# The CLI talks to ELECTRIC_AGENTS_URL = AGENTS_URL (the agents Function; `pnpm fn:urls`) and adds
# ELECTRIC_AGENTS_SERVER_HEADERS to every call: the Function's bearer (AGENTS_TOKEN, `pnpm ds:token`).
export ELECTRIC_AGENTS_URL="$(env_var AGENTS_URL)"
[[ -n "$ELECTRIC_AGENTS_URL" ]] || { echo "AGENTS_URL missing in .env (pnpm fn:urls)" >&2; exit 1; }
export AGENTS_TOKEN="${AGENTS_TOKEN:-$(env_var AGENTS_TOKEN)}"
[[ -n "$AGENTS_TOKEN" ]] || { echo "AGENTS_TOKEN missing in .env (pnpm ds:token, then pnpm bootstrap --deploy)" >&2; exit 1; }
export ELECTRIC_AGENTS_SERVER_HEADERS="{\"authorization\":\"Bearer $AGENTS_TOKEN\"}"
T0=$SECONDS

fail() { # <message>
  echo "SMOKE FAILED (t=$((SECONDS - T0))s): $*" >&2
  if declare -F on_fail >/dev/null; then echo "--- diagnostics" >&2; on_fail >&2 || true; fi
  exit 1
}

# wait_for <timeout s> <label> <command...>: re-run the command every 3 s until it succeeds.
wait_for() {
  local timeout=$1 label=$2 start=$SECONDS
  shift 2
  until "$@" >/dev/null 2>&1; do
    (( SECONDS - start < timeout )) || fail "$label: not within ${timeout}s"
    sleep 3
  done
  echo "t=$((SECONDS - T0))s $label: ok"
}

stream() { node scripts/smoke-stream.mjs "$@"; }

# Auth gate: no token, a wrong token and a bare Electric-Principal must all get 401 (list and spawn).
gate() { local code; code=$(curl -s -o /dev/null -w '%{http_code}' "$@"); [[ "$code" == 401 ]] || fail "auth gate: curl $* -> $code, want 401"; }
for auth in "x-no-token: 1" "authorization: Bearer wrong-token" "electric-principal: user:x"; do
  gate -H "$auth" "${ELECTRIC_AGENTS_URL%/}/_electric/entity-types"
  gate -H "$auth" -X PUT "${ELECTRIC_AGENTS_URL%/}/_electric/entities/horton/gate-probe"
done
echo "auth gate ok (no token, wrong token, bare Electric-Principal -> 401)"
