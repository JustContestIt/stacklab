import { useEffect, useState } from "react";
import { downloadText } from "../hooks/useStackLab";

export function ReportModal(props: {
  report: { runId: string; format: "md" | "json"; text: string };
  onFormat: (f: "md" | "json") => void;
  onClose: () => void;
}) {
  const { report, onFormat, onClose } = props;
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [onClose]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(report.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked: text is selectable */
    }
  };

  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" role="dialog" aria-label="Diagnostic report" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <b>Diagnostic report</b>
          <span className="mono muted">{report.runId}</span>
          <div className="seg">
            <button className={report.format === "md" ? "on" : ""} onClick={() => onFormat("md")}>Markdown</button>
            <button className={report.format === "json" ? "on" : ""} onClick={() => onFormat("json")}>JSON</button>
          </div>
          <span className="grow" />
          <button className="btn" onClick={copy}>{copied ? "Copied" : "Copy"}</button>
          <button
            className="btn primary"
            onClick={() =>
              downloadText(`stacklab-${report.runId}.${report.format}`, report.text, report.format === "json" ? "application/json" : "text/markdown")
            }
          >
            Download
          </button>
          <button className="btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <pre className="report-text">{report.text}</pre>
        <div className="modal-foot muted">Addresses, viewing keys and txids are redacted. Attach this to an issue or CI log to reproduce the run.</div>
      </div>
    </div>
  );
}
