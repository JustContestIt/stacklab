import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createApi } from "../api";
import type { BackendMode, CapturedRequest, Component, Finding, Link, Run, Scenario, StackLabApi } from "../api";

const MAX_REQUESTS = 400;

export interface StackState {
  api: StackLabApi;
  connected: boolean;
  backendMode: BackendMode | null;
  error: string | null;
  components: Component[];
  links: Link[];
  findings: Finding[];
  scenarios: Scenario[];
  requests: CapturedRequest[];
  runs: Run[]; // newest first
  runScenario: (id: string) => Promise<void>;
  stopRun: (runId: string) => Promise<void>;
  report: { runId: string; format: "md" | "json"; text: string } | null;
  openReport: (runId: string, format: "md" | "json") => Promise<void>;
  closeReport: () => void;
}

export function downloadText(name: string, text: string, type: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function useStackLab(): StackState {
  const api = useMemo(() => createApi(), []);
  const [connected, setConnected] = useState(false);
  const [backendMode, setBackendMode] = useState<BackendMode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [components, setComponents] = useState<Component[]>([]);
  const [links, setLinks] = useState<Link[]>([]);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [requests, setRequests] = useState<CapturedRequest[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [report, setReport] = useState<StackState["report"]>(null);
  const pending = useRef<CapturedRequest[]>([]);

  useEffect(() => {
    let alive = true;
    Promise.all([api.getDiagnostics(), api.getScenarios(), api.getRequests({ limit: 100 })])
      .then(([d, s, r]) => {
        if (!alive) return;
        setComponents(d.components);
        setLinks(d.links);
        setFindings(d.findings);
        setBackendMode(d.mode ?? null);
        setScenarios(s);
        setRequests(r);
        setConnected(true);
      })
      .catch((e: unknown) => alive && setError(String(e)));

    const upsert = <T extends { id: string }>(xs: T[], x: T) => {
      const i = xs.findIndex((y) => y.id === x.id);
      if (i < 0) return [...xs, x];
      const copy = xs.slice();
      copy[i] = x;
      return copy;
    };

    const unsub = api.subscribe((e) => {
      switch (e.type) {
        case "component.updated":
          setComponents((xs) => upsert(xs, e.data));
          break;
        case "link.updated":
          setLinks((xs) => upsert(xs, e.data));
          break;
        case "findings.updated":
          setFindings(e.data);
          break;
        case "finding.added":
          setFindings((xs) => [...xs, e.data]);
          break;
        case "request.captured":
          pending.current.push(e.data);
          break;
        case "run.updated":
          setRuns((xs) => {
            const rest = xs.filter((r) => r.runId !== e.data.runId);
            return [e.data, ...rest];
          });
          break;
      }
    });

    // batch request events so a busy stack doesn't re-render per call
    const flush = setInterval(() => {
      if (!pending.current.length) return;
      const batch = pending.current;
      pending.current = [];
      setRequests((xs) => [...xs, ...batch].slice(-MAX_REQUESTS));
    }, 300);

    return () => {
      alive = false;
      unsub();
      clearInterval(flush);
    };
  }, [api]);

  const runScenario = useCallback(
    async (id: string) => {
      try {
        await api.runScenario(id, 15);
      } catch (e) {
        setError(String(e));
      }
    },
    [api],
  );

  const stopRun = useCallback(
    async (runId: string) => {
      try {
        await api.stopRun(runId);
      } catch (e) {
        setError(String(e));
      }
    },
    [api],
  );

  const openReport = useCallback(
    async (runId: string, format: "md" | "json") => {
      try {
        setReport({ runId, format, text: await api.getReport(runId, format) });
      } catch (e) {
        setError(String(e));
      }
    },
    [api],
  );
  const closeReport = useCallback(() => setReport(null), []);

  return { api, connected, backendMode, error, components, links, findings, scenarios, requests, runs, runScenario, stopRun, report, openReport, closeReport };
}
