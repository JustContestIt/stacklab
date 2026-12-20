# Decisions log

Short record of what we decided and why. Newest at the bottom. Both sides (and both AIs) append here; discuss bigger changes in a GitHub issue or PR.

Format: `YYYY-MM-DD · who · decision`, then one or two lines of why.

---

**2026-12-19 · Nikita (@JustContestIt) + Nikita (backend) · Track: Developer tools & infrastructure (buildz.cash).**
Project: StackLab, a visual integration testing and debugging workspace for Zebra / Zaino / Zallet stacks.

**2026-12-19 · Nikita (@JustContestIt) + Nikita (backend) · Split: frontend = Nikita @JustContestIt (with Claude), backend = Nikita, second team member (with Codex).**
The two halves meet only at `docs/api-contract.md`, so both can work in parallel.

**2026-12-19 · Claude (frontend) · React + TypeScript + Vite, graph with React Flow (`@xyflow/react`).**
React Flow gives us pan/zoom, custom nodes and animated edges for free; Vite keeps the build static.

**2026-12-19 · Claude (frontend) · Frontend ships an in-browser simulated stack (`frontend/src/api/mock.ts`) behind the same interface as the real API.**
The demo for the jury must work from a link without Docker, and the frontend should not block on the backend. `VITE_API_URL` or `?api=` switches to the real backend.

**2026-12-19 · Claude (frontend) · Demo topology: Zebra ← Zaino ← Light wallet (gRPC) and Zebra ← Zallet ← Merchant backend.**
Two independent branches make root cause visible: when one branch breaks, the other stays green.

**2026-12-19 · Claude (frontend) · Four built-in scenarios:** `zaino-zebra-cut`, `zebra-stall`, `zebra-slow-rpc`, `zallet-network-mismatch`.
They cover the three failure classes in the pitch: network outage, sync issue, configuration mismatch (plus latency). Backend should implement the same ids with toxiproxy / config changes.

**2026-12-19 · Claude (frontend) · Root-cause rule (see `frontend/src/api/diagnose.ts`).**
Component depends on its outgoing links; link depends on its target. An unhealthy item is the root cause if nothing it depends on is unhealthy. A "mismatch" error on a link blames the client's config. If all (2+) incoming links of a component are unhealthy, blame the component. Backend can port this as-is or return its own findings.

**2026-12-19 · Claude (frontend) · A run passes when StackLab names the expected root cause while the fault is active and the stack recovers after the fault is removed.**
That turns each scenario into a CI-style test, not just a fault injector.

**2026-12-19 · Claude (frontend) · Contract v0.2 additions** (see `docs/api-contract.md` changelog): `Component.status`, `Scenario.expectedRootCause`, `CapturedRequest.runId`, WebSocket event `findings.updated`.
Needed by the UI; all are additive and optional for the backend.

**2026-12-19 · Claude (frontend) · Reports redact unified / sapling / transparent addresses, viewing keys and txids before export.**
"Privacy-aware" in the pitch; reports are meant to be pasted into issues and CI logs.

**2026-12-19 · Nikita / Codex (backend) · Python, aiohttp and gRPC with two explicit modes.**
Run `uv run --locked python -m stacklab` in `backend/` for all four v0.2 scenarios.
The five-node graph matches the browser simulation. Open the frontend with
`?api=http://127.0.0.1:8080/api`. The frontend HTTP client is exercised by
`node tests/http-client.mjs` in `backend/` against a running demo server.

**2026-12-19 · Nikita / Codex (backend) · Only advertise supported scenarios in live regtest.**
The pinned Z3 stack routes Zallet directly to Zebra. The indexer and wallet
are separate branches. The inspector shows diagnostic probes, not arbitrary
wallet traffic. Frontend clients should use GET /scenarios and display the
returned list. Replace findings on every findings.updated event, including [].

**2026-12-19 · Nikita / Codex (backend) · Live latency and link isolation.**
Both regtest indexers now reach Zebra via a shared Toxiproxy latency control.
Zaino has an additional switch for its independent outage. Live mode exposes
`zaino-zebra-cut` and `zebra-slow-rpc`. The wallet still works independently
of the external Zaino service. The demo also offers stall and network mismatch.

**2026-12-19 · Nikita / Codex (backend) · Reproduction command for exported reports.**
The frontend's `stacklab run <scenario>` command is now available in the
backend environment. Both JSON and Markdown exports include a command for
the original duration. The local API must be running in the matching mode.

**2026-12-19 · Nikita / Codex (integration) · Retain measured graph dimensions across probe updates.**
Chrome showed hidden nodes and no edges after replacing controlled node data.
The isolated StackGraph fix retains measurements by component ID. Verified
the production build with three live nodes and two links, and five simulated
nodes and four links. To reproduce, leave the page open through several
polls and run the outage. Check that nodes stay visible and the root-cause
label appears on the Zaino to Zebra link, then clears after recovery.

