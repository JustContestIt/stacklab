#!/usr/bin/env bash
# Keep the wallet, network and volumes separate from any existing Z3 project.
set -euo pipefail
cd "$(dirname "$0")"
revision=e84ce9fd8e864ff0b2a8a62f6ce14392145db0fb
project=stacklab-regtest
case "${1:-}" in
  init)
    if [[ -e .z3 ]]; then
      echo "Checkout already exists. Use up, or retry-init after a failed init." >&2
      exit 1
    fi
    git init -q .z3
    git -C .z3 fetch --depth 1 https://github.com/ZcashFoundation/z3.git "$revision"
    git -C .z3 checkout -q --detach FETCH_HEAD
    ;;
  retry-init|up|down|ps) ;;
  *) echo "Usage: $0 init|retry-init|up|ps|down" >&2; exit 2 ;;
esac
cd .z3
[[ "$(git rev-parse HEAD)" == "$revision" ]] || exit 1
cp ../compose.regtest.yaml .
# regtest-init.sh sources this file and invokes Compose several times itself.
git show HEAD:.env.regtest | sed \
  -e "s/^COMPOSE_PROJECT_NAME=.*/COMPOSE_PROJECT_NAME=$project/" \
  -e '/^COMPOSE_FILE=/s/$/:compose.regtest.yaml/' > .env.regtest
export COMPOSE_PROJECT_NAME="$project"
export COMPOSE_FILE=docker-compose.yml:docker-compose.regtest.yml:compose.regtest.yaml
compose=(docker compose --env-file .env.regtest --profile indexer)
case "$1" in
  init|retry-init) ./scripts/regtest-init.sh ;;
  up)
    # Use a common latency proxy for both clients, and a separate switch on the Zaino path.
    wallet=config/regtest/zallet.toml
    if grep -qx 'validator_address = "zebra:18232"' "$wallet"; then
      sed -i.bak 's/^validator_address = "zebra:18232"$/validator_address = "toxiproxy:18233"/' "$wallet"
    fi
    grep -qx 'validator_address = "toxiproxy:18233"' "$wallet" || {
      echo "Unexpected regtest wallet configuration. Check validator_address." >&2
      exit 1
    }
    "${compose[@]}" up -d zaino zallet
    ;;
  ps|down) "${compose[@]}" "$1" ;;
esac
