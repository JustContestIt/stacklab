# buildz.cash submission: StackLab

Track: **Developer tools & infrastructure**

## Links

- Repository: https://github.com/JustContestIt/stacklab
- Commit to review: _filled in at submission time_
- Demo video (≤ 3 min): _Telegram Submission topic link_
- Try in the browser: https://claude.ai/artifact/B4GD8WH1P5hFZzdR9tFeoN

## One-liner

StackLab finds the failing link in a Zebra / Zaino / Zallet stack in about a second, and turns each failure into a repeatable test for CI.

## Short description (≈100 words)

Zcash apps run on a chain of services: Zebra, Zaino, Zallet and the app on top. When something breaks, each piece can look fine on its own. StackLab draws that stack as a live graph, probes every service and link over JSON-RPC and lightwalletd gRPC each second, and walks the dependency graph to separate the root cause from its symptoms. It injects real faults into the Z3 regtest stack with Toxiproxy (cut link, RPC latency, stalled tip), checks that the right cause is found and that the stack recovers, and exports a redacted, reproducible report. The same scenarios run from a CLI and GitHub Actions.

## What works today

- Live mode on the Zcash Foundation's Z3 regtest stack (Zebra 6.2.3, Zaino 0.6.0, Zallet 0.1.0-beta.1): three scenarios pass end to end with time to detect ≈1 s (cut, stall) and ≈3 s (latency).
- Simulated mode (in the browser or through the backend) with five nodes, including a light wallet over gRPC and a merchant backend, and a fourth scenario: Zallet configured for the wrong network.
- Request inspector with request/response payloads, diagnostic reports in Markdown and JSON with address, key and txid redaction.
- `stacklab run <scenario>` CLI with exit codes; GitHub Actions runs all four scenarios on every push and uploads the reports.

## Zcash integration

JSON-RPC probes of Zebra and Zallet, gRPC `CompactTxStreamer/GetLightdInfo` probes of Zaino, Zaino-vs-Zebra height comparison, network identity and activation-height checks, fault injection on the real Zaino → Zebra and Zallet → Zebra RPC paths.

## Privacy and security

Reads health data only (network, heights, versions, success or failure); never reads seeds or spending keys and never moves funds. Reports redact unified, Sapling and transparent addresses, viewing keys and txids. API and regtest ports bind to 127.0.0.1. Regtest funds only.

## Limitations

Regtest only; wallet network mismatch is simulated; live inspector shows StackLab's own probes rather than passive traffic capture; root-cause analysis is rule-based. Full list in the README.

## Team

See README §1.
