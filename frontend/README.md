# StackLab frontend

React + TypeScript (Vite) UI for StackLab. Owner: Nikita's side.

## Run

```bash
cd frontend
npm install
npm run dev        # http://localhost:5173
npm run build      # static build in dist/ (works from any path)
```

With no configuration the app runs a **simulated Zebra / Zaino / Zallet regtest stack in the browser** (badge "SIMULATED STACK"). That is the demo mode: no Docker needed.

To use the real backend, set `VITE_API_URL` (see `.env.example`) or open the page with `?api=http://localhost:8080/api`. `?mock` forces the simulation.

## What's where

| Path | What |
|---|---|
| `src/api/types.ts` | Types that mirror `docs/api-contract.md` |
| `src/api/http.ts` | Client for the real backend (REST + WebSocket with reconnect) |
| `src/api/mock.ts` | In-browser simulation of the stack + 4 failure scenarios, same interface |
| `src/api/diagnose.ts` | Root-cause analysis over the dependency graph (used by the mock; backend can port it) |
| `src/api/report.ts` | Markdown / JSON diagnostic report with address, key and txid redaction |
| `src/hooks/useStackLab.ts` | Loads state, subscribes to events, batches request events |
| `src/components/StackGraph.tsx` | Infrastructure graph (React Flow) |
| `src/components/SidePanel.tsx` | Diagnosis (root cause vs symptoms), scenarios + run timeline, details |
| `src/components/Inspector.tsx` | RPC / gRPC request inspector |

## Demo flow (≈30 s)

1. Open the app: all five components green, requests streaming in the inspector.
2. Click **▶ Run demo** ("Zaino loses link to Zebra").
3. The Zaino → Zebra link goes red, Zaino goes down, the light wallet goes stale.
   Diagnosis shows **Root cause: Zaino ↔ Zebra link down** and lists the rest as symptoms.
4. Tick **Errors only** in the inspector and click a failed `getblockchaininfo` to see the payload and error.
5. After ~15 s the fault is removed, the stack recovers, the run is marked **PASSED**.
6. Click **View report** (Markdown or JSON, copy or download).
