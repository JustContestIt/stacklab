# StackLab frontend

React app for StackLab. Owner: Nikita's side.

## Planned stack

- React + TypeScript (Vite)
- [React Flow](https://reactflow.dev/) for the infrastructure graph
- WebSocket client for live status and request events
- Mock server for the API contract (`../docs/api-contract.md`) until the backend is ready

## Screens

- **Graph**: nodes for Zebra, Zaino, Zallet, app; edges coloured by link health
- **Diagnostics panel**: availability, sync height, latency, network/version compatibility
- **Scenario runner**: list scenarios, run/stop, show timeline
- **Request inspector**: RPC/gRPC calls with request, response, timing, error
- **Reports**: download diagnostic report for a run
