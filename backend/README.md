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
`fault_injected` to `root_cause_identified`. Starting a run returns before
the first diagnostic sample. Expect that sample after one second plus probe
latency (after half a second for one-second runs). Watch `findings.updated`
for detection. Stopping before the first sample leaves detection time unset. POST to `/api/runs/RUN_ID/stop`
for an early stop. JSON reports include baseline components, timeline,
findings and up to ten failed samples. Storage is in memory for 50 runs and
1,000 recent requests. Use one backend process per stack.

## Reproduce a run or collect a CI report

Keep the API running. In a second shell in `backend/`, run the scenario
against the same mode as the original report.

```sh
uv run --locked stacklab run zaino-zebra-cut --duration 5 > report.json
uv run --locked stacklab run zebra-slow-rpc --duration 10 --format md > report.md
```

To use the literal `stacklab run` command shown in exported reports, activate
the environment with `source .venv/bin/activate`. Use `--port` if the API is
on another local port. The runner prints the report to stdout. It exits
with 0 for passed, 1 for a failed or stopped run and 2 for usage or API
errors. A keyboard interrupt requests an early stop once the runner has
received its run ID.

## Real regtest

Live mode supports `zaino-zebra-cut` and `zebra-slow-rpc`. To also expose
`zebra-stall`, start the backend with `--mode regtest --allow-regtest-mining`.
On this disposable chain, each stall experiment generates one block at the
start and another on recovery, including an early stop. It checks for a
stationary tip between the two advances while RPC remains available. Use a
single miner. This models a pause in local block production. It cannot detect
a real peer sync failure on an idle isolated chain. The wallet network
mismatch remains a demo-only scenario.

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
both Zebra RPC paths through a shared latency proxy. Zaino has a second
proxy for its independent cut. When upgrading from the single-proxy setup,
run `./regtest.sh down` then `./regtest.sh up`. The helper updates the
generated regtest wallet validator address and keeps the original as a .bak file. Wait for diagnostics
to settle before starting a run. The API and proxy control port are local
development tools without authentication. After a forced process kill, restore
the proxy manually if necessary.

```sh
curl -fsS -H 'Content-Type: application/json' -d '{"enabled":true}' http://127.0.0.1:28474/proxies/stacklab-zebra
# For an interrupted latency test (404 means it is already absent)
curl -sS -X DELETE http://127.0.0.1:28474/proxies/stacklab-rpc/toxics/stacklab-latency
```

| Probe | Host port | Data retained |
| --- | --- | --- |
| Zebra getblockchaininfo | 29232 direct, 29233 via Zaino path, 29234 via Zallet path | Network and heights |
| Zaino GetLightdInfo | 28137 | Network, height and numeric release version |
| Zallet getwalletinfo | 50232 | Success or failure only |

The inspector records StackLab's own probe calls. Passive capture of application
traffic is outside this version. Direct probes use `probe->SERVICE` in request
filters. The two proxied checks use `zaino->zebra` and `zallet->zebra`. Latencies
are measured by the probes over these paths. They do not measure wallet
processing time.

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
# With the dedicated stack up and the backend stopped, test cuts and latency
STACKLAB_TEST_REGTEST=1 uv run --locked python -m pytest -q
# Optional, advances the disposable chain by two blocks
STACKLAB_TEST_MINING=1 uv run --locked python -m pytest -q -k controlled_regtest_stall
# Against a running regtest backend, exercise both faults with the frontend client
node tests/http-client.mjs http://127.0.0.1:8080/api --regtest
```

After editing the [lightwallet protocol](https://github.com/zcash/lightwallet-protocol/blob/main/walletrpc/service.proto)
projection, regenerate the binding with
`uv run --locked python -m grpc_tools.protoc -I. --python_out=. stacklab/lightd.proto`.

## Automation

`GET /api/diagnostics` includes `mode` as `demo` or `live-regtest`. Inspect it
before reporting a result from the HTTP API as a real regtest run.

To exercise every demo scenario from CI or a local shell, run
`uv run --locked bash scripts/demo-reports.sh`. This starts a temporary
demo backend on loopback port 18086, executes all four runs and saves JSON
and Markdown for the same run IDs in `reports/`. Any failed scenario makes
the script exit with a nonzero status. No Docker stack is required.

On GitHub, open **Actions → StackLab demo reports** and select the run for
your commit. Download **stacklab-demo-reports** from Artifacts. Each pair
of files should have the same run ID. A failed scenario fails the job,
and the upload step still attempts to preserve available reports for seven
days. The workflow also runs the Python suite with live regtest tests skipped.
