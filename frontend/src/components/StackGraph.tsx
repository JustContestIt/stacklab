import { useMemo, useState } from "react";
import {
  Background,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  Handle,
  Position,
  ReactFlow,
  getBezierPath,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { Component, Finding, Link } from "../api";
import { HealthDot, KindBadge } from "./bits";

export type Selection = { type: "component"; id: string } | { type: "link"; id: string } | null;

type CompNode = Node<{ c: Component; root: boolean; selected: boolean }, "component">;
type LinkEdge = Edge<{ l: Link; root: boolean }, "link">;

const COLUMN: Record<string, number> = { zebra: 0, zaino: 1, zallet: 1, proxy: 1, app: 2 };
const FIXED: Record<string, { x: number; y: number }> = {
  zebra: { x: 0, y: 150 },
  zaino: { x: 420, y: 30 },
  zallet: { x: 420, y: 270 },
  "light-wallet": { x: 840, y: 30 },
  merchant: { x: 840, y: 270 },
};

function layout(components: Component[]) {
  const rows: Record<number, number> = {};
  return Object.fromEntries(
    components.map((c) => {
      if (FIXED[c.id]) return [c.id, FIXED[c.id]];
      const col = COLUMN[c.kind] ?? 2;
      const row = (rows[col] = (rows[col] ?? -1) + 1);
      return [c.id, { x: col * 420, y: row * 240 }];
    }),
  );
}

function ComponentNodeView({ data }: NodeProps<CompNode>) {
  const { c, root } = data;
  const m = c.metrics;
  const lag = m.tipHeight !== undefined && m.syncHeight !== undefined ? m.tipHeight - m.syncHeight : 0;
  return (
    <div className={`cnode h-${c.health} ${root ? "is-root" : ""} ${data.selected ? "is-selected" : ""}`}>
      {root && <div className="root-tag">ROOT CAUSE</div>}
      <Handle type="target" position={Position.Right} />
      <Handle type="source" position={Position.Left} />
      <div className="cnode-head">
        <KindBadge kind={c.kind} />
        <div>
          <div className="cnode-name">{c.name}</div>
          <div className="cnode-ver">{c.version ?? c.endpoint}</div>
        </div>
      </div>
      <div className="cnode-status">
        <HealthDot health={c.health} />
        <span>{c.status ?? c.health}</span>
      </div>
      <div className="cnode-metrics">
        {m.syncHeight !== undefined && (
          <span title="sync height / network tip">
            ⛓ {m.syncHeight}
            {lag > 0 && <em className="lag"> −{lag}</em>}
          </span>
        )}
        {m.latencyMs !== undefined && <span title="probe latency">⏱ {m.latencyMs} ms</span>}
        {c.network && <span className={c.network !== "regtest" ? "warn" : ""}>{c.network}</span>}
      </div>
    </div>
  );
}

function LinkEdgeView(props: EdgeProps<LinkEdge>) {
  const { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, selected } = props;
  const [path, lx, ly] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  const l = data!.l;
  return (
    <>
      <BaseEdge path={path} className={`edge h-${l.health} ${selected ? "is-selected" : ""}`} />
      {l.health !== "down" && <path d={path} className={`edge-flow h-${l.health}`} />}
      <EdgeLabelRenderer>
        <div
          className={`edge-label h-${l.health} ${data!.root ? "is-root" : ""}`}
          style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}
        >
          {data!.root && <b>ROOT CAUSE · </b>}
          {l.protocol}
          {l.health === "down" ? " · DOWN" : l.latencyMs !== undefined ? ` · ${l.latencyMs} ms` : ""}
        </div>
      </EdgeLabelRenderer>
    </>
  );
}

const nodeTypes = { component: ComponentNodeView };
const edgeTypes = { link: LinkEdgeView };

export function StackGraph(props: {
  components: Component[];
  links: Link[];
  findings: Finding[];
  selection: Selection;
  onSelect: (s: Selection) => void;
}) {
  const { components, links, findings, selection, onSelect } = props;
  const idsKey = components.map((c) => c.id).join();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- relayout only when the set of components changes
  const pos = useMemo(() => layout(components), [idsKey]);
  const rootComp = new Set(findings.filter((f) => f.isRootCause && f.componentId).map((f) => f.componentId));
  const rootLink = new Set(findings.filter((f) => f.isRootCause && f.linkId && !f.componentId).map((f) => f.linkId));

  // React Flow measures controlled nodes once. Preserve these dimensions
  // when a probe update replaces the node data.
  const [measured, setMeasured] = useState<Record<string, CompNode["measured"]>>({});
  const nodes: CompNode[] = components.map((c) => ({
    id: c.id,
    type: "component",
    position: pos[c.id],
    measured: measured[c.id],
    data: { c, root: rootComp.has(c.id), selected: selection?.type === "component" && selection.id === c.id },
    draggable: false,
  }));
  const edges: LinkEdge[] = links.map((l) => ({
    id: l.id,
    source: l.from,
    target: l.to,
    type: "link",
    data: { l, root: rootLink.has(l.id) },
    selected: selection?.type === "link" && selection.id === l.id,
  }));

  return (
    <ReactFlow
      nodes={nodes}
      onNodesChange={(changes) => {
        setMeasured((previous) => {
          let next = previous;
          for (const change of changes) {
            if (change.type !== "dimensions" || !change.dimensions) continue;
            const current = previous[change.id];
            const { width, height } = change.dimensions;
            if (current?.width === width && current?.height === height) continue;
            if (next === previous) next = { ...previous };
            next[change.id] = { width, height };
          }
          return next;
        });
      }}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      fitView
      fitViewOptions={{ padding: 0.18, maxZoom: 1 }}
      minZoom={0.4}
      maxZoom={1.6}
      forceColorMode="dark"
      proOptions={{ hideAttribution: true }}
      nodesConnectable={false}
      onNodeClick={(_, n) => onSelect({ type: "component", id: n.id })}
      onEdgeClick={(_, e) => onSelect({ type: "link", id: e.id })}
      onPaneClick={() => onSelect(null)}
    >
      <Background gap={24} size={1} color="#2a2f3a" />
      <Controls showInteractive={false} position="bottom-left" />
    </ReactFlow>
  );
}
