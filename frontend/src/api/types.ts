// Types mirror docs/api-contract.md. Keep the two in sync.

export type ComponentKind = "zebra" | "zaino" | "zallet" | "app" | "proxy";
export type Health = "healthy" | "degraded" | "down" | "unknown";

export interface ComponentMetrics {
  latencyMs?: number;
  syncHeight?: number;
  tipHeight?: number;
  peers?: number;
}

export interface Component {
  id: string;
  kind: ComponentKind;
  name: string;
  version?: string;
  network?: string;
  endpoint: string;
  health: Health;
  status?: string; // short human-readable status, e.g. "synced", "stalled at 1245"
  metrics: ComponentMetrics;
  lastCheckedAt: string;
}

export type Protocol = "json-rpc" | "grpc";

export interface Link {
  id: string; // "zaino->zebra"
  from: string;
  to: string;
  protocol: Protocol;
  health: Health;
  latencyMs?: number;
  error?: string;
}

export type Severity = "info" | "warning" | "error";

export interface Finding {
  severity: Severity;
  componentId?: string;
  linkId?: string;
  title: string;
  detail: string;
  isRootCause: boolean;
}

export interface Topology {
  components: Component[];
  links: Link[];
}

export type BackendMode = "demo" | "live-regtest";

export interface Diagnostics extends Topology {
  checkedAt: string;
  mode?: BackendMode; // v0.3: which stack the backend is probing
  findings: Finding[];
}

export interface Scenario {
  id: string;
  name: string;
  description: string;
  targets: string[];
  expectedRootCause?: string; // link or component id StackLab should blame
}

export type RunStatus = "running" | "passed" | "failed" | "stopped";

export interface TimelineEvent {
  at: string;
  event: string;
  detail: string;
}

export interface Run {
  runId: string;
  scenarioId: string;
  status: RunStatus;
  startedAt: string;
  finishedAt?: string;
  timeline: TimelineEvent[];
  findings: Finding[];
}

export type RequestStatus = "ok" | "error" | "timeout";

export interface CapturedRequest {
  id: string;
  at: string;
  linkId: string;
  protocol: Protocol;
  method: string;
  request: unknown;
  response: unknown;
  status: RequestStatus;
  durationMs: number;
  error: string | null;
  runId?: string;
}

export interface RequestQuery {
  componentId?: string;
  linkId?: string;
  runId?: string;
  limit?: number;
}

export type StackEvent =
  | { type: "component.updated"; data: Component }
  | { type: "link.updated"; data: Link }
  | { type: "request.captured"; data: CapturedRequest }
  | { type: "run.updated"; data: Run }
  | { type: "finding.added"; data: Finding }
  | { type: "findings.updated"; data: Finding[] };

export type ReportFormat = "json" | "md";

export interface StackLabApi {
  readonly mode: "mock" | "live";
  getTopology(): Promise<Topology>;
  getDiagnostics(): Promise<Diagnostics>;
  getScenarios(): Promise<Scenario[]>;
  runScenario(id: string, durationSec?: number): Promise<{ runId: string; status: RunStatus }>;
  stopRun(runId: string): Promise<{ runId: string; status: RunStatus }>;
  getRun(runId: string): Promise<Run>;
  getRequests(q?: RequestQuery): Promise<CapturedRequest[]>;
  getReport(runId: string, format: ReportFormat): Promise<string>;
  subscribe(handler: (e: StackEvent) => void): () => void;
}
