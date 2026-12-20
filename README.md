# StackLab

**A visual integration testing and debugging workspace for Zcash developer stacks (Zebra, Zaino, Zallet).**

Built for [buildz.cash](https://buildz.cash/), track **Developer tools & infrastructure**.

![StackLab on a live Zebra + Zaino + Zallet regtest stack, pointing at the cut Zaino → Zebra link as the root cause](docs/img/root-cause.png)

*Above: a real Zcash regtest stack in Docker. Toxiproxy cut the Zaino → Zebra RPC path; StackLab marks the link as the root cause within about a second, lists Zaino's failing gRPC probe as a symptom and shows the failing calls.*

**Try it in the browser, nothing to install:** https://claude.ai/artifact/B4GD8WH1P5hFZzdR9tFeoN (press **▶ Run demo**).

---

## Judge it in 60 seconds

1. Open the hosted demo above, or run `cd frontend && npm ci && npm run dev` and open http://localhost:5173.
2. Everything is green: five components, live sync height and latency, RPC and gRPC calls streaming into the inspector.
3. Press **▶ Run demo** ("Zaino loses link to Zebra").
4. In about one second the Zaino → Zebra link turns red and **Diagnosis** says **Root cause: Zaino ↔ Zebra link down**. Zaino and the light wallet are listed as symptoms; the Zallet branch stays green.
5. Tick **Errors only** in the inspector and click a failed `getblockchaininfo` to see the request and the `ECONNREFUSED` error.
6. After 15 s the fault is removed, the stack recovers and the run is marked **PASSED**. Click **View report** for the redacted Markdown or JSON report.

The same flow runs against a **real Zebra + Zaino + Zallet regtest stack** in Docker: see [Running the project](#5-running-the-project), option C.

---

## 1. Team

| Name | Role |
|---|---|
| Nikita ([@JustContestIt](https://github.com/JustContestIt)) | Frontend, product, demo, documentation |
| _teammate_ | Backend, probes, regtest stack, CLI and CI |

We built StackLab with AI coding agents (Claude Code on the frontend, Codex on the backend), coordinating through an API contract and a decisions log ([`docs/DECISIONS.md`](docs/DECISIONS.md)).

## 2. Project description

**Problem.** A Zcash app depends on a chain of services: Zebra (full node), Zaino (indexer and lightwalletd-compatible gRPC server), Zallet (wallet), and the app or SDK on top. Each can look healthy on its own while the integration is broken: an indexer that silently stopped following the node, a wallet configured for the wrong network, an RPC path that is slow only through one client. Today you find this by reading four sets of logs.

**Users.** Developers building wallets, payment backends and services on the Zebra / Zaino / Zallet stack, and the people who run that stack in CI.

**How it works.**

| Feature | What it does |
|---|---|
| **Infrastructure graph** | Zebra, Zaino, Zallet and apps with the JSON-RPC and gRPC links between them, coloured by health. |
| **Live diagnostics** | Probes each service and each link every second: reachability, sync height vs tip, latency, network. |
| **Root-cause analysis** | Walks the dependency graph. An unhealthy item whose own dependencies are healthy is the root cause; the rest are symptoms. A network/config mismatch blames the client; slowness on every link into a service blames the service. |
| **Scenario testing** | Injects a fault (Toxiproxy cut or latency, stalled tip, wrong network), checks that the expected root cause is found, removes the fault and checks recovery. Each scenario passes or fails like a test. |
| **Request inspector** | Every RPC and gRPC call with method, status, latency, request and response. |
| **Diagnostic reports** | Markdown and JSON with environment, timeline, time to detect, findings and failing samples. Addresses, viewing keys and txids are redacted. |
| **CLI and CI** | `stacklab run <scenario>` prints the report and exits 0/1; a GitHub Actions workflow runs every scenario on each push and keeps the reports. |

```
┌──────────────────────────┐   REST + WebSocket   ┌──────────────────────────────┐
│ frontend/ React + Flow   │ ◄──────────────────► │ backend/ Python aiohttp+gRPC │
│ graph · diagnosis ·      │  docs/api-contract   │ probes · scenarios · reports │
│ inspector · reports      │                      │ CLI: stacklab run            │
└──────────────────────────┘                      └──────────────┬───────────────┘
                                                                 │ JSON-RPC / gRPC
                                   ┌─────────┐   ┌───────────────┴──┐   ┌─────────┐
                                   │  Zebra  │◄──┤ Toxiproxy faults ├──►│  Zaino  │
                                   │  node   │   └──────────────────┘   │  Zallet │
                                   └─────────┘                          └─────────┘
                                      Z3 regtest stack in Docker Compose
```

| Simulated app-level failure (browser demo) | Report |
|---|---|
| ![Zallet configured for testnet on a regtest stack](docs/img/config-mismatch.png) | ![Redacted diagnostic report](docs/img/report.png) |

## 3. Zcash integration

- **Runs the real Zcash stack.** Live mode drives the Zcash Foundation's [Z3](https://github.com/ZcashFoundation/z3) regtest stack (Zebra 6.2.3, Zaino 0.6.0, Zallet 0.1.0-beta.1) pinned to a fixed revision, with Toxiproxy on the Zaino → Zebra and Zallet → Zebra JSON-RPC paths.
- **Speaks the Zcash protocols.** Zebra and Zallet are probed over JSON-RPC (`getblockchaininfo`, `getwalletinfo`). Zaino is probed over the lightwalletd gRPC `CompactTxStreamer` service (`GetLightdInfo`), using a projection of the official [lightwallet-protocol](https://github.com/zcash/lightwallet-protocol).
- **Zcash-specific checks.** Zaino's height against Zebra's tip, network identity and early activation heights (catches a wallet or indexer pointed at the wrong network), RPC latency per client path, and a controlled tip stall on a disposable regtest chain.
- **What stays private.** StackLab only reads health data: network, heights, versions, success or failure. It never reads seeds or spending keys and never sends funds. Reports redact unified, Sapling and transparent addresses, viewing keys and txids, so they can be attached to public issues and CI logs. The API and the regtest ports bind to `127.0.0.1` only, so only the developer's machine can reach them. Only regtest funds exist in the stack.

## 4. Installation

| For | Needs |
|---|---|
| Frontend (enough for the demo) | Node.js 20+ and npm |
| Backend demo API, CLI, tests | Python 3.10+ and [uv](https://docs.astral.sh/uv/) |
| Live regtest stack | Docker with Compose v2.24.4+, Bash, Git, curl, OpenSSL, about 6 GB of disk |

The repository uses Git's SHA-256 object format, so clone it with Git 2.29 or newer.

```bash
git clone https://github.com/JustContestIt/stacklab.git
cd stacklab
(cd frontend && npm ci)
(cd backend && uv sync --locked)
```

## 5. Running the project

No secrets or configuration files are needed for any mode.

**A. Browser only (simulated five-node stack, four scenarios).**

```bash
cd frontend && npm run dev                                   # http://localhost:5173, badge SIMULATED STACK
```

**B. Backend demo API (simulated data through the real API).**

```bash
cd backend && uv run --locked python -m stacklab             # API on http://127.0.0.1:8080
# open http://localhost:5173/?api=http://127.0.0.1:8080/api     badge BACKEND · DEMO DATA
```

**C. Live Zcash regtest stack.**

```bash
cd backend
./regtest.sh init      # once: fetches the pinned Z3 stack, creates a disposable regtest wallet, mines 2 blocks
./regtest.sh up        # Zebra + Zaino + Zallet + Toxiproxy
uv run --locked python -m stacklab --mode regtest --allow-regtest-mining
# open http://localhost:5173/?api=http://127.0.0.1:8080/api     badge LIVE REGTEST
./regtest.sh down      # when finished
```

Live mode offers `zaino-zebra-cut`, `zebra-slow-rpc` and, with `--allow-regtest-mining`, `zebra-stall`. It uses Z3's local development credentials. More detail, including recovery if the backend is killed mid-fault: [`backend/README.md`](backend/README.md).

**D. CLI, for reproducing a run or gating CI.**

```bash
cd backend
uv run --locked stacklab run zaino-zebra-cut --duration 5 > report.json    # exit 0 passed, 1 failed, 2 error
uv run --locked stacklab run zebra-slow-rpc --format md > report.md
```

## 6. Testing

| Check | Command | Expected result |
|---|---|---|
| Backend unit and API tests | `cd backend && uv run --locked python -m pytest -q` | all pass; live regtest tests are skipped unless enabled |
| Four scenarios end to end, no Docker | `cd backend && uv run --locked bash scripts/demo-reports.sh` | four `Running …` lines, exit 0, JSON and MD reports in `backend/reports/` |
| Frontend types and build | `cd frontend && npm run build` | `✓ built` |
| Live faults on the regtest stack | stack up, backend stopped: `STACKLAB_TEST_REGTEST=1 uv run --locked python -m pytest -q` | cut and latency tests pass |
| CI | GitHub → Actions → **StackLab demo reports** | green, with artifact `stacklab-demo-reports` |

Manual check: follow [Judge it in 60 seconds](#judge-it-in-60-seconds). Every scenario should end **PASSED** with this root cause:

| Scenario | Fault | Expected root cause | Modes |
|---|---|---|---|
| Zaino loses link to Zebra | Toxiproxy disables Zaino → Zebra | Zaino ↔ Zebra link | all |
| Zebra RPC latency spike | ~2.3 s on Zebra's RPC | Zebra (all clients slow) | all |
| Zebra stops syncing | tip stops advancing | Zebra | all (live: with mining allowed) |
| Zallet configured for the wrong network | Zallet set to testnet on regtest | Zallet configuration | simulated |

On our run against the live stack all three live scenarios passed, with time to detect of about 1.0 s (cut, stall) and 3.3 s (latency, which needs a slow sample to complete).

## 7. Project limitations

- **Wallet network mismatch** is simulated only; live regtest covers the cut, latency and stall scenarios.
- **Stall on live regtest** pauses local block production on a disposable chain; it cannot observe a real peer sync failure on an isolated chain.
- **Request inspector in live mode** shows StackLab's own probe calls, not passive capture of arbitrary wallet or app traffic.
- **Light wallet and merchant backend** nodes exist only in the simulated modes; the live graph has Zebra, Zaino and Zallet.
- **Root-cause analysis** is rule-based over the dependency graph and covers the failure classes above; it is not a general anomaly detector.
- **Regtest only.** Testnet and mainnet stacks are not supported yet.
- The API and the Toxiproxy control port have no authentication and are meant for local development hosts only.
- **Hosts without IPv6 or without outbound DNS:** Zebra may fail to bind `[::]` or wait for seed peers. The compose overlay forces an IPv4 listener; on a host without DNS, add `initial_testnet_peers = []` to `.z3/config/regtest/zebra.toml`.

## Repository layout

```
frontend/              React + TypeScript + Vite UI and the in-browser simulated stack
backend/               Python API, probes, scenarios, CLI, regtest helper, tests
docs/api-contract.md   REST + WebSocket contract (v0.3)
docs/DECISIONS.md      decisions log
docs/img/              screenshots
.github/workflows/     CI: runs all scenarios and uploads reports
```