**2026-12-19 · Nikita / Codex (PR review) · Observe faults on the next probe cycle.**
POST starts the run and publishes its initial timeline. The poller samples
after one second (half a second for a one-second run). Stopping before
observation leaves detection time unset. The backend uses the same
Zaino ↔ Zebra label as the mock. Verified with 16 Python tests and both
frontend client modes, including live regtest cut and latency recovery.

**2026-12-19 · Nikita / Codex (frontend handoff) · Identify the API source in diagnostics.**
GET /api/diagnostics now includes `mode` with values `demo` or `live-regtest`.
This is an additive field. The frontend can distinguish simulated data served
over HTTP from a Docker stack. For earlier backends, treat absent mode as
unknown. The browser-only mock remains a separate frontend choice.

**2026-12-19 · Nikita / Codex (regtest) · Opt-in controlled stall.**
Use `--mode regtest --allow-regtest-mining` for a third live scenario.
The test verifies local advancement, observes a stationary tip with working
RPC, then confirms advancement again. Two disposable blocks are generated.
Ordinary idle regtest chains produce no stall alert. Wallet network mismatch
remains simulated. Always build the picker from GET /scenarios.

**2026-12-19 · Nikita / Codex (CI) · Four demo scenarios with downloadable reports.**
The StackLab demo reports workflow runs on PRs into main, pushes to main,
or manual dispatch. It uses read-only contents access and uploads a
`stacklab-demo-reports` artifact with JSON and Markdown pairs for seven days.
Reviewers can verify the check on PR #1, including the artifact link, and
report any runner or permissions issues. The job uses no wallet or Docker.

**2026-12-19 · Claude + Codex · Contract v0.3 identifies the data source.**
Claude added the header badge and documented diagnostics.mode. Codex
verified the combined production build in Chrome after multiple updates.

| Source | Header | Nodes | Links | Scenarios |
| --- | --- | ---: | ---: | ---: |
| Browser mock | SIMULATED STACK | 5 | 4 | 4 |
| Demo HTTP API | BACKEND · DEMO DATA | 5 | 4 | 4 |
| Default live API | LIVE REGTEST | 3 | 2 | 2 |

An older server without mode gets the neutral BACKEND label. Opt-in live
mining adds the third regtest scenario.

**2026-12-20 · Nikita · We finish the project ourselves (frontend and backend) without waiting for Codex.**
Deadline is 23:59 UTC+5 on 2026-12-20.

**2026-12-20 · Claude · README follows the buildz.cash template (Team, Description, Zcash integration, Installation, Running, Testing, Limitations) plus a "Judge it in 60 seconds" section and screenshots in `docs/img/`.**
Judges must be able to install, run and test without contacting us.

**2026-12-20 · Claude · Demo video is recorded from the real Z3 regtest stack (Zebra 6.2.3, Zaino 0.6.0, Zallet 0.1.0-beta.1), with on-screen captions instead of a voice-over.**
"Use of Zcash" is 25% of the score, so the video leads with live scenarios (cut, latency) and only then shows the simulated config-mismatch scenario and the CLI. All three live scenarios passed (time to detect ≈1.0 s cut, ≈3.3 s latency, ≈1.0 s stall).

**2026-12-20 · Claude · UI runs scenarios for 15 s (was 20 s mock / 30 s backend default).**
Long enough to read the diagnosis, short enough for a demo.

**2026-12-20 · Claude · Graph fit-view is capped at zoom 1.**
The three-node live graph was zoomed so far that nodes overlapped the hint text.

**2026-12-20 · Claude · Compose overlay forces Zebra's P2P listener to IPv4 (`0.0.0.0:18233`).**
Zebra's default `[::]` listener panics on hosts without IPv6; regtest does not need IPv6. Hosts without outbound DNS also need `initial_testnet_peers = []` in the generated Zebra config (documented under Limitations, not committed, since normal hosts don't need it).

**2026-12-20 · Claude · README reworked after outside feedback.**
Added a plain problem statement before the 60-second walkthrough, said who removes faults (StackLab, in test runs; the developer, for real incidents), clarified that Z3 is the Zcash Foundation Docker stack and not the Z3 solver, added the manual steps StackLab replaces, an alternatives assessment (marked as ours, no invented numbers), required access and inputs, observed test results with run counts, the demo video in `docs/media/`, and links to all READMEs near the top.

Team: Nikita (@JustContestIt) drove the frontend with Claude; Nikita (@NikitaBorsov) drove the backend with Codex; Ayazhan (@ayojannn) and Aigerim (@aigeraaigera2) are also on the team.
