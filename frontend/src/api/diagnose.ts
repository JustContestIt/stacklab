import type { Component, Finding, Health, Link } from "./types";

/**
 * Root-cause analysis over the dependency graph.
 *
 * A component depends on its outgoing links; a link depends on its target component.
 * Every unhealthy component or link is a "problem". A problem is the root cause when
 * none of its transitive dependencies is also a problem. Two refinements:
 *  - a handshake/config mismatch on a link blames the client (link.from), not the link;
 *  - if every incoming link of a component (2+) is unhealthy, the component is blamed.
 */

const bad = (h: Health) => h === "degraded" || h === "down";

export function diagnose(components: Component[], links: Link[]): Finding[] {
  const byId = new Map(components.map((c) => [c.id, c]));
  const name = (id: string) => byId.get(id)?.name ?? id;

  // Problem set. Config mismatches turn into a problem on the client component.
  const problems = new Set<string>();
  const configBlame = new Map<string, Link>();
  for (const c of components) if (bad(c.health)) problems.add(c.id);
  for (const l of links) {
    if (!bad(l.health)) continue;
    if (l.error && /mismatch/i.test(l.error)) {
      configBlame.set(l.from, l);
      problems.add(l.from);
    } else problems.add(l.id);
  }

  // Collapse: all incoming links of a component are bad -> blame the component.
  const collapsed = new Map<string, Link[]>();
  for (const c of components) {
    const incoming = links.filter((l) => l.to === c.id);
    if (incoming.length >= 2 && incoming.every((l) => problems.has(l.id))) {
      collapsed.set(c.id, incoming);
      problems.add(c.id);
    }
  }

  const deps = (id: string): string[] => {
    const link = links.find((l) => l.id === id);
    if (link) return [link.to];
    return links.filter((l) => l.from === id).map((l) => l.id);
  };

  const dependsOnProblem = (id: string): boolean => {
    const seen = new Set<string>();
    const stack = [...deps(id)];
    while (stack.length) {
      const d = stack.pop()!;
      if (seen.has(d)) continue;
      seen.add(d);
      if (problems.has(d)) return true;
      stack.push(...deps(d));
    }
    return false;
  };

  // Who is affected by a given root (reverse dependencies).
  const affectedBy = (root: string): string[] => {
    const out: string[] = [];
    for (const c of components) {
      if (c.id === root || !problems.has(c.id)) continue;
      const seen = new Set<string>();
      const stack = [...deps(c.id)];
      while (stack.length) {
        const d = stack.pop()!;
        if (seen.has(d)) continue;
        seen.add(d);
        if (d === root) {
          out.push(c.name);
          break;
        }
        stack.push(...deps(d));
      }
    }
    return out;
  };

  const findings: Finding[] = [];

  for (const id of problems) {
    if (configBlame.has(id)) continue; // reported below
    const link = links.find((l) => l.id === id);
    const collapsedLinks = collapsed.get(id);
    if (link && collapsed.has(link.to)) continue; // reported on the component instead
    const isRoot = !dependsOnProblem(id);
    const affected = isRoot ? affectedBy(id) : [];
    const tail = affected.length ? ` Affected downstream: ${affected.join(", ")}.` : "";

    if (link) {
      findings.push({
        severity: link.health === "down" ? "error" : "warning",
        linkId: link.id,
        title:
          link.health === "down"
            ? `${name(link.from)} ↔ ${name(link.to)} link down`
            : `${name(link.from)} → ${name(link.to)} slow (${link.latencyMs ?? "?"} ms)`,
        detail: (link.error ?? `${link.protocol} calls are failing or slow.`) + tail,
        isRootCause: isRoot,
      });
    } else {
      const c = byId.get(id)!;
      findings.push({
        severity: c.health === "down" ? "error" : "warning",
        componentId: c.id,
        title: collapsedLinks
          ? `${c.name} responding slowly to all clients`
          : `${c.name} ${c.health}`,
        detail: collapsedLinks
          ? `Every client of ${c.name} (${collapsedLinks.map((l) => name(l.from)).join(", ")}) sees high latency, so the problem is in ${c.name}, not in the network.${tail}`
          : (c.status ?? "Unhealthy.") + tail,
        isRootCause: isRoot,
      });
    }
  }

  for (const [compId, link] of configBlame) {
    const c = byId.get(compId);
    const affected = affectedBy(compId);
    findings.push({
      severity: "error",
      componentId: compId,
      linkId: link.id,
      title: `${c?.name ?? compId} configuration mismatch`,
      detail: `${link.error}. The link itself is up; fix ${c?.name ?? compId}'s config.${affected.length ? ` Affected downstream: ${affected.join(", ")}.` : ""}`,
      isRootCause: true,
    });
  }

  return findings.sort((a, b) => Number(b.isRootCause) - Number(a.isRootCause));
}
