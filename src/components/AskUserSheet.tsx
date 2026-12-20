import { useState } from "react";

export interface UserQuestion {
  question: string;
  options?: string[];
}

/** Bottom sheet for the agent's `ask_user` tool. */
export default function AskUserSheet({
  request,
  onSubmit,
}: {
  request: UserQuestion | null;
  onSubmit: (answer: string) => void;
}) {
  const [answer, setAnswer] = useState("");

  if (!request) return null;
  const submit = (value: string) => {
    const text = value.trim();
    if (!text) return;
    setAnswer("");
    onSubmit(text);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/55 backdrop-blur-[2px]">
      <div className="sheet-up safe-bottom w-full rounded-t-3xl border-t border-line-strong bg-elevated p-4">
        <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-faint">
          The agent asks
        </p>
        <p className="mt-1 text-[15px] leading-5 text-ink">{request.question}</p>
        {request.options && request.options.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {request.options.map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => submit(option)}
                className="rounded-full border border-line bg-panel px-3 py-1.5 text-[12px] text-secondary transition hover:bg-active"
              >
                {option}
              </button>
            ))}
          </div>
        )}
        <div className="mt-3 flex items-center gap-2">
          <input
            value={answer}
            onChange={(event) => setAnswer(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") submit(answer);
            }}
            placeholder="Type an answer…"
            autoFocus
            className="h-11 min-w-0 flex-1 rounded-xl bg-panel px-3 text-[13px] text-ink outline-none placeholder:text-faint"
          />
          <button
            type="button"
            disabled={!answer.trim()}
            onClick={() => submit(answer)}
            className="h-11 rounded-xl bg-accent px-4 text-[13px] font-medium text-on-accent disabled:opacity-40"
          >
            Send
          </button>
        </div>
      </div>
    </div>
  );
}
