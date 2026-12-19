import type {
  CapturedRequest,
  Diagnostics,
  ReportFormat,
  RequestQuery,
  Run,
  RunStatus,
  Scenario,
  StackEvent,
  StackLabApi,
  Topology,
} from "./types";

/** Talks to the real backend described in docs/api-contract.md. */
export class HttpApi implements StackLabApi {
  readonly mode = "live" as const;
  private base: string;
  private wsUrl: string;

  constructor(base: string, wsUrl?: string) {
    this.base = base.replace(/\/$/, "");
    this.wsUrl = wsUrl ?? this.base.replace(/^http/, "ws").replace(/\/api$/, "") + "/ws";
  }

  private async get<T>(path: string): Promise<T> {
    const r = await fetch(this.base + path);
    if (!r.ok) throw new Error(`GET ${path}: ${r.status}`);
    return r.json() as Promise<T>;
  }

  private async post<T>(path: string, body?: unknown): Promise<T> {
    const r = await fetch(this.base + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!r.ok) throw new Error(`POST ${path}: ${r.status}`);
    return r.json() as Promise<T>;
  }

  getTopology() {
    return this.get<Topology>("/topology");
  }
  getDiagnostics() {
    return this.get<Diagnostics>("/diagnostics");
  }
  getScenarios() {
    return this.get<Scenario[]>("/scenarios");
  }
  runScenario(id: string, durationSec?: number) {
    return this.post<{ runId: string; status: RunStatus }>(
      `/scenarios/${encodeURIComponent(id)}/run`,
      durationSec ? { durationSec } : undefined,
    );
  }
  stopRun(runId: string) {
    return this.post<{ runId: string; status: RunStatus }>(`/runs/${encodeURIComponent(runId)}/stop`);
  }
  getRun(runId: string) {
    return this.get<Run>(`/runs/${encodeURIComponent(runId)}`);
  }
  getRequests(q: RequestQuery = {}) {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined) p.set(k, String(v));
    const qs = p.toString();
    return this.get<CapturedRequest[]>("/requests" + (qs ? "?" + qs : ""));
  }
  async getReport(runId: string, format: ReportFormat) {
    const r = await fetch(`${this.base}/runs/${encodeURIComponent(runId)}/report?format=${format}`);
    if (!r.ok) throw new Error(`report: ${r.status}`);
    return r.text();
  }

  subscribe(handler: (e: StackEvent) => void) {
    let ws: WebSocket | null = null;
    let closed = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      ws = new WebSocket(this.wsUrl);
      ws.onmessage = (m) => {
        try {
          handler(JSON.parse(m.data) as StackEvent);
        } catch {
          /* ignore malformed frames */
        }
      };
      ws.onclose = () => {
        if (!closed) retry = setTimeout(connect, 2000);
      };
    };
    connect();
    return () => {
      closed = true;
      clearTimeout(retry);
      ws?.close();
    };
  }
}
