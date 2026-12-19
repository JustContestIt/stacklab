import type { CapturedRequest, Component, Link, Run, Scenario } from "./types";

// Privacy-aware: strip things that identify users or funds before a report leaves the machine.
const PATTERNS: [RegExp, string][] = [
  [/\bu1[02-9ac-hj-np-z]{20,}\b/g, "<redacted:unified-address>"],
  [/\bzs1[02-9ac-hj-np-z]{20,}\b/g, "<redacted:sapling-address>"],
  [/\butest1[02-9ac-hj-np-z]{20,}\b/g, "<redacted:unified-address>"],
  [/\buregtest1[02-9ac-hj-np-z]{20,}\b/g, "<redacted:unified-address>"],
  [/\bt[1m3][1-9A-HJ-NP-Za-km-z]{30,35}\b/g, "<redacted:transparent-address>"],
  [/\buview1[02-9ac-hj-np-z]{20,}\b/g, "<redacted:viewing-key>"],
  [/\b(txid|tx_hash)"\s*:\s*"[0-9a-f]{64}"/gi, '$1": "<redacted:txid>"'],
];

export function redact(text: string): string {
  return PATTERNS.reduce((t, [re, rep]) => t.replace(re, rep), text);
}

export interface ReportInput {
  run: Run;
  scenario?: Scenario;
  components: Component[];
  links: Link[];
  requests: CapturedRequest[];
}

function detectionSeconds(run: Run): number | null {
  const start = run.timeline.find((e) => e.event === "fault_injected");
  const det = run.timeline.find((e) => e.event === "root_cause_identified");
  if (!start || !det) return null;
  return (Date.parse(det.at) - Date.parse(start.at)) / 1000;
}

export function buildReportJson(r: ReportInput): string {
  const failing = r.requests.filter((q) => q.status !== "ok").slice(0, 20);
  const doc = {
    stacklabReport: "v0.1",
    generatedAt: new Date().toISOString(),
    run: {
      id: r.run.runId,
      scenario: r.scenario ?? { id: r.run.scenarioId },
      status: r.run.status,
      startedAt: r.run.startedAt,
      finishedAt: r.run.finishedAt,
      timeToDetectSec: detectionSeconds(r.run),
    },
    environment: r.components.map((c) => ({
      id: c.id,
      kind: c.kind,
      version: c.version,
      network: c.network,
    })),
    links: r.links.map((l) => ({ id: l.id, protocol: l.protocol })),
    timeline: r.run.timeline,
    findings: r.run.findings,
    failingRequests: failing,
    reproduce: {
      command: `stacklab run ${r.run.scenarioId}`,
      note: "Run against the same component versions listed in environment.",
    },
  };
  return redact(JSON.stringify(doc, null, 2));
}

export function buildReportMd(r: ReportInput): string {
  const t = detectionSeconds(r.run);
  const root = r.run.findings.filter((f) => f.isRootCause);
  const failing = r.requests.filter((q) => q.status !== "ok").slice(0, 5);
  const lines = [
    `# StackLab diagnostic report`,
    ``,
    `**Scenario:** ${r.scenario?.name ?? r.run.scenarioId}  `,
    `**Run:** \`${r.run.runId}\` · **Status:** ${r.run.status.toUpperCase()}  `,
    `**Started:** ${r.run.startedAt}${r.run.finishedAt ? ` · **Finished:** ${r.run.finishedAt}` : ""}  `,
    t !== null ? `**Time to root cause:** ${t.toFixed(1)} s` : "",
    ``,
    `## Root cause`,
    ...(root.length
      ? root.map((f) => `- **${f.title}**: ${f.detail}`)
      : ["- Not identified during this run."]),
    ``,
    `## Environment`,
    `| Component | Kind | Version | Network |`,
    `|---|---|---|---|`,
    ...r.components.map((c) => `| ${c.name} | ${c.kind} | ${c.version ?? "?"} | ${c.network ?? "?"} |`),
    ``,
    `## Timeline`,
    ...r.run.timeline.map((e) => `- \`${e.at.slice(11, 19)}\` **${e.event}**: ${e.detail}`),
    ``,
    `## All findings`,
    ...r.run.findings.map(
      (f) => `- [${f.severity}] ${f.title}${f.isRootCause ? " _(root cause)_" : ""}: ${f.detail}`,
    ),
    ``,
    `## Sample failing requests`,
    ...(failing.length
      ? failing.flatMap((q) => [
          `### ${q.linkId} · ${q.method} · ${q.status} (${q.durationMs} ms)`,
          "```json",
          JSON.stringify({ request: q.request, error: q.error }, null, 2),
          "```",
        ])
      : ["None captured."]),
    ``,
    `## Reproduce`,
    "```",
    `stacklab run ${r.run.scenarioId}`,
    "```",
    ``,
    `_Addresses, viewing keys and txids are redacted._`,
  ];
  return redact(lines.filter((l) => l !== undefined).join("\n"));
}
