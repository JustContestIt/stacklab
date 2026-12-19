import { diagnose } from "./diagnose";
import { buildReportJson, buildReportMd } from "./report";
import type {
  CapturedRequest,
  Component,
  Diagnostics,
  Finding,
  Health,
  Link,
  ReportFormat,
  RequestQuery,
  Run,
  Scenario,
  StackEvent,
  StackLabApi,
  Topology,
} from "./types";

/**
 * In-browser simulation of a Zebra / Zaino / Zallet regtest stack.
 * Implements the same API as the real backend so the UI and the demo work without Docker.
 */

type Fault =
  | { kind: "link-cut"; link: string }
  | { kind: "stall"; component: string }
  | { kind: "slow"; component: string; ms: number }
  | { kind: "network-mismatch"; component: string; expected: string };

interface ScenarioDef extends Scenario {
  faults: Fault[];
}

const SCENARIOS: ScenarioDef[] = [
  {
    id: "zaino-zebra-cut",
    name: "Zaino loses link to Zebra",
    description: "toxiproxy drops every connection from Zaino to Zebra's JSON-RPC port.",
    targets: ["zaino->zebra"],
    expectedRootCause: "zaino->zebra",
    faults: [{ kind: "link-cut", link: "zaino->zebra" }],
  },
  {
    id: "zebra-stall",
    name: "Zebra stops syncing",
    description: "Zebra stays up and answers RPC, but its chain tip stops advancing.",
    targets: ["zebra"],
    expectedRootCause: "zebra",
    faults: [{ kind: "stall", component: "zebra" }],
  },
  {
    id: "zebra-slow-rpc",
    name: "Zebra RPC latency spike",
    description: "Adds ~2.3 s latency to Zebra's RPC. Calls from Zaino and Zallet slow down or time out.",
    targets: ["zaino->zebra", "zallet->zebra"],
    expectedRootCause: "zebra",
    faults: [{ kind: "slow", component: "zebra", ms: 2300 }],
  },
  {
    id: "zallet-network-mismatch",
    name: "Zallet configured for the wrong network",
    description: "Zallet's config says testnet while the stack runs regtest.",
    targets: ["zallet"],
    expectedRootCause: "zallet",
    faults: [{ kind: "network-mismatch", component: "zallet", expected: "testnet" }],
  },
];

const BASE_COMPONENTS: Omit<Component, "health" | "metrics" | "lastCheckedAt">[] = [
  { id: "zebra", kind: "zebra", name: "Zebra", version: "zebrad 2.5.0", network: "regtest", endpoint: "http://zebra:18232" },
  { id: "zaino", kind: "zaino", name: "Zaino", version: "zainod 0.1.2", network: "regtest", endpoint: "grpc://zaino:8137" },
  { id: "zallet", kind: "zallet", name: "Zallet", version: "zallet 0.1.0-alpha.2", network: "regtest", endpoint: "http://zallet:28232" },
  { id: "light-wallet", kind: "app", name: "Light wallet (SDK)", version: "zcash-swift-sdk 2.3", network: "regtest", endpoint: "app://light-wallet" },
  { id: "merchant", kind: "app", name: "Merchant backend", version: "shop-api 0.4.0", network: "regtest", endpoint: "http://merchant:3000" },
];

const BASE_LINKS: Pick<Link, "id" | "from" | "to" | "protocol">[] = [
  { id: "zaino->zebra", from: "zaino", to: "zebra", protocol: "json-rpc" },
  { id: "zallet->zebra", from: "zallet", to: "zebra", protocol: "json-rpc" },
  { id: "light-wallet->zaino", from: "light-wallet", to: "zaino", protocol: "grpc" },
  { id: "merchant->zallet", from: "merchant", to: "zallet", protocol: "json-rpc" },
];

const BASE_LATENCY: Record<string, number> = {
  "zaino->zebra": 6,
  "zallet->zebra": 8,
  "light-wallet->zaino": 22,
  "merchant->zallet": 11,
};

const TIMEOUT_MS = 2500;
const TICK_MS = 1000;
const BLOCK_EVERY_TICKS = 4;

