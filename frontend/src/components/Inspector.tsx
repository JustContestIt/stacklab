import { useMemo, useState } from "react";
import type { CapturedRequest } from "../api";
import type { Selection } from "./StackGraph";
import { Json, time } from "./bits";

export function Inspector({ requests, selection, onClearSelection }: { requests: CapturedRequest[]; selection: Selection; onClearSelection: () => void }) {
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [paused, setPaused] = useState<CapturedRequest[] | null>(null);
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);

  const source = paused ?? requests;
  const rows = useMemo(() => {
    let r = source;
    if (selection?.type === "link") r = r.filter((q) => q.linkId === selection.id);
    if (selection?.type === "component") r = r.filter((q) => q.linkId.split("->").includes(selection.id));
    if (errorsOnly) r = r.filter((q) => q.status !== "ok");
    if (query) r = r.filter((q) => q.method.toLowerCase().includes(query.toLowerCase()));
    return r.slice(-200).reverse();
  }, [source, selection, errorsOnly, query]);

  const open = rows.find((r) => r.id === openId) ?? source.find((r) => r.id === openId) ?? null;
  const errCount = source.filter((q) => q.status !== "ok").length;

  return (
    <div className="inspector">
      <div className="insp-bar">
        <b>Request inspector</b>
        {selection && (
          <button className="chip" onClick={onClearSelection} title="Clear filter">
            {selection.id} ✕
          </button>
        )}
        <input placeholder="Filter by method…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <label className="toggle">
          <input type="checkbox" checked={errorsOnly} onChange={(e) => setErrorsOnly(e.target.checked)} />
          Errors only <span className="count">{errCount}</span>
        </label>
        <button className="btn small" onClick={() => setPaused(paused ? null : requests)}>
          {paused ? "▶ Resume" : "❚❚ Pause"}
        </button>
      </div>
      <div className="insp-body">
        <div className="insp-table">
          <table>
            <thead>
              <tr>
                <th>Time</th>
                <th>Link</th>
                <th>Proto</th>
                <th>Method</th>
                <th>Status</th>
                <th className="num">ms</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={`st-${r.status} ${openId === r.id ? "open" : ""}`} onClick={() => setOpenId(r.id)}>
                  <td className="mono">{time(r.at)}</td>
                  <td className="mono">{r.linkId}</td>
                  <td>{r.protocol === "grpc" ? "gRPC" : "RPC"}</td>
                  <td className="mono method">{r.method.split("/").pop()}</td>
                  <td>
                    <span className={`pill st-${r.status}`}>{r.status}</span>
                  </td>
                  <td className="mono num">{r.durationMs}</td>
                </tr>
              ))}
              {!rows.length && (
                <tr>
                  <td colSpan={6} className="muted empty">
                    No requests match.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="insp-detail">
          {open ? (
            <>
              <div className="detail-head">
                <span className="mono">{open.method}</span>
                <span className={`pill st-${open.status}`}>{open.status}</span>
                <span className="muted mono">
                  {open.linkId} · {open.durationMs} ms
                </span>
              </div>
              {open.error && <div className="detail-error">{open.error}</div>}
              <div className="detail-cols">
                <div>
                  <div className="sub-title">Request</div>
                  <Json value={open.request} />
                </div>
                <div>
                  <div className="sub-title">Response</div>
                  <Json value={open.response} />
                </div>
              </div>
            </>
          ) : (
            <div className="muted empty">Select a request to see its payload.</div>
          )}
        </div>
      </div>
    </div>
  );
}
