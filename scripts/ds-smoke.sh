#!/usr/bin/env bash
# Smoke test against the deployed DS Function ($DS_URL): /health lists `subscriptions` (old isolates serve without
# it after a deploy), the docs' text/plain round trip, and the JSON path this project patched
# (patches/@neon__durable-streams@0.0.1.patch): reads stamp each state-protocol item with `headers.offset`.
set -euo pipefail
cd "$(dirname "$0")/.."
# Read just the two vars (`source .env` breaks on the unquoted, `\n`-escaped PEM line).
DS_URL="${DS_URL:-$(sed -n 's/^DS_URL=//p' .env)}"
DURABLE_STREAMS_TOKEN="${DURABLE_STREAMS_TOKEN:-$(sed -n 's/^DURABLE_STREAMS_TOKEN=//p' .env)}"
DS_URL="${DS_URL%/}"
STREAM_URL="$DS_URL/v1/stream/smoke-$(date +%s)"
AUTH="Authorization: Bearer $DURABLE_STREAMS_TOKEN"
fail() { echo "SMOKE FAIL: $*" >&2; exit 1; }
echo "--- health";  health=$(curl -sS --fail-with-body "$DS_URL/health" -H "$AUTH"); echo "$health"
[[ "$health" == *'"subscriptions"'* ]] || fail "/health has no subscriptions feature (stale isolate?)"
echo "--- text: create";  curl -sS --fail-with-body -o /dev/null -w '%{http_code}\n' -X PUT "$STREAM_URL" -H "$AUTH" -H 'Content-Type: text/plain' --data-binary 'hello'
echo "--- text: append";  curl -sS --fail-with-body -o /dev/null -w '%{http_code}\n' -X POST "$STREAM_URL" -H "$AUTH" -H 'Content-Type: text/plain' --data-binary ' world'
echo "--- text: read";    body=$(curl -sS --fail-with-body "$STREAM_URL?offset=-1" -H "$AUTH"); echo "$body"
[ "$body" = "hello world" ] || fail "text read: got '$body', want 'hello world'"
# Two state-protocol items (insert, update) and one plain item: only the first two get headers.offset.
JSON_URL="$STREAM_URL-json"
J='Content-Type: application/json'
echo "--- json: create"; curl -sS --fail-with-body -o /dev/null -w '%{http_code}\n' -X PUT "$JSON_URL" -H "$AUTH" -H "$J"
echo "--- json: append"; curl -sS --fail-with-body -o /dev/null -w '%{http_code}\n' -X POST "$JSON_URL" -H "$AUTH" -H "$J" \
  --data-binary '{"type":"smoke","key":"k","value":{"n":1},"headers":{"operation":"insert"}}'
curl -sS --fail-with-body -o /dev/null -w '%{http_code}\n' -X POST "$JSON_URL" -H "$AUTH" -H "$J" \
  --data-binary '[{"type":"smoke","key":"k","value":{"n":2},"headers":{"operation":"update"}},{"plain":true}]'
echo "--- json: read";   body=$(curl -sS --fail-with-body "$JSON_URL?offset=-1" -H "$AUTH"); echo "$body"
node -e '
  const die = (msg) => { console.error(msg); process.exit(1); };
  const items = JSON.parse(process.argv[1]);
  const state = items.filter((i) => i.headers?.operation);
  if (items.length !== 3 || state.length !== 2) die(`want 3 items (2 state-protocol), got ${items.length}`);
  const bad = state.filter((i) => !/^\d+_/.test(i.headers.offset ?? ""));
  if (bad.length) die(`state-protocol items without headers.offset (patch missing?): ${JSON.stringify(bad)}`);
  if (state[0].headers.offset >= state[1].headers.offset) die("offsets not increasing across appends");
  if (items.find((i) => i.plain).headers) die("plain item got headers");
' "$body" || fail "json read (see above)"
echo "SMOKE OK"
