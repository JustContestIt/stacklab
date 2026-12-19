import type { ComponentKind, Health } from "../api";

export function HealthDot({ health }: { health: Health }) {
  return <span className={`dot h-${health}`} aria-label={health} />;
}

const KIND_LABEL: Record<ComponentKind, string> = { zebra: "ZB", zaino: "ZN", zallet: "ZL", app: "APP", proxy: "PX" };

export function KindBadge({ kind }: { kind: ComponentKind }) {
  return <span className={`kind kind-${kind}`}>{KIND_LABEL[kind]}</span>;
}

export function time(iso: string) {
  return iso.slice(11, 19);
}

export function Json({ value }: { value: unknown }) {
  return <pre className="json">{value === null || value === undefined ? "—" : JSON.stringify(value, null, 2)}</pre>;
}
