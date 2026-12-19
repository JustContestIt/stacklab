#!/usr/bin/env bash
# Run from a synced backend environment (uv run --locked bash scripts/demo-reports.sh).
set -euo pipefail
cd "$(dirname "$0")/.."
output="${1:-reports}"
mkdir -p "$output"
port=18086
base="http://127.0.0.1:$port/api"
python -m stacklab --mode demo --port "$port" &
server=$!
trap 'kill "$server" 2>/dev/null || true; wait "$server" || true' EXIT

ready=false
for _ in {1..50}; do
  kill -0 "$server" || exit 2
  if curl -fs "$base/diagnostics" | python -c 'import json,sys; sys.exit(json.load(sys.stdin)["mode"] != "demo")' 2>/dev/null; then
    ready=true
    break
  fi
  sleep 0.2
done
if [[ $ready != true ]]; then
  echo "Demo backend did not become ready" >&2
  exit 2
fi

# Fetch both formats for the same run, even if the scenario failed.
failed=0
for scenario in zaino-zebra-cut zebra-stall zebra-slow-rpc zallet-network-mismatch; do
  echo "Running $scenario"
  json="$output/$scenario.json"
  stacklab run "$scenario" --port "$port" --duration 2 > "$json" || failed=1
  if ! run_id=$(python -c 'import json,sys; print(json.load(sys.stdin)["runId"])' < "$json"); then
    failed=1
    continue
  fi
  [[ $run_id =~ ^run_[a-f0-9]{32}$ ]] || exit 2
  curl -fsS "$base/runs/$run_id/report?format=md" -o "$output/$scenario.md" || failed=1
done
exit "$failed"
