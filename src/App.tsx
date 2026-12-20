import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { runAgent, uid } from "./agent";
import { loadSettings, saveSettings } from "./store";
import { TOOL_SPECS, executeTool } from "./tools/registry";
import type { ChatMessage, ProviderSettings, ToolCall } from "./types";
import ApprovalSheet from "./components/ApprovalSheet";
import AskUserSheet, { type UserQuestion } from "./components/AskUserSheet";
import SettingsSheet from "./components/SettingsSheet";

const SUGGESTIONS = [
  "What can you do on this phone?",
  "Summarize what's on my clipboard",
  "Where am I right now?",
  "Save a note: buy oat milk",
];

const markdownComponents = {
  p: ({ children }: { children?: React.ReactNode }) => (
    <p className="my-1.5 first:mt-0 last:mb-0">{children}</p>
  ),
  a: ({ href, children }: { href?: string; children?: React.ReactNode }) => (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="text-accent underline underline-offset-2"
    >
      {children}
    </a>
  ),
  code: ({ className, children }: { className?: string; children?: React.ReactNode }) =>
    className ? (
      <code className="font-mono text-[11.5px]">{children}</code>
    ) : (
      <code className="rounded bg-panel px-1 py-0.5 font-mono text-[0.85em] text-ink">
        {children}
      </code>
    ),
  pre: ({ children }: { children?: React.ReactNode }) => (
    <pre className="my-2 overflow-x-auto rounded-xl bg-panel p-2.5">{children}</pre>
  ),
  ul: ({ children }: { children?: React.ReactNode }) => (
    <ul className="my-1.5 list-disc space-y-0.5 pl-5">{children}</ul>
  ),
  ol: ({ children }: { children?: React.ReactNode }) => (
    <ol className="my-1.5 list-decimal space-y-0.5 pl-5">{children}</ol>
  ),
  blockquote: ({ children }: { children?: React.ReactNode }) => (
    <blockquote className="my-2 border-l-2 border-line-strong bg-panel py-1 pl-3 pr-2 text-secondary">
      {children}
    </blockquote>
  ),
  h1: ({ children }: { children?: React.ReactNode }) => (
    <h1 className="mb-1.5 mt-3 text-[16px] font-semibold">{children}</h1>
  ),
  h2: ({ children }: { children?: React.ReactNode }) => (
    <h2 className="mb-1.5 mt-3 text-[14.5px] font-semibold">{children}</h2>
  ),
  h3: ({ children }: { children?: React.ReactNode }) => (
    <h3 className="mb-1 mt-2.5 text-[13.5px] font-semibold">{children}</h3>
  ),
  table: ({ children }: { children?: React.ReactNode }) => (
    <div className="my-2 overflow-x-auto rounded-lg border border-line">
      <table className="min-w-full border-collapse text-[12px]">{children}</table>
    </div>
  ),
  th: ({ children }: { children?: React.ReactNode }) => (
    <th className="border-b border-line bg-panel px-2 py-1 text-left font-medium">{children}</th>
  ),
  td: ({ children }: { children?: React.ReactNode }) => (
    <td className="border-b border-line px-2 py-1 text-secondary">{children}</td>
  ),
};

function MessageRow({ message }: { message: ChatMessage }) {
  if (message.role === "user") {
    return (
      <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-accent-soft px-3.5 py-2 text-[13px] leading-5 text-ink">
        {message.content}
      </div>
    );
  }
  if (message.role === "tool") {
    return (
      <div className="flex items-start gap-2 rounded-xl border border-line bg-panel px-2.5 py-2 text-[10.5px] leading-4">
        <span
          className={`mt-0.5 h-1.5 w-1.5 shrink-0 rounded-full ${
            message.ok ? "bg-success" : "bg-danger"
          }`}
        />
        <div className="min-w-0">
          <p className="font-medium text-secondary">
            {message.toolName?.replaceAll("_", " ") ?? "tool"}
          </p>
          <p className="line-clamp-3 whitespace-pre-wrap break-words text-faint">
            {message.content}
          </p>
        </div>
      </div>
    );
  }
  if (message.role === "assistant") {
    if (!message.content.trim() && !message.streaming) return null;
    return (
      <div className="max-w-[92%] text-[13px] leading-5 text-ink">
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
          {message.content}
        </ReactMarkdown>
        {message.streaming && (
          <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse rounded-sm bg-accent align-middle" />
        )}
      </div>
    );
  }
  return null;
}

