import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { runAgent, uid } from "./agent";
import { loadSettings, loadSessions, saveSessions, saveSettings, type MobileSession } from "./store";
import { PROVIDERS } from "./providers";
import { TOOL_SPECS, executeTool } from "./tools/registry";
import type { ChatMessage, ProviderSettings, ToolCall } from "./types";
import ApprovalSheet from "./components/ApprovalSheet";
import AskUserSheet, { type UserQuestion } from "./components/AskUserSheet";
import SettingsSheet from "./components/SettingsSheet";
import AIComposer, { type ComposerModel } from "./components/ui/AIComposer";
import ThinkingIndicator from "./components/ThinkingIndicator";
import BlurText from "./components/BlurText";
import AccountSection from "./components/AccountSection";
import { getCurrentUser, getProfile, onAuthChanged, type NeoUser, type Profile } from "./lib/auth";
import { fetchCloudSettings, fromDesktopProvider, pushCloudSettings } from "./lib/cloudSync";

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
      <div className="msg-in ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-accent-soft px-3.5 py-2 text-[13px] leading-5 text-ink">
        {message.content}
      </div>
    );
  }
  if (message.role === "tool") {
    return (
      <div className="msg-in flex items-start gap-2 rounded-xl border border-line bg-panel px-2.5 py-2 text-[10.5px] leading-4">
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
      <div className="msg-in max-w-[92%] text-[13px] leading-5 text-ink">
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
  const [sessions, setSessions] = useState<MobileSession[]>(() => {
    const loaded = loadSessions();
    return loaded.length > 0
      ? loaded
      : [{ id: uid("chat"), title: "New chat", messages: [], updatedAt: Date.now() }];
  });
  const [activeSessionId, setActiveSessionId] = useState(() => sessions[0]?.id ?? "");
  const [historyOpen, setHistoryOpen] = useState(false);
  const activeSession =
    sessions.find((session) => session.id === activeSessionId) ?? sessions[0];
  const messages = activeSession?.messages ?? [];
  /** Drop-in replacement for a messages setter that writes the active chat. */
  const setMessages = (
    next: ChatMessage[] | ((prev: ChatMessage[]) => ChatMessage[]),
  ) => {
    if (!activeSession) return;
    setSessions((prev) =>
      prev.map((session) =>
        session.id === activeSession.id
          ? {
              ...session,
              messages: typeof next === "function" ? next(session.messages) : next,
              updatedAt: Date.now(),
            }
          : session,
      ),
    );
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingApproval, setPendingApproval] = useState<ToolCall | null>(null);
  const [pendingQuestion, setPendingQuestion] = useState<UserQuestion | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Shared account (same Supabase project as the desktop app).
  const [account, setAccount] = useState<NeoUser | null>(null);
  const [accountProfile, setAccountProfile] = useState<Profile | null>(null);
  const [accountLoading, setAccountLoading] = useState(true);
  const [accountOpen, setAccountOpen] = useState(false);
  const settingsRef = useRef(settings);
  const applyingCloudRef = useRef(false);
  const cloudSyncedRef = useRef(false);

  const abortRef = useRef<AbortController | null>(null);
  const approvalRef = useRef<((allow: boolean) => void) | null>(null);
  const questionRef = useRef<((answer: string) => void) | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  /** Pending streamed text + timer so a fast SSE stream cannot re-render the
   *  whole message list on every token. */
  const streamBufferRef = useRef("");
  const streamTimerRef = useRef<number | null>(null);

  useEffect(() => {
    // Instant follow: smooth scrolling on every streamed chunk janks on mobile.
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages, busy]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  const refreshAccount = useCallback(async () => {
    setAccountLoading(true);
    try {
      const user = await getCurrentUser();
      setAccount(user);
      setAccountProfile(user ? await getProfile() : null);
    } finally {
      setAccountLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAccount();
    return onAuthChanged(() => void refreshAccount());
  }, [refreshAccount]);

  // Sign-in pulls the same user_settings row the desktop app uses; later local
  // edits are pushed back so both apps stay in sync.
  useEffect(() => {
    cloudSyncedRef.current = false;
    applyingCloudRef.current = false;
    if (!account) return;
    let alive = true;
    void (async () => {
      const cloud = await fetchCloudSettings().catch(() => null);
      if (!alive) return;
      if (cloud) {
        applyingCloudRef.current = true;
        const current = settingsRef.current;
        const next: ProviderSettings = {
          ...current,
          providerId: fromDesktopProvider(cloud.provider),
          model: cloud.model || current.model,
          baseUrl: cloud.base_url || current.baseUrl,
          systemPrompt: cloud.system_prompt || current.systemPrompt,
          temperature: Number.isFinite(cloud.temperature)
            ? cloud.temperature
            : current.temperature,
          askBeforeTools: !cloud.auto_approve_tools,
        };
        setSettings(next);
        saveSettings(next);
        window.setTimeout(() => {
          applyingCloudRef.current = false;
        }, 0);
      } else {
        void pushCloudSettings(settingsRef.current);
      }
      cloudSyncedRef.current = true;
    })();
    return () => {
      alive = false;
    };
  }, [account]);

  useEffect(() => {
    if (!account || !cloudSyncedRef.current || applyingCloudRef.current) return;
    const timer = window.setTimeout(() => {
      void pushCloudSettings(settings);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [settings, account]);

  // Keep the chat list on disk (debounced: streaming updates it often).
  useEffect(() => {
    const timer = window.setTimeout(() => saveSessions(sessions), 500);
    return () => window.clearTimeout(timer);
  }, [sessions]);

  const updateSettings = (patch: Partial<ProviderSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      return next;
    });
  };

  const modelOptions = (() => {
    const list: ComposerModel[] = PROVIDERS.filter(
      (provider) => provider.baseUrl && provider.model,
    ).map((provider) => ({
      key: `${provider.id}:${provider.model}`,
      name: provider.model,
      tag: provider.label,
    }));
    const currentKey = `${settings.providerId}:${settings.model}`;
    if (!list.some((option) => option.key === currentKey)) {
      list.unshift({
        key: currentKey,
        name: settings.model || "Current model",
        tag: PROVIDERS.find((provider) => provider.id === settings.providerId)?.label,
      });
    }
    return list;
  })();

  const selectModel = (key: string) => {
    const separator = key.indexOf(":");
    const providerId = separator >= 0 ? key.slice(0, separator) : key;
    const model = separator >= 0 ? key.slice(separator + 1) : "";
    const provider = PROVIDERS.find((entry) => entry.id === providerId);
    updateSettings({
      providerId,
      model,
      ...(provider && providerId !== settings.providerId ? { baseUrl: provider.baseUrl } : {}),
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
    const text = (textOverride ?? "").trim();
    if (!text || busy) return;
    setError(null);
    const user: ChatMessage = { id: uid("user"), role: "user", content: text };
    const history = [...messages, user];
    const firstMessage = messages.length === 0;
    setMessages(history);
    if (firstMessage && activeSession) {
      setSessions((prev) =>
        prev.map((session) =>
          session.id === activeSession.id
            ? { ...session, title: text.slice(0, 48) }
            : session,
        ),
      );
    }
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
    const session: MobileSession = {
      id: uid("chat"),
      title: "New chat",
      messages: [],
      updatedAt: Date.now(),
    };
    setSessions((prev) => [session, ...prev]);
    setActiveSessionId(session.id);
    setHistoryOpen(false);
    setError(null);
  };

  const selectSession = (id: string) => {
    if (busy) return;
    setActiveSessionId(id);
    setHistoryOpen(false);
    setError(null);
  };

  const deleteSession = (id: string) => {
    if (busy) return;
    const remaining = sessions.filter((session) => session.id !== id);
    const next =
      remaining.length > 0
        ? remaining
        : [{ id: uid("chat"), title: "New chat", messages: [], updatedAt: Date.now() }];
    setSessions(next);
    if (id === activeSessionId) setActiveSessionId(next[0].id);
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
          onClick={() => setHistoryOpen(true)}
          aria-label="Chat history"
          title="Chat history"
          className="flex h-8 w-8 items-center justify-center rounded-lg bg-panel text-secondary transition hover:bg-active"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M4 6h16M4 12h16M4 18h10"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
            />
          </svg>
        </button>
        <button
          type="button"
          onClick={() => setAccountOpen(true)}
          aria-label="Account"
          title="Account"
          className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-panel text-[11px] font-medium text-secondary transition hover:bg-active"
        >
          {account?.avatarUrl ? (
            <img src={account.avatarUrl} alt="" className="h-full w-full object-cover" />
          ) : account ? (
            (account.name || account.email || "A").charAt(0).toUpperCase()
          ) : (
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="12" cy="8" r="3.6" stroke="currentColor" strokeWidth="1.6" />
              <path
                d="M4.5 20c.9-3.6 3.9-5.6 7.5-5.6s6.6 2 7.5 5.6"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          )}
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
            <BlurText
              text="What can I help with?"
              className="mt-3 text-[15px] font-medium"
              animateBy="words"
              direction="top"
              delay={60}
              stepDuration={0.35}
              blur={8}
              distance={30}
            />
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
              <div className="px-1 text-[12px]">
                <ThinkingIndicator words={["Thinking", "Planning", "Working"]} />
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

      <footer className="safe-bottom border-t border-line bg-app px-2 pt-2">
        <div className="mx-auto max-w-2xl">
          <AIComposer
            placeholder="Message Struct…"
            busy={busy}
            onSend={(text) => {
              void send(text);
            }}
            onStop={stop}
            models={modelOptions}
            defaultModel={`${settings.providerId}:${settings.model}`}
            onModelChange={selectModel}
            defaultEffort="Medium"
            maxInputHeight={132}
            className="w-full"
          />
          <p className="pb-1 pt-1 text-center text-[9px] text-faint">
            Tools run on this device with your permission · verify important info
          </p>
        </div>
      </footer>

      {historyOpen && (
        <div
          className="fixed inset-0 z-30 flex bg-black/55"
          onClick={() => setHistoryOpen(false)}
        >
          <aside
            className="safe-top safe-bottom flex h-full w-[82%] max-w-xs flex-col border-r border-line bg-panel p-3"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between px-1 pb-2">
              <p className="text-[13px] font-medium text-ink">Chats</p>
              <button
                type="button"
                onClick={newChat}
                className="rounded-lg bg-accent px-2.5 py-1 text-[11.5px] font-medium text-on-accent"
              >
                New chat
              </button>
            </div>
            <div className="scroll-area min-h-0 flex-1 overflow-y-auto">
              {sessions.map((session) => (
                <div
                  key={session.id}
                  className={`group flex items-center gap-1 rounded-lg px-2 py-2 ${
                    session.id === activeSessionId ? "bg-active" : "hover:bg-elevated"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => selectSession(session.id)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <p className="truncate text-[12.5px] text-ink">{session.title}</p>
                    <p className="text-[10px] text-faint">
                      {session.messages.length} message
                      {session.messages.length === 1 ? "" : "s"} ·{" "}
                      {new Date(session.updatedAt).toLocaleDateString()}
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteSession(session.id)}
                    aria-label={`Delete ${session.title}`}
                    title="Delete chat"
                    className="rounded p-1 text-faint transition hover:bg-active hover:text-danger"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          </aside>
        </div>
      )}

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
      {accountOpen && (
        <div className="fixed inset-0 z-40 flex flex-col bg-app">
          <header className="safe-top flex items-center justify-between border-b border-line px-4 pb-2">
            <div>
              <h1 className="text-[15px] font-medium text-ink">Account</h1>
              <p className="text-[10.5px] text-faint">Profile and synced data</p>
            </div>
            <button
              type="button"
              onClick={() => setAccountOpen(false)}
              className="rounded-lg bg-panel px-3 py-1.5 text-[12px] text-secondary"
            >
              Done
            </button>
          </header>
          <div className="scroll-area min-h-0 flex-1 overflow-y-auto px-3 py-4">
            <AccountSection
              account={account}
              profile={accountProfile}
              authLoading={accountLoading}
              onAccountRefresh={() => void refreshAccount()}
            />
          </div>
        </div>
      )}
    </div>
  );
}