const hex = (n: number) => Array.from({ length: n }, () => "0123456789abcdef"[(Math.random() * 16) | 0]).join("");
const bech = (n: number) => Array.from({ length: n }, () => "qpzry9x8gf2tvdw0s3jn54khce6mua7l"[(Math.random() * 32) | 0]).join("");
const jitter = (base: number, spread = 0.35) => Math.max(1, Math.round(base * (1 + (Math.random() * 2 - 1) * spread)));
const pick = <T,>(xs: T[]) => xs[(Math.random() * xs.length) | 0];
const now = () => new Date().toISOString();

const MERCHANT_UA = "uregtest1" + bech(90);

interface ActiveRun {
  run: Run;
  def: ScenarioDef;
  tick: number;
  injectAt: number;
  removeAt: number;
  faultsOn: boolean;
  detected: boolean;
  recoveredDeadline: number;
}

export class MockApi implements StackLabApi {
  readonly mode = "mock" as const;

  private tick = 0;
  private networkTip = 1240;
  private sync: Record<string, number> = { zebra: 1240, zaino: 1240, zallet: 1240, "light-wallet": 1240 };
  private faults: Fault[] = [];
  private components: Component[] = [];
  private links: Link[] = [];
  private findings: Finding[] = [];
  private requests: CapturedRequest[] = [];
  private runs = new Map<string, Run>();
  private active: ActiveRun | null = null;
  private handlers = new Set<(e: StackEvent) => void>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private reqSeq = 0;
  private rpcId = 0;

  constructor() {
    this.evaluate();
  }

  // ---- simulation -------------------------------------------------------

  private start() {
    if (!this.timer) this.timer = setInterval(() => this.step(), TICK_MS);
  }

