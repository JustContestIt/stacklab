# StackLab

**A visual integration testing and debugging workspace for Zcash developers.**

Built for [buildz.cash](https://buildz.cash/) — track: *Developer tools & infrastructure*.

Zcash applications rely on multiple interconnected components: nodes, indexers, wallets and SDKs. Even when each component works on its own, integration failures are hard to spot and hard to reproduce. StackLab gives developers one interactive place to see their stack, run integration tests, simulate failures and find the root cause.

## Core functionality

| Feature | What it does |
|---|---|
| **Infrastructure graph** | Visualize connections between Zebra, Zaino, Zallet and applications. |
| **Live diagnostics** | Monitor availability, sync progress, latency and network compatibility. |
| **Scenario testing** | Reproduce network outages, sync issues and configuration mismatches. |
| **Request inspector** | Inspect RPC and gRPC requests and responses. |
| **Diagnostic reports** | Export reproducible, privacy-aware test results for debugging and CI/CD. |

## Architecture

```
┌──────────────────────────┐   REST + WebSocket   ┌───────────────────────────────┐
│ frontend/ (React)        │ ◄──────────────────► │ backend/ (API + probes)       │
│ graph · diagnostics ·    │                      │ probes · scenarios · capture  │
│ inspector · reports      │                      │ report export                 │
└──────────────────────────┘                      └──────────────┬────────────────┘
                                                                 │ docker compose
                                         ┌───────────┬───────────┼───────────┐
                                         │  Zebra    │  Zaino    │  Zallet   │
                                         │ (node)    │ (indexer) │ (wallet)  │
                                         └───────────┴───────────┴───────────┘
                                          failures injected via toxiproxy
```

The contract between the two halves lives in [`docs/api-contract.md`](docs/api-contract.md). The frontend can develop against mocks of that contract before the backend is ready.

## Team split

| Area | Owner | Scope |
|---|---|---|
| `frontend/` | Nikita's side | React + React Flow: infra graph, diagnostics panel, request inspector, scenario runner, report download |
| `backend/` | Teammate's side | docker-compose stack (Zebra / Zaino / Zallet), probe service, failure scenarios (toxiproxy), RPC/gRPC capture, report export, API |
| `docs/api-contract.md` | Both | Change by PR, agreed by both sides |

## Demo scenario (MVP)

1. Stack is up — graph is all green, diagnostics show sync height and latency.
2. Run scenario **"Zaino loses link to Zebra"** (toxiproxy cuts the connection).
3. Zaino turns red, the simulated light wallet turns yellow; StackLab points to the root cause: *Zebra ↔ Zaino link down*.
4. Request inspector shows the failing gRPC/RPC calls.
   Zallet and the merchant backend stay green: the other branch is not affected.
5. Export a diagnostic report (JSON / Markdown) that reproduces the run.

## Repository layout

```
frontend/   React app (UI)
backend/    API, probes, scenarios, docker stack
docs/       API contract and design notes
```

## Getting started

**Demo (no Docker):**

```bash
cd frontend && npm install && npm run dev   # open http://localhost:5173 and press ▶ Run demo
```

The frontend runs a simulated Zebra / Zaino / Zallet regtest stack in the browser until the backend is connected. Details: [`frontend/README.md`](frontend/README.md).

**Backend integration** — Follow [the backend setup](backend/README.md) to start
either the five-component demo API or the three-service Docker regtest stack.
Open the frontend with `?api=http://127.0.0.1:8080/api`. From `backend/`, run
`uv run --locked stacklab run zaino-zebra-cut --duration 5` against that API
to generate a JSON report and a CI exit code.

## Docs

- [`docs/api-contract.md`](docs/api-contract.md): REST + WebSocket contract between frontend and backend
- [`docs/DECISIONS.md`](docs/DECISIONS.md): decisions log, append when you decide something