export default function App() {
  const [settings, setSettings] = useState<ProviderSettings>(() => loadSettings());
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingApproval, setPendingApproval] = useState<ToolCall | null>(null);
  const [pendingQuestion, setPendingQuestion] = useState<UserQuestion | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const approvalRef = useRef<((allow: boolean) => void) | null>(null);
  const questionRef = useRef<((answer: string) => void) | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  /** Pending streamed text + timer so a fast SSE stream cannot re-render the
   *  whole message list on every token. */
  const streamBufferRef = useRef("");
  const streamTimerRef = useRef<number | null>(null);

  useEffect(() => {
    // Instant follow: smooth scrolling on every streamed chunk janks on mobile.
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages, busy]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
    el.style.overflowY = el.scrollHeight > 132 ? "auto" : "hidden";
  }, [input]);

  const updateSettings = (patch: Partial<ProviderSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      return next;
    });
  };

  const requestApproval = useCallback(
    (call: ToolCall) =>
      new Promise<boolean>((resolve) => {
        if (!settings.askBeforeTools) {
          resolve(true);
          return;
        }
        approvalRef.current = resolve;
        setPendingApproval(call);
      }),
    [settings.askBeforeTools],
  );

  const decideApproval = (allow: boolean) => {
    approvalRef.current?.(allow);
    approvalRef.current = null;
    setPendingApproval(null);
  };

  const askUser = useCallback(
    (question: string, options?: string[]) =>
      new Promise<string>((resolve) => {
        questionRef.current = resolve;
        setPendingQuestion({ question, options });
      }),
    [],
  );

  const answerQuestion = (answer: string) => {
    questionRef.current?.(answer);
    questionRef.current = null;
    setPendingQuestion(null);
  };

  const appendStreamingText = (delta: string) => {
    streamBufferRef.current += delta;
    if (streamTimerRef.current !== null) return;
    streamTimerRef.current = window.setTimeout(() => {
      streamTimerRef.current = null;
      const text = streamBufferRef.current;
      streamBufferRef.current = "";
      if (!text) return;
      setMessages((prev) => {
        const last = prev[prev.length - 1];
        if (last?.role === "assistant" && last.streaming) {
          return [...prev.slice(0, -1), { ...last, content: last.content + text }];
        }
        return [...prev, { id: uid("asst"), role: "assistant", content: text, streaming: true }];
      });
    }, 40);
  };

  const clearStreamBuffer = () => {
    if (streamTimerRef.current !== null) {
      window.clearTimeout(streamTimerRef.current);
      streamTimerRef.current = null;
    }
    streamBufferRef.current = "";
  };

  const send = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || busy) return;
    setInput("");
    setError(null);
    const user: ChatMessage = { id: uid("user"), role: "user", content: text };
    const history = [...messages, user];
    setMessages(history);
    setBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      await runAgent({
        settings,
        history,
        tools: TOOL_SPECS,
        signal: controller.signal,
        callbacks: {
          onText: appendStreamingText,
          onAssistantMessage: (message) => {
            clearStreamBuffer();
            setMessages((prev) => {
              const index = prev.findLastIndex((m) => m.role === "assistant" && m.streaming);
              if (index < 0) return [...prev, message];
              const next = [...prev];
              next[index] = {
                ...next[index],
                content: message.content,
                toolCalls: message.toolCalls,
                streaming: false,
              };
              return next;
            });
          },
          onToolStart: () => undefined,
          onToolEnd: (call, result) =>
            setMessages((prev) => [
              ...prev,
              {
                id: uid("tool"),
                role: "tool",
                toolName: call.name,
                content: result.output,
                ok: result.ok,
              },
            ]),
          requestApproval,
          executeTool: (call) => executeTool(call.name, call.args, { askUser }),
        },
      });
    } catch (e) {
      setError(
        controller.signal.aborted ? "Stopped." : e instanceof Error ? e.message : String(e),
      );
    } finally {
      clearStreamBuffer();
      setMessages((prev) =>
        prev.map((message) => (message.streaming ? { ...message, streaming: false } : message)),
      );
      setBusy(false);
      abortRef.current = null;
    }
  };

  const stop = () => abortRef.current?.abort();

  const newChat = () => {
    if (busy) return;
    setMessages([]);
    setError(null);
  };

  return (
    <div className="flex h-full flex-col bg-app text-ink">
      <header className="safe-top flex items-center gap-2 border-b border-line px-4 pb-2">
        <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-accent-soft text-[13px] font-semibold text-accent">
          S
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] font-medium leading-4">Struct</p>
          <p className="truncate text-[10px] text-faint">
            {settings.model || "No model selected"}
          </p>
        </div>
        <button
          type="button"
          onClick={newChat}
          disabled={busy || messages.length === 0}
          className="rounded-lg bg-panel px-2.5 py-1.5 text-[11.5px] text-secondary disabled:opacity-40"
        >
          New
        </button>
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          aria-label="Settings"
          title="Settings"
          className="flex h-8 w-8 items-center justify-center rounded-lg bg-panel text-secondary transition hover:bg-active"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M12 15.2a3.2 3.2 0 100-6.4 3.2 3.2 0 000 6.4Z"
              stroke="currentColor"
              strokeWidth="1.6"
            />
            <path
              d="M19.4 13.5a7.6 7.6 0 000-3l1.8-1.4-1.9-3.3-2.2.9a7.7 7.7 0 00-2.6-1.5L14.2 3h-3.8l-.3 2.2a7.7 7.7 0 00-2.6 1.5l-2.2-.9-1.9 3.3 1.8 1.4a7.6 7.6 0 000 3l-1.8 1.4 1.9 3.3 2.2-.9a7.7 7.7 0 002.6 1.5l.4 2.2h3.8l.3-2.2a7.7 7.7 0 002.6-1.5l2.2.9 1.9-3.3-1.9-1.4Z"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </header>

      <main className="scroll-area min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-4 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-soft text-[20px] font-semibold text-accent">
              S
            </div>
            <p className="mt-3 text-[15px] font-medium">What can I help with?</p>
            <p className="mt-1 max-w-xs text-[11.5px] leading-5 text-muted">
              I can work with your clipboard, notifications, sharing, location and notes on
              this device.
            </p>
            <div className="mt-4 grid w-full max-w-sm gap-1.5">
              {SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => void send(suggestion)}
                  className="rounded-xl border border-line bg-panel px-3 py-2.5 text-left text-[12px] text-secondary transition hover:bg-active"
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto flex max-w-2xl flex-col gap-2.5">
            {messages.map((message) => (
              <MessageRow key={message.id} message={message} />
            ))}
            {busy && (
              <div className="flex items-center gap-2 px-1 text-[11px] text-muted">
                <span className="h-3 w-3 animate-spin rounded-full border-2 border-line-strong border-t-accent" />
                Thinking…
              </div>
            )}
            {error && (
              <p className="rounded-xl border border-danger/30 bg-danger/5 px-3 py-2 text-[11px] leading-4 text-danger">
                {error}
              </p>
            )}
            <div ref={bottomRef} className="h-1" />
          </div>
        )}
      </main>

      <footer className="safe-bottom border-t border-line bg-app px-2.5 pt-2">
        <div className="mx-auto flex max-w-2xl items-end gap-1.5 rounded-2xl border border-line bg-panel p-1.5">
          <textarea
            ref={inputRef}
            rows={1}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void send();
              }
            }}
            placeholder="Message Struct…"
            className="max-h-[132px] min-h-9 flex-1 resize-none bg-transparent px-2 py-1.5 text-[13px] leading-5 text-ink outline-none placeholder:text-faint"
          />
          {busy ? (
            <button
              type="button"
              onClick={stop}
              aria-label="Stop"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-active text-ink"
            >
              <span className="h-2.5 w-2.5 rounded-[2px] bg-current" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void send()}
              disabled={!input.trim()}
              aria-label="Send"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent text-[16px] font-semibold text-on-accent disabled:opacity-30"
            >
              ↑
            </button>
          )}
        </div>
        <p className="mx-auto max-w-2xl pb-1 pt-1 text-center text-[9px] text-faint">
          Tools run on this device with your permission · verify important info
        </p>
      </footer>

      <ApprovalSheet call={pendingApproval} onDecide={decideApproval} />
      <AskUserSheet
        key={pendingQuestion?.question ?? "none"}
        request={pendingQuestion}
        onSubmit={answerQuestion}
      />
      <SettingsSheet
        open={settingsOpen}
        settings={settings}
        onChange={updateSettings}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
}
