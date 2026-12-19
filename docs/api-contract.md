# StackLab API contract (draft v0.1)

Status: **draft**, open for changes from both sides. Change it by PR.

Base URL: `http://localhost:8080/api` · WebSocket: `ws://localhost:8080/ws`
All payloads are JSON. Times are ISO-8601 UTC. Durations are milliseconds.

---

## Shared types

```ts
type ComponentKind = "zebra" | "zaino" | "zallet" | "app" | "proxy";
type Health = "healthy" | "degraded" | "down" | "unknown";

interface Component {
  id: string;              // "zebra", "zaino", "zallet", "app"
  kind: ComponentKind;
  name: string;            // display name
  version?: string;        // e.g. "zebrad 2.x"
  network?: string;        // "regtest" | "testnet" | "mainnet"
  endpoint: string;        // e.g. "http://zebra:18232"
  health: Health;
  metrics: {
    latencyMs?: number;
    syncHeight?: number;
    tipHeight?: number;
    peers?: number;
  };
  lastCheckedAt: string;
}

interface Link {
  id: string;              // "zaino->zebra"
  from: string;            // component id (client)
  to: string;              // component id (server)
  protocol: "json-rpc" | "grpc";
  health: Health;
  latencyMs?: number;
  error?: string;
}

interface Finding {        // diagnosis / root cause
  severity: "info" | "warning" | "error";
  componentId?: string;
  linkId?: string;
  title: string;           // "Zebra ↔ Zaino link down"
  detail: string;
  isRootCause: boolean;
}
```

---

## REST

### `GET /topology`
Graph of the stack.
```json
{ "components": [Component], "links": [Link] }
```

### `GET /diagnostics`
Current checks and findings.
```json
{
  "checkedAt": "2026-12-19T16:00:00Z",
  "components": [Component],
  "links": [Link],
  "findings": [Finding]
}
```

### `GET /scenarios`
```json
[{ "id": "zaino-zebra-cut", "name": "Zaino loses link to Zebra",
   "description": "toxiproxy cuts zaino->zebra", "targets": ["zaino->zebra"] }]
```

### `POST /scenarios/{id}/run`
Body (optional): `{ "durationSec": 30 }`
Response: `{ "runId": "run_123", "status": "running" }`

### `POST /runs/{runId}/stop`
Response: `{ "runId": "run_123", "status": "stopped" }`

### `GET /runs/{runId}`
```json
{
  "runId": "run_123",
  "scenarioId": "zaino-zebra-cut",
  "status": "running" | "passed" | "failed" | "stopped",
  "startedAt": "...", "finishedAt": "...",
  "timeline": [{ "at": "...", "event": "fault_injected", "detail": "..." }],
  "findings": [Finding]
}
```

### `GET /requests?componentId=&linkId=&runId=&limit=100`
Captured calls for the inspector.
```json
[{
  "id": "req_1",
  "at": "...",
  "linkId": "zaino->zebra",
  "protocol": "json-rpc",
  "method": "getblockchaininfo",
  "request": { },
  "response": { },
  "status": "ok" | "error" | "timeout",
  "durationMs": 12,
  "error": null
}]
```

### `GET /runs/{runId}/report?format=json|md`
Diagnostic report for a run: environment (versions, network), scenario, timeline, findings, sample failing requests. Addresses, keys, txids and viewing keys are redacted.

---

## WebSocket `/ws`

Server → client messages, each `{ "type": ..., "data": ... }`:

| type | data |
|---|---|
| `component.updated` | `Component` |
| `link.updated` | `Link` |
| `request.captured` | request object as in `GET /requests` |
| `run.updated` | run object as in `GET /runs/{runId}` |
| `finding.added` | `Finding` |

---

## Open questions

- Regtest or testnet for the demo stack?
- How do we capture gRPC between Zallet and Zaino: proxy with logging, or instrumented client?
- Report format for CI: JSON only, or also JUnit XML?
