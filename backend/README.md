# StackLab backend

Run these commands in `backend/` with Python 3.10+ and [uv](https://docs.astral.sh/uv/).

## Frontend quick start

```sh
uv sync --locked
uv run --locked python -m stacklab
```

The default **demo** mode uses simulated data and no containers. Look for
`demo://` endpoints. The graph follows the README scenario. The demo exposes all four scenarios from the frontend. Cutting the link
leaves Zebra, Zallet and the merchant healthy while Zaino goes down and
the light wallet becomes stale. Stop or expiry
restores the graph.

Use [contract v0.2](../docs/api-contract.md) at `http://127.0.0.1:8080/api`
and `ws://127.0.0.1:8080/ws`. HTTP frontend origins on localhost and 127.0.0.1
are allowed. Load diagnostics on connect and reconnect. WebSocket events are
best effort and slow clients can miss old updates. Each probe cycle ends with a full
`findings.updated` replacement, including an empty array after recovery.
`GET /requests` returns the latest matching calls in chronological order.

```sh
base=http://127.0.0.1:8080/api
curl -sS "$base/diagnostics"
curl -sS -H 'Content-Type: application/json' -d '{"durationSec":10}' "$base/scenarios/zaino-zebra-cut/run"
# Substitute the returned runId below.
curl -sS "$base/runs/RUN_ID"
curl -sS "$base/requests?runId=RUN_ID&componentId=zaino"
curl -sS "$base/runs/RUN_ID/report?format=md"
```

Runs last 1–300 seconds (default 30), plus probe and cleanup time. A second
concurrent run or an unhealthy baseline returns HTTP 409. A pass requires an
observation of the expected root cause during injection and healthy
components after restoration. The report measures detection time from
`fault_injected` to `root_cause_identified`. POST to `/api/runs/RUN_ID/stop`
for an early stop. JSON reports include baseline components, timeline,
findings and up to ten failed samples. Storage is in memory for 50 runs and
1,000 recent requests. Use one backend process per stack.

## Real regtest

Live mode currently exposes only the actual Zaino–Zebra cut.
Use an isolated development host with Docker Compose v2.24.4+, Bash, Git,
curl and OpenSSL. The helper checks out a pinned [Z3 stack](https://github.com/ZcashFoundation/z3/blob/e84ce9fd8e864ff0b2a8a62f6ce14392145db0fb/docs/regtest.md)
in ignored directory `.z3/`. Reserve Compose project `stacklab-regtest` for
this helper. Initialization stops that project, prepares a disposable test
wallet and mines two blocks. Keep the generated wallet files private.
Use only regtest funds. Local services use Z3's development credentials.
If overriding `Z3_REGTEST_RPC_ROUTER_PASSWORD`, export it for both init and the backend.

```sh
./regtest.sh init     # once, use retry-init only after interrupted initialization
./regtest.sh up
./regtest.sh ps
uv run --locked python -m stacklab --mode regtest
# After stopping the backend
./regtest.sh down     # preserve volumes
```

The [overlay](compose.regtest.yaml) binds host ports to loopback and routes
Zaino's Zebra RPC traffic through a dedicated Toxiproxy. Wait for diagnostics
to settle before starting a run. The API and proxy control port are local
development tools without authentication. After a forced process kill, restore
the proxy manually if necessary.

```sh
curl -fsS -H 'Content-Type: application/json' -d '{"enabled":true}' http://127.0.0.1:28474/proxies/stacklab-zebra
```

| Probe | Host port | Data retained |
| --- | --- | --- |
| Zebra getblockchaininfo | 29232 direct, 29233 through Toxiproxy | Network and heights |
| Zaino GetLightdInfo | 28137 | Network, height and numeric release version |
| Zallet getwalletinfo | 50232 | Success or failure only |

The inspector records StackLab's own probe calls. Passive capture of application
traffic is outside this version. Direct probes use `probe->SERVICE` in request
filters. The proxied check uses `zaino->zebra`. The pinned Z3 wallet uses an
embedded indexer configured with Zebra directly. Its link has unknown health
because polling the wallet cannot establish the health of that internal link.

Z3 regtest can identify itself as `test`. The probes check early activation
heights and compare Zaino to Zebra's local tip. This avoids using a wall-clock
height estimate for a manually mined chain.

## Verification

```sh
uv run --locked python -m pytest -q
uv run --locked ruff check .
uv run --locked ruff format --check .
# Node 24+, with the demo API running separately on 8080
node tests/http-client.mjs
# With the dedicated stack up and the backend stopped, cut its link for 3 seconds
STACKLAB_TEST_REGTEST=1 uv run --locked python -m pytest -q
```

After editing the [lightwallet protocol](https://github.com/zcash/lightwallet-protocol/blob/main/walletrpc/service.proto)
projection, regenerate the binding with
`uv run --locked python -m grpc_tools.protoc -I. --python_out=. stacklab/lightd.proto`.