  private stop() {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  private emit(e: StackEvent) {
    for (const h of this.handlers) h(e);
  }

  private fault<K extends Fault["kind"]>(kind: K): Extract<Fault, { kind: K }>[] {
    return this.faults.filter((f) => f.kind === kind) as Extract<Fault, { kind: K }>[];
  }

  private isCut(linkId: string) {
    return this.fault("link-cut").some((f) => f.link === linkId);
  }

  private slowMs(componentId: string) {
    return this.fault("slow").find((f) => f.component === componentId)?.ms ?? 0;
  }

  private mismatch(componentId: string) {
    return this.fault("network-mismatch").find((f) => f.component === componentId);
  }

  private evaluate() {
    const t = now();
    const stalled = this.fault("stall").some((f) => f.component === "zebra");

    // chain progress
    if (!stalled) this.sync.zebra = this.networkTip;
    const zebraToZaino = !this.isCut("zaino->zebra");
    const zalletOk = !this.mismatch("zallet");
    if (zebraToZaino) this.sync.zaino = this.sync.zebra;
    if (zalletOk) this.sync.zallet = this.sync.zebra;
    this.sync["light-wallet"] = this.sync.zaino;

    // links
    this.links = BASE_LINKS.map((b) => {
      let health: Health = "healthy";
      let latency = jitter(BASE_LATENCY[b.id]);
      let error: string | undefined;
      const slow = this.slowMs(b.to);
      if (this.isCut(b.id)) {
        health = "down";
        latency = 0;
        error = `connect ECONNREFUSED ${b.to}:18232 (toxiproxy: ${b.id} disabled)`;
      } else if (slow) {
        latency = jitter(slow, 0.2);
        health = latency > TIMEOUT_MS ? "down" : "degraded";
        error = latency > TIMEOUT_MS ? `timeout after ${TIMEOUT_MS} ms` : undefined;
        if (health === "down") health = "degraded"; // intermittent timeouts, still degraded
      } else if (b.from === "zallet" && this.mismatch("zallet")) {
        const m = this.mismatch("zallet")!;
        health = "down";
        error = `network mismatch: Zallet expects '${m.expected}', Zebra reports 'regtest'`;
      }
      return { ...b, health, latencyMs: health === "down" && latency === 0 ? undefined : latency, error };
    });

    // components
    const lag = (id: string) => this.networkTip - this.sync[id];
    this.components = BASE_COMPONENTS.map((b) => {
      let health: Health = "healthy";
      let status = "synced";
      const m: Component["metrics"] = {};
      if (b.id in this.sync) {
        m.syncHeight = this.sync[b.id];
        m.tipHeight = this.networkTip;
      }
      if (b.id === "zebra") {
        m.peers = 3;
        m.latencyMs = jitter(4) + this.slowMs("zebra");
        if (stalled && lag("zebra") >= 2) {
          health = "degraded";
          status = `chain tip stuck at ${this.sync.zebra} while peers are at ${this.networkTip}`;
        } else if (this.slowMs("zebra")) {
          status = "synced, RPC slow";
        }
      }
      if (b.id === "zaino") {
        m.latencyMs = jitter(3);
        if (!zebraToZaino) {
          health = "down";
          status = `cannot reach Zebra; indexing stopped at ${this.sync.zaino}`;
        } else if (lag("zaino") >= 2) {
          health = "degraded";
          status = `${lag("zaino")} blocks behind network tip`;
        }
      }
      if (b.id === "zallet") {
        m.latencyMs = jitter(5);
        const mm = this.mismatch("zallet");
        if (mm) {
          health = "degraded";
          status = `config network '${mm.expected}' ≠ node network 'regtest'; wallet sync paused at ${this.sync.zallet}`;
        } else if (lag("zallet") >= 2) {
          health = "degraded";
          status = `${lag("zallet")} blocks behind network tip`;
        }
      }
      if (b.id === "light-wallet") {
        m.latencyMs = jitter(22);
        if (lag("light-wallet") >= 2) {
          health = "degraded";
          status = `showing stale balance, ${lag("light-wallet")} blocks behind`;
        }
      }
      if (b.id === "merchant") {
        m.latencyMs = jitter(11);
        if (this.mismatch("zallet") || lag("zallet") >= 2) {
          health = "degraded";
          status = "payment confirmations delayed";
        }
      }
      return {
        ...b,
        network: b.id === "zallet" && this.mismatch("zallet") ? this.mismatch("zallet")!.expected : b.network,
        health,
        status,
        metrics: m,
        lastCheckedAt: t,
      };
    });

    this.findings = diagnose(this.components, this.links);
  }

  private capture(linkId: string) {
    const link = this.links.find((l) => l.id === linkId)!;
    const base: Omit<CapturedRequest, "method" | "request" | "response" | "status" | "durationMs" | "error"> = {
      id: `req_${++this.reqSeq}`,
      at: now(),
      linkId,
      protocol: link.protocol,
      runId: this.active?.run.runId,
    };
    let method = "";
    let request: unknown = {};
    let response: unknown = null;
    let status: CapturedRequest["status"] = "ok";
    let error: string | null = null;
    let durationMs = link.latencyMs ?? 0;

    const rpc = (m: string, params: unknown[] = []) => {
      method = m;
      request = { jsonrpc: "2.0", id: ++this.rpcId, method: m, params };
    };

    if (linkId === "zaino->zebra" || linkId === "zallet->zebra") {
      const h = this.sync.zebra;
      const which = pick(["getblockchaininfo", "getbestblockhash", "getblock", "getrawmempool"]);
      if (which === "getblock") rpc("getblock", [String(h), 1]);
      else rpc(which);
      response = {
        getblockchaininfo: { result: { chain: "regtest", blocks: h, headers: this.networkTip, bestblockhash: hex(64), verificationprogress: 1 }, error: null },
        getbestblockhash: { result: hex(64), error: null },
        getblock: { result: { hash: hex(64), height: h, confirmations: 1, tx: [hex(64)] }, error: null },
        getrawmempool: { result: [], error: null },
      }[which];
      if (this.isCut(linkId)) {
        status = "error";
        durationMs = jitter(3);
        error = link.error ?? "connection refused";
        response = null;
      } else if (link.health === "degraded" && durationMs > TIMEOUT_MS) {
        status = "timeout";
        durationMs = TIMEOUT_MS;
        error = `no response within ${TIMEOUT_MS} ms`;
        response = null;
      } else if (linkId === "zallet->zebra" && this.mismatch("zallet")) {
        rpc("getblockchaininfo");
        response = { result: { chain: "regtest", blocks: h }, error: null };
        status = "error";
        error = link.error ?? "network mismatch";
      }
    } else if (linkId === "light-wallet->zaino") {
      const tip = this.sync.zaino;
      const which = pick(["GetLatestBlock", "GetBlockRange", "GetLightdInfo", "GetTreeState"]);
      method = `cash.z.wallet.sdk.rpc.CompactTxStreamer/${which}`;
      const want = this.networkTip;
      if (which === "GetLatestBlock") {
        request = {};
        response = { height: tip, hash: hex(64) };
      } else if (which === "GetBlockRange") {
        request = { start: { height: Math.max(tip - 2, 0) }, end: { height: want } };
        if (want > tip + 1) {
          status = "error";
          error = `OUT_OF_RANGE: block ${want} not yet indexed (Zaino tip ${tip})`;
          response = { code: 11, message: error };
        } else response = { blocks: `${want - tip + 3} CompactBlock(s)` };
      } else if (which === "GetLightdInfo") {
        request = {};
        response = { version: "0.1.2", vendor: "ZingoLabs Zaino", chainName: "regtest", blockHeight: tip, saplingActivationHeight: 1 };
      } else {
        request = { height: tip };
        response = { network: "regtest", height: tip, hash: hex(64), saplingTree: hex(32) + "…", orchardTree: hex(32) + "…" };
      }
    } else if (linkId === "merchant->zallet") {
      const which = pick(["getwalletinfo", "z_listunspent", "z_getaddressforaccount"]);
      if (which === "z_listunspent") rpc("z_listunspent", [1, 9999999, false, [MERCHANT_UA]]);
      else if (which === "z_getaddressforaccount") rpc("z_getaddressforaccount", [0]);
      else rpc("getwalletinfo");
      response = {
        getwalletinfo: { result: { walletversion: 1, last_synced_height: this.sync.zallet }, error: null },
        z_listunspent: { result: [{ txid: hex(64), pool: "orchard", confirmations: this.sync.zallet - 1230, address: MERCHANT_UA, amount: 1.25 }], error: null },
        z_getaddressforaccount: { result: { account: 0, address: MERCHANT_UA, receiver_types: ["p2pkh", "sapling", "orchard"] }, error: null },
      }[which];
      if (this.mismatch("zallet") && which !== "z_getaddressforaccount") {
        status = "error";
        error = "wallet not synced: chain parameters do not match node";
        response = { result: null, error: { code: -28, message: error } };
      }
    }

    const req: CapturedRequest = { ...base, method, request, response, status, durationMs, error };
    this.requests.push(req);
    if (this.requests.length > 600) this.requests.splice(0, this.requests.length - 600);
    this.emit({ type: "request.captured", data: req });
  }

  private step() {
    this.tick++;
    if (this.tick % BLOCK_EVERY_TICKS === 0) this.networkTip++;
    this.evaluate();
    for (const c of this.components) this.emit({ type: "component.updated", data: c });
    for (const l of this.links) this.emit({ type: "link.updated", data: l });
    this.emit({ type: "findings.updated", data: this.findings });
    // 1-2 requests per link per tick, cheap and readable
    for (const l of BASE_LINKS) if (Math.random() < 0.75) this.capture(l.id);
    this.checkDetection();
    // run state changes take effect on the next probe cycle, like a real prober
    this.advanceRun();
  }

  private addEvent(a: ActiveRun, event: string, detail: string) {
    a.run.timeline.push({ at: now(), event, detail });
  }

  private advanceRun() {
    const a = this.active;
    if (!a) return;
    a.tick++;
    if (!a.faultsOn && a.tick === a.injectAt) {
      a.faultsOn = true;
      this.faults = [...a.def.faults];
      this.addEvent(a, "fault_injected", a.def.description);
    } else if (a.faultsOn && a.tick === a.removeAt) {
      a.faultsOn = false;
      this.faults = [];
      this.addEvent(a, "fault_removed", "Fault cleared, waiting for the stack to recover.");
    } else if (!a.faultsOn && a.tick > a.removeAt) {
      const healthy = this.components.every((c) => c.health === "healthy") && this.links.every((l) => l.health === "healthy");
      if (healthy || a.tick >= a.recoveredDeadline) {
        if (healthy) this.addEvent(a, "recovered", "All components healthy and in sync again.");
        else this.addEvent(a, "not_recovered", "Stack did not recover in time.");
        this.finish(a, a.detected && healthy ? "passed" : "failed");
        return;
      }
    }
    this.emit({ type: "run.updated", data: structuredClone(a.run) });
  }

  private checkDetection() {
    const a = this.active;
    if (!a || !a.faultsOn || a.detected) return;
    const exp = a.def.expectedRootCause;
    const hit = this.findings.find((f) => f.isRootCause && (f.linkId === exp || f.componentId === exp));
    if (hit) {
      a.detected = true;
      this.addEvent(a, "root_cause_identified", hit.title);
      a.run.findings = this.findings.map((f) => ({ ...f }));
      this.emit({ type: "run.updated", data: structuredClone(a.run) });
    } else if (this.findings.length) {
      a.run.findings = this.findings.map((f) => ({ ...f }));
    }
  }

  private finish(a: ActiveRun, status: Run["status"]) {
    a.run.status = status;
    a.run.finishedAt = now();
    this.addEvent(a, "finished", status === "passed" ? "Root cause found and stack recovered." : `Run ${status}.`);
    this.runs.set(a.run.runId, a.run);
    this.emit({ type: "run.updated", data: structuredClone(a.run) });
    this.active = null;
  }

  // ---- API ---------------------------------------------------------------

  private async ok<T>(v: T): Promise<T> {
    await new Promise((r) => setTimeout(r, 40));
    return structuredClone(v);
  }

  getTopology(): Promise<Topology> {
    return this.ok({ components: this.components, links: this.links });
  }

  getDiagnostics(): Promise<Diagnostics> {
    return this.ok({ checkedAt: now(), components: this.components, links: this.links, findings: this.findings });
  }

  getScenarios(): Promise<Scenario[]> {
    return this.ok(SCENARIOS.map(({ faults: _f, ...s }) => s));
  }

  async runScenario(id: string, durationSec = 20) {
    const def = SCENARIOS.find((s) => s.id === id);
    if (!def) throw new Error(`unknown scenario ${id}`);
    if (this.active) this.finish(this.active, "stopped");
    this.faults = [];
    const runId = `run_${Date.now().toString(36)}`;
    const run: Run = { runId, scenarioId: id, status: "running", startedAt: now(), timeline: [], findings: [] };
    this.active = {
      run,
      def,
      tick: 0,
      injectAt: 2,
      removeAt: 2 + durationSec,
      faultsOn: false,
      detected: false,
      recoveredDeadline: 2 + durationSec + 20,
    };
    this.addEvent(this.active, "started", `Baseline check before injecting: ${def.name}.`);
    this.runs.set(runId, run);
    this.emit({ type: "run.updated", data: structuredClone(run) });
    return this.ok({ runId, status: run.status });
  }

  async stopRun(runId: string) {
    if (this.active?.run.runId === runId) {
      this.faults = [];
      this.addEvent(this.active, "fault_removed", "Stopped by user.");
      this.finish(this.active, "stopped");
    }
    return this.ok({ runId, status: this.runs.get(runId)?.status ?? "stopped" });
  }

  async getRun(runId: string) {
    const r = this.runs.get(runId);
    if (!r) throw new Error("not found");
    return this.ok(r);
  }

  getRequests(q: RequestQuery = {}) {
    let out = this.requests;
    if (q.linkId) out = out.filter((r) => r.linkId === q.linkId);
    if (q.componentId) out = out.filter((r) => r.linkId.split("->").includes(q.componentId!));
    if (q.runId) out = out.filter((r) => r.runId === q.runId);
    return this.ok(out.slice(-(q.limit ?? 100)));
  }

  async getReport(runId: string, format: ReportFormat) {
    const run = this.runs.get(runId);
    if (!run) throw new Error("not found");
    const def = SCENARIOS.find((s) => s.id === run.scenarioId);
    const input = {
      run,
      scenario: def && { id: def.id, name: def.name, description: def.description, targets: def.targets, expectedRootCause: def.expectedRootCause },
      components: BASE_COMPONENTS.map((b) => this.components.find((c) => c.id === b.id)!),
      links: this.links,
      requests: this.requests.filter((r) => r.runId === runId),
    };
    return format === "json" ? buildReportJson(input) : buildReportMd(input);
  }

  subscribe(handler: (e: StackEvent) => void) {
    this.handlers.add(handler);
    this.start();
    return () => {
      this.handlers.delete(handler);
      if (!this.handlers.size) this.stop();
    };
  }
}
