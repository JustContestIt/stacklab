# StackLab backend

API, probes and test stack for StackLab. Owner: teammate's side.

## Planned scope

- `docker-compose` stack: Zebra (node), Zaino (indexer), Zallet (wallet), regtest/testnet
- toxiproxy between components to inject failures (latency, cut link, timeouts)
- Probe service: health, sync height, latency, version/network compatibility per component
- Capture of JSON-RPC and gRPC calls between components (for the request inspector)
- Scenario engine: run predefined failure scenarios, record a timeline
- Report export (JSON / Markdown), with addresses, keys and txids redacted
- HTTP + WebSocket API as described in `../docs/api-contract.md`
