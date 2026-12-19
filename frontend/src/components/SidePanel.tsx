import type { Component, Finding, Link, Run, Scenario } from "../api";
import type { Selection } from "./StackGraph";
import { HealthDot, KindBadge, time } from "./bits";

const EVENT_LABEL: Record<string, string> = {
  started: "Started",
  fault_injected: "Fault injected",
  root_cause_identified: "Root cause identified",
  fault_removed: "Fault removed",
  recovered: "Recovered",
  not_recovered: "Not recovered",
  finished: "Finished",
};

export function Findings({ findings, onSelect }: { findings: Finding[]; onSelect: (s: Selection) => void }) {
  if (!findings.length)
    return (
      <section className="card ok-card">
        <div className="card-title">Diagnosis</div>
        <p className="muted">All components reachable, in sync and on the same network.</p>
      </section>
    );
  const [roots, rest] = [findings.filter((f) => f.isRootCause), findings.filter((f) => !f.isRootCause)];
  const sel = (f: Finding): Selection =>
    f.componentId ? { type: "component", id: f.componentId } : f.linkId ? { type: "link", id: f.linkId } : null;
  return (
    <section className="card">
      <div className="card-title">Diagnosis</div>
      {roots.map((f, i) => (
        <button key={i} className="finding root" onClick={() => onSelect(sel(f))}>
          <div className="finding-kicker">Root cause</div>
          <div className="finding-title">{f.title}</div>
          <div className="finding-detail">{f.detail}</div>
        </button>
      ))}
      {rest.length > 0 && <div className="sub-title">Symptoms ({rest.length})</div>}
      {rest.map((f, i) => (
        <button key={i} className={`finding sym sev-${f.severity}`} onClick={() => onSelect(sel(f))}>
          <div className="finding-title">{f.title}</div>
          <div className="finding-detail">{f.detail}</div>
        </button>
      ))}
    </section>
  );
}

export function Scenarios(props: {
  scenarios: Scenario[];
  runs: Run[];
  onRun: (id: string) => void;
  onStop: (runId: string) => void;
  onReport: (runId: string, f: "md" | "json") => void;
}) {
  const { scenarios, runs, onRun, onStop, onReport } = props;
  const active = runs.find((r) => r.status === "running");
  const latest = runs[0];
  return (
    <section className="card">
      <div className="card-title">Scenarios</div>
      <ul className="scenarios">
        {scenarios.map((s) => {
          const running = active?.scenarioId === s.id;
          return (
            <li key={s.id} className={running ? "running" : ""}>
              <div>
                <div className="sc-name">{s.name}</div>
                <div className="sc-desc">{s.description}</div>
              </div>
              {running ? (
                <button className="btn danger" onClick={() => onStop(active!.runId)}>
                  Stop
                </button>
              ) : (
                <button className="btn" disabled={!!active} onClick={() => onRun(s.id)}>
                  Run
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {latest && (
        <div className="run">
          <div className="run-head">
            <span className={`run-status rs-${latest.status}`}>{latest.status}</span>
            <span className="mono muted">{latest.runId}</span>
          </div>
          <ol className="timeline">
            {latest.timeline.map((e, i) => (
              <li key={i} className={`ev-${e.event}`}>
                <span className="mono muted">{time(e.at)}</span>
                <span>
                  <b>{EVENT_LABEL[e.event] ?? e.event}</b> {e.detail}
                </span>
              </li>
            ))}
            {latest.status === "running" && (
              <li className="ev-pending">
                <span className="mono muted">…</span>
                <span className="muted">running</span>
              </li>
            )}
          </ol>
          {latest.status !== "running" && (
            <div className="run-actions">
              <button className="btn primary" onClick={() => onReport(latest.runId, "md")}>
                Export report (.md)
              </button>
              <button className="btn" onClick={() => onReport(latest.runId, "json")}>
                .json
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export function Details({ selection, components, links }: { selection: Selection; components: Component[]; links: Link[] }) {
  if (!selection) return null;
  if (selection.type === "component") {
    const c = components.find((x) => x.id === selection.id);
    if (!c) return null;
    return (
      <section className="card">
        <div className="card-title">
          <KindBadge kind={c.kind} /> {c.name}
        </div>
        <dl className="kv">
          <dt>Health</dt>
          <dd>
            <HealthDot health={c.health} /> {c.health}
          </dd>
          <dt>Status</dt>
          <dd>{c.status ?? "—"}</dd>
          <dt>Version</dt>
          <dd className="mono">{c.version ?? "—"}</dd>
          <dt>Network</dt>
          <dd>{c.network ?? "—"}</dd>
          <dt>Endpoint</dt>
          <dd className="mono">{c.endpoint}</dd>
          {c.metrics.syncHeight !== undefined && (
            <>
              <dt>Sync / tip</dt>
              <dd className="mono">
                {c.metrics.syncHeight} / {c.metrics.tipHeight ?? "?"}
              </dd>
            </>
          )}
          {c.metrics.peers !== undefined && (
            <>
              <dt>Peers</dt>
              <dd>{c.metrics.peers}</dd>
            </>
          )}
          <dt>Checked</dt>
          <dd className="mono">{time(c.lastCheckedAt)}</dd>
        </dl>
      </section>
    );
  }
  const l = links.find((x) => x.id === selection.id);
  if (!l) return null;
  return (
    <section className="card">
      <div className="card-title">Link {l.id}</div>
      <dl className="kv">
        <dt>Health</dt>
        <dd>
          <HealthDot health={l.health} /> {l.health}
        </dd>
        <dt>Protocol</dt>
        <dd>{l.protocol}</dd>
        <dt>Latency</dt>
        <dd className="mono">{l.latencyMs !== undefined ? `${l.latencyMs} ms` : "—"}</dd>
        <dt>Error</dt>
        <dd className="mono">{l.error ?? "—"}</dd>
      </dl>
    </section>
  );
}
