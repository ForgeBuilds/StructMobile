import type { ToolCall } from "../types";

/** Bottom sheet shown before a tool runs on the device. */
export default function ApprovalSheet({
  call,
  onDecide,
}: {
  call: ToolCall | null;
  onDecide: (allow: boolean) => void;
}) {
  if (!call) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-end bg-black/55 backdrop-blur-[2px]"
      onClick={() => onDecide(false)}
    >
      <div
        className="sheet-up safe-bottom w-full rounded-t-3xl border-t border-line-strong bg-elevated p-4"
        onClick={(event) => event.stopPropagation()}
      >
        <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-faint">
          Permission needed
        </p>
        <h3 className="mt-1 text-[17px] font-medium text-ink">{call.name.replaceAll("_", " ")}</h3>
        <pre className="mt-2 max-h-36 overflow-auto rounded-xl bg-panel p-2.5 font-mono text-[11px] leading-4 text-secondary">
          {JSON.stringify(call.args, null, 2)}
        </pre>
        <p className="mt-2 text-[11px] leading-4 text-muted">
          This runs on your device. Allow it only if you trust the request.
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => onDecide(false)}
            className="h-11 rounded-xl bg-panel text-[13px] font-medium text-secondary transition active:scale-[0.98]"
          >
            Deny
          </button>
          <button
            type="button"
            onClick={() => onDecide(true)}
            className="h-11 rounded-xl bg-accent text-[13px] font-medium text-on-accent transition active:scale-[0.98]"
          >
            Allow
          </button>
        </div>
      </div>
    </div>
  );
}
