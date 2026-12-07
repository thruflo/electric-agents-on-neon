#!/usr/bin/env bash
# Smoke test from the Neon Durable Streams docs against the deployed DS Function ($DS_URL).
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; source .env; set +a
STREAM_URL="$DS_URL/v1/stream/smoke-$(date +%s)"
AUTH="Authorization: Bearer $DURABLE_STREAMS_TOKEN"
echo "--- health";  curl -sS --fail-with-body "$DS_URL/health" -H "$AUTH"; echo
echo "--- create";  curl -sS --fail-with-body -o /dev/null -w '%{http_code}\n' -X PUT "$STREAM_URL" -H "$AUTH" -H 'Content-Type: text/plain' --data-binary 'hello'
echo "--- append";  curl -sS --fail-with-body -o /dev/null -w '%{http_code}\n' -X POST "$STREAM_URL" -H "$AUTH" -H 'Content-Type: text/plain' --data-binary ' world'
echo "--- read";    body=$(curl -sS --fail-with-body "$STREAM_URL?offset=-1" -H "$AUTH"); echo "$body"
[ "$body" = "hello world" ] && echo "SMOKE OK" || { echo "SMOKE FAIL"; exit 1; }
