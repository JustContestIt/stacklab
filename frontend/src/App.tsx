import { useState } from "react";
import { useStackLab } from "./hooks/useStackLab";
import { StackGraph, type Selection } from "./components/StackGraph";
import { Details, Findings, Scenarios } from "./components/SidePanel";
import { Inspector } from "./components/Inspector";
import { ReportModal } from "./components/ReportModal";

const DEMO_SCENARIO = "zaino-zebra-cut";

export default function App() {
  const s = useStackLab();
  const [selection, setSelection] = useState<Selection>(null);

  const issues = s.components.filter((c) => c.health !== "healthy").length + s.links.filter((l) => l.health !== "healthy").length;
  const root = s.findings.find((f) => f.isRootCause);
  const tip = Math.max(0, ...s.components.map((c) => c.metrics.tipHeight ?? 0));
  const network = s.components.find((c) => c.kind === "zebra")?.network ?? "—";
  const running = s.runs.find((r) => r.status === "running");
  const badge =
    s.api.mode === "mock"
      ? { cls: "mock", label: "SIMULATED STACK", title: "Simulated stack running in your browser" }
      : s.backendMode === "live-regtest"
        ? { cls: "live", label: "LIVE REGTEST", title: "Backend probing a Docker regtest stack" }
        : s.backendMode === "demo"
          ? { cls: "mock", label: "BACKEND · DEMO DATA", title: "StackLab backend serving simulated data" }
          : { cls: "live", label: "BACKEND", title: "Connected to StackLab backend" };

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <span className="logo">◆</span>
          <span className="brand-name">StackLab</span>
          <span className="brand-sub">Zcash integration testing workspace</span>
        </div>
        <div className="top-mid">
          <span className={`overall ${issues ? (root ? "bad" : "warn") : "good"}`}>
            {issues ? (root ? `Root cause: ${root.title}` : `${issues} issue${issues > 1 ? "s" : ""}`) : "All systems healthy"}
          </span>
        </div>
        <div className="top-right">
          <span className="tag">network: {network}</span>
          <span className="tag mono">tip {tip || "—"}</span>
          <span className={`tag mode-${badge.cls}`} title={badge.title}>
            {badge.label}
          </span>
          <button
            className="btn primary"
            disabled={!!running}
            onClick={() => {
              setSelection(null);
              s.runScenario(DEMO_SCENARIO);
            }}
          >
            {running ? "Scenario running…" : "▶ Run demo"}
          </button>
        </div>
      </header>

      {s.error && <div className="banner-error">{s.error}</div>}

      <main className="grid">
        <div className="graph-wrap">
          {s.connected ? (
            <StackGraph components={s.components} links={s.links} findings={s.findings} selection={selection} onSelect={setSelection} />
          ) : (
            <div className="loading">Connecting to stack…</div>
          )}
          <div className="graph-hint">
            Arrows point from client to the service it calls. Click a component or link to filter requests.
          </div>
        </div>
        <aside className="side">
          <Findings findings={s.findings} onSelect={setSelection} />
          <Scenarios scenarios={s.scenarios} runs={s.runs} onRun={s.runScenario} onStop={s.stopRun} onReport={s.openReport} />
          <Details selection={selection} components={s.components} links={s.links} />
        </aside>
        <section className="bottom">
          <Inspector requests={s.requests} selection={selection} onClearSelection={() => setSelection(null)} />
        </section>
      </main>
      {s.report && <ReportModal report={s.report} onFormat={(f) => s.openReport(s.report!.runId, f)} onClose={s.closeReport} />}
    </div>
  );
}
