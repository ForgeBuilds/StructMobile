import { useCallback, useEffect, useRef, useState, lazy, memo, Suspense, type ReactNode } from "react";
import { runAgent, uid } from "./agent";
import { hydrateFromRust, loadActiveSessionId, loadSessions, loadSettings, saveActiveSessionId, saveSessions, saveSettings, setAccountKeyMode, type MobileSession } from "./store";
import { memoryBlockAsync } from "./memory";
import { PROVIDERS, transcribeAudio, streamChat } from "./providers";
import { quickContextLimit, resolveContextLimit, type ContextLimitInfo } from "./contextLimits";
import { TOOL_SPECS, executeTool } from "./tools/registry";
import type { ChatMessage, FileAttachment, ProviderSettings, ToolCall } from "./types";
import ApprovalSheet from "./components/ApprovalSheet";
import DropdownProfile from "./components/DropdownProfile";
import ContextWindowVisualizer from "./components/ui/ContextWindowVisualizer";
import { ResponseStream } from "./components/ui/ResponseStream";
import LineSidebar from "./components/LineSidebar";
import { StreamQueue } from "./streamQueue";
import AskUserSheet, { type UserQuestion } from "./components/AskUserSheet";
import AIComposer, { type ComposerModel } from "./components/ui/AIComposer";
// Heavy panels load on demand (CanvasJS, account stack, history menus).
const SettingsPanel = lazy(() => import("./components/SettingsPanel"));
const AgenticActivity = lazy(() => import("./components/AgenticActivity"));
import { applyUiSettings, loadUiSettings, saveUiSettings, type MobileUiSettings } from "./mobileSettings";
import { formatTokens, mergeUsageEntries, recordUsage } from "./tokenUsage";
import { fetchCloudUsage, pushCloudUsage } from "./lib/cloudUsage";
import AgentRelay from "./components/AgentRelay";
import { runSwarm, type SwarmAgentStatus } from "./swarm";
import { fireDueReminders } from "./reminders";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { openExternal, tapHaptic } from "./tools/native";
import ScrambledText from '../src/component/ScrambledText';

import {
  IoAdd,
  IoAlarmOutline,
  IoArrowDown,
  IoArrowUp,
  IoAttachOutline,
  IoCheckmark,
  IoChevronBack,
  IoClose,
  IoCopyOutline,
  IoDocumentOutline,
  IoDocumentTextOutline,
  IoExpandOutline,
  IoImageOutline,
  IoInformationCircleOutline,
  IoThumbsDownSharp,
  IoThumbsUpSharp,
  IoTrashOutline,
  IoVideocamOutline,
} from "react-icons/io5";
import type { AgenticActivity as AgenticActivityType } from "./agenticLite";
// import appIcon from "./assets/images/icon.png";
import ThinkingIndicator from "./components/ThinkingIndicator";
import Markdown from "./components/Markdown";
import BrandMark from "./components/BrandMark";
import { brandForAgent } from "./agentBrand";
import AccountSection from "./components/AccountSection";
import { getCurrentUser, getProfile, onAuthChanged, type NeoUser, type Profile } from "./lib/auth";
import { fetchCloudSettings, deleteCloudChat, fetchCloudChats, fromDesktopProvider, pushCloudChats, pushCloudSettings, toDesktopProvider } from "./lib/cloudSync";
import { fetchRemoteKey } from "./lib/byok";
import { mergeCloudSessionsAsync } from "./chatSync";
import { BorderBeam } from 'border-beam';
// const SUGGESTIONS = [
//   {
//     label: "What can you do?",
//     desc: "See the tools this phone agent has",
//     prompt: "What can you do on this phone?",
//   },
//   {
//     label: "Summarize my clipboard",
//     desc: "Read what you copied",
//     prompt: "Summarize what's on my clipboard",
//   },
//   {
//     label: "Where am I?",
//     desc: "Ask for your approximate location",
//     prompt: "Where am I right now?",
//   },
//   {
//     label: "Save a note",
//     desc: "Keep a reminder on this device",
//     prompt: "Save a note: buy oat milk",
//   },
// ];

/** Stable fallback so the scroll effect does not re-run every render. */
const EMPTY_MESSAGES: ChatMessage[] = [];

/** Action row under an assistant reply (copy, feedback, details). */
function MessageActions({
  message,
  onFeedback,
}: {
  message: ChatMessage;
  onFeedback: (id: string, value: "up" | "down") => void;
}) {
  const [copied, setCopied] = useState(false);
  const [showInfo, setShowInfo] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
    } catch {
      // Webviews without clipboard permission: legacy selection fallback.
      const area = document.createElement("textarea");
      area.value = message.content;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    setCopied(true);
    tapHaptic(8);
    window.setTimeout(() => setCopied(false), 1200);
  };

  const action =
    "flex h-7 w-7 items-center justify-center rounded-md text-faint transition active:bg-panel";
  return (
    <div className="mt-1">
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          onClick={() => void copy()}
          aria-label="Copy reply"
          title="Copy"
          className={action}
        >
          {copied ? <IoCheckmark size={13} className="text-success" /> : <IoCopyOutline size={13} />}
        </button>
        <button
          type="button"
          onClick={() => onFeedback(message.id, "up")}
          aria-label="Good response"
          aria-pressed={message.feedback === "up"}
          title="Good response"
          className={`${action} ${message.feedback === "up" ? "text-success" : ""}`}
        >
          <IoThumbsUpSharp size={13} />
        </button>
        <button
          type="button"
          onClick={() => onFeedback(message.id, "down")}
          aria-label="Bad response"
          aria-pressed={message.feedback === "down"}
          title="Bad response"
          className={`${action} ${message.feedback === "down" ? "text-danger" : ""}`}
        >
          <IoThumbsDownSharp size={13} />
        </button>
        <button
          type="button"
          onClick={() => setShowInfo((value) => !value)}
          aria-label="Message details"
          aria-expanded={showInfo}
          title="Message details"
          className={action}
        >
          <IoInformationCircleOutline size={13} />
        </button>
      </div>
      {showInfo && (message.model || message.usage) && (
        <p className="mt-1 flex items-center gap-1 text-[9.5px] leading-4 text-faint">
          {message.model || "model"} · <IoArrowUp size={8} />
          {message.usage?.input ?? 0} <IoArrowDown size={8} />
          {message.usage?.output ?? 0} tokens
        </p>
      )}
    </div>
  );
}

function MessageRow({
  message,
  showActions = false,
  onFeedback,
  streamQueue,
}: {
  message: ChatMessage;
  showActions?: boolean;
  onFeedback: (id: string, value: "up" | "down") => void;
  streamQueue?: StreamQueue;
}) {
  if (message.role === "user") {
    return (
      <div className="msg-in ml-auto max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-accent-soft px-3 py-1.5 text-[length:var(--chat-font-size,13px)] leading-[var(--chat-line-height,1.25)] text-ink [overflow-wrap:anywhere]">
        {message.content}
        {message.attachments && message.attachments.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1">
            {message.attachments.map((attachment, index) => (
              <span
                key={`${attachment.name}-${index}`}
                className="max-w-full truncate rounded bg-panel px-1.5 py-0.5 text-[9.5px] text-secondary"
                title={attachment.note ?? attachment.mime}
              >
                <span className="inline-flex items-center gap-1">
                  {attachment.kind === "image" ? (
                    <IoImageOutline size={10} />
                  ) : attachment.kind === "video" ? (
                    <IoVideocamOutline size={10} />
                  ) : attachment.kind === "pdf" ? (
                    <IoDocumentTextOutline size={10} />
                  ) : attachment.kind === "text" ? (
                    <IoDocumentOutline size={10} />
                  ) : (
                    <IoAttachOutline size={10} />
                  )}
                  {attachment.name}
                </span>
              </span>
            ))}
          </div>
        )}
      </div>
    );
  }
  if (message.role === "assistant") {
    if (!message.content.trim() && !message.streaming && !message.toolCalls?.length) return null;
    return (
      <div className="msg-in max-w-[92%] break-words text-[length:var(--chat-font-size,13px)] leading-[var(--chat-line-height,1.25)] text-ink [overflow-wrap:anywhere]">
        <div className="mb-1 my-4 flex items-center gap-1.5">
          <BrandMark
            brand={brandForAgent(message.provider ?? "openai", message.model ?? "")}
            name={message.model ?? "Agent"}
            size={16}
          />
          <span className="truncate text-[9.5px] font-medium uppercase tracking-[0.08em] text-faint">
            {message.model || "agent"}
          </span>
        </div>
        {message.streaming && streamQueue ? (
          <ResponseStream textStream={streamQueue} speed={100} />
        ) : (
          <Markdown content={message.content} />
        )}
        {message.toolCalls && message.toolCalls.length > 0 && (
          <p className="mt-1 flex flex-wrap gap-1 text-[9.5px] text-faint">
            {message.toolCalls.map((call) => (
              <span key={call.id} className="rounded bg-panel px-1.5 py-0.5">
                {call.name}
              </span>
            ))}
          </p>
        )}
        {message.streaming && (
          <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse rounded-sm bg-accent align-middle" />
        )}
        {showActions && !message.streaming && message.content.trim().length > 0 && (
          <MessageActions message={message} onFeedback={onFeedback} />
        )}
      </div>
    );
  }
  return null;
}

const MemoMessageRow = memo(MessageRow);

function renderMessageGroups(
  messages: ChatMessage[],
  onFeedback: (id: string, value: "up" | "down") => void,
  streamQueues: Map<string, StreamQueue>,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  // Correlate tool results with the args the assistant asked for.
  const toolArgs = new Map<string, Record<string, unknown>>();
  for (const message of messages) {
    for (const call of message.toolCalls ?? []) toolArgs.set(call.id, call.args);
  }
  // The action row belongs to the final reply, not every intermediate round.
  const lastAssistantIndex = messages.reduce(
    (last, message, index) => (message.role === "assistant" ? index : last),
    -1,
  );
  for (let i = 0; i < messages.length; ) {
    const message = messages[i];
    if (message.role === 'tool') {
      const groupStart = i;
      const group: ChatMessage[] = [];
      while (i < messages.length && messages[i].role === 'tool') {
        group.push(messages[i]);
        i += 1;
      }
      // Real index of the assistant message this activity round belongs to.
      let assistantIndex = 0;
      for (let j = groupStart - 1; j >= 0; j -= 1) {
        if (messages[j].role === 'assistant') {
          assistantIndex = j;
          break;
        }
      }
      const items: AgenticActivityType[] = group.map((entry) => ({
        id: entry.id,
        messageIndex: assistantIndex,
        tool: entry.toolName ?? 'tool',
        args: entry.toolCallId ? (toolArgs.get(entry.toolCallId) ?? {}) : {},
        status: entry.running
          ? ('running' as const)
          : entry.denied
            ? ('denied' as const)
            : entry.ok === false
              ? ('error' as const)
              : ('done' as const),
        output: entry.running || entry.ok === false ? undefined : entry.content,
        error: !entry.running && entry.ok === false ? entry.content : undefined,
        durationMs: entry.durationMs,
      }));
      nodes.push(
        <Suspense key={`activity-${group[0].id}`} fallback={null}>
          <AgenticActivity
            items={items}
            pending={null}
            onApprove={() => undefined}
            onDeny={() => undefined}
          />
        </Suspense>,
      );
    } else {
      nodes.push(
        <MemoMessageRow
          key={message.id}
          message={message}
          showActions={i === lastAssistantIndex}
          onFeedback={onFeedback}
          streamQueue={streamQueues.get(message.id)}
        />,
      );
      i += 1;
    }
  }
  return nodes;
}

export default function App() {
  const [settings, setSettings] = useState<ProviderSettings>(() => loadSettings());
  const [sessions, setSessions] = useState<MobileSession[]>(() => {
    const loaded = loadSessions();
    return loaded.length > 0
      ? loaded
      : [{ id: uid("chat"), title: "New chat", messages: [], updatedAt: Date.now() }];
  });
  const [activeSessionId, setActiveSessionId] = useState(
    () =>
      loadActiveSessionId() ??
      [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id ??
      "",
  );
  const [historyPageOpen, setHistoryPageOpen] = useState(false);
  const [historyQuery, setHistoryQuery] = useState("");
  const activeSession =
    sessions.find((session) => session.id === activeSessionId) ?? sessions[0];
  const messages = activeSession?.messages ?? EMPTY_MESSAGES;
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
  const [busySeconds, setBusySeconds] = useState(0);
  useEffect(() => {
    if (!busy) {
      setBusySeconds(0);
      return;
    }
    const timer = window.setInterval(() => setBusySeconds((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [busy]);
  const setMessageFeedback = (id: string, value: "up" | "down") => {
    tapHaptic(8);
    const target = messages.find((message) => message.id === id);
    const next = target?.feedback === value ? undefined : value;
    setMessages((prev) =>
      prev.map((message) =>
        message.id === id ? { ...message, feedback: next } : message,
      ),
    );
    if (next) {
      const subject = encodeURIComponent("Struct Mobile feedback");
      const body = encodeURIComponent(
        [
          `Feedback: ${next === "up" ? "Good" : "Bad"} response`,
          "",
          "Reply:",
          (target?.content ?? "").slice(0, 800),
          "",
          `Model: ${target?.model ?? "unknown"}`,
          `When: ${new Date().toLocaleString()}`,
        ].join("\n"),
      );
      void openExternal(`mailto:madhusudhant207@gmail.com?subject=${subject}&body=${body}`);
    }
  };
  // Adopt the durable Rust copy once the native store answers.
  useEffect(() => {
    void hydrateFromRust().then((found) => {
      if (!found) return;
      setSettings(loadSettings());
      setSessions(loadSessions());
    });
  }, []);
  const [error, setError] = useState<string | null>(null);
  const [pendingApproval, setPendingApproval] = useState<ToolCall | null>(null);
  const [pendingQuestion, setPendingQuestion] = useState<UserQuestion | null>(null);
  const [swarmAgents, setSwarmAgents] = useState<SwarmAgentStatus[]>([]);
  const [swarmSelected, setSwarmSelected] = useState("0");
  const [swarmExpanded, setSwarmExpanded] = useState(false);
  const [reminderToast, setReminderToast] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const showToast = (text: string) => {
    setToast(text);
    window.setTimeout(() => setToast(null), 4000);
  };
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [ctxOpen, setCtxOpen] = useState(false);
  const [contextInfo, setContextInfo] = useState<ContextLimitInfo | null>(null);
  const [uiSettings, setUiSettings] = useState<MobileUiSettings>(() => loadUiSettings());
  // Shared account (same Supabase project as the desktop app).
  const [account, setAccount] = useState<NeoUser | null>(null);
  const [accountProfile, setAccountProfile] = useState<Profile | null>(null);
  const [accountLoading, setAccountLoading] = useState(true);
  const [accountOpen, setAccountOpen] = useState(false);
  const settingsRef = useRef(settings);
  const applyingCloudRef = useRef(false);
  const cloudSyncedRef = useRef(false);
  /** Chat id → updatedAt already uploaded to the shared `chats` table. */
  const pushedChatsRef = useRef<Map<string, number>>(new Map());
  const chatsSyncedRef = useRef(false);

  const abortRef = useRef<AbortController | null>(null);
  const approvalRef = useRef<((allow: boolean) => void) | null>(null);
  const questionRef = useRef<((answer: string) => void) | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  /** Files picked in the composer, keyed by name until the message is sent. */
  const pendingFilesRef = useRef<Map<string, File>>(new Map());
  /** Start point of a horizontal swipe on the history drawer. */
  /** Pending streamed text + timer so a fast SSE stream cannot re-render the
   *  whole message list on every token. */
  const streamBufferRef = useRef("");
  const streamTimerRef = useRef<number | null>(null);
  /** Per-message async queues consumed by the ResponseStream component. */
  const streamQueuesRef = useRef<Map<string, StreamQueue>>(new Map());
  const streamingIdRef = useRef<string | null>(null);
  /** Usage of the round being finalized, attached to its assistant message. */
  const lastUsageRef = useRef<{ input: number; output: number } | null>(null);
  /** Cached summary of an already-compacted history span. */
  const compactionRef = useRef<{ key: string; summary: string } | null>(null);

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

  // Signed-in keys are account-only; keep them out of local storage.
  useEffect(() => {
    setAccountKeyMode(!!account);
  }, [account]);

  // Restore the account-stored provider key into memory after a restart.
  useEffect(() => {
    if (!account) return;
    let alive = true;
    void fetchRemoteKey(toDesktopProvider(settings.providerId))
      .then((key) => {
        if (alive && key) setSettings((prev) => ({ ...prev, apiKey: key }));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refetch only when account/provider changes
  }, [account, settings.providerId]);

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
      const localAt = localStorage.getItem("struct-mobile.settings-updated.v1") ?? "";
      if (cloud && cloud.updated_at > localAt) {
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
        // saveSettings stamps "now"; keep the cloud row's real timestamp so a
        // stale row cannot win the next comparison.
        try {
          localStorage.setItem("struct-mobile.settings-updated.v1", cloud.updated_at);
        } catch {
          /* storage unavailable */
        }
        window.setTimeout(() => {
          applyingCloudRef.current = false;
        }, 0);
      } else {
        // Newer local settings (or no cloud row yet) win.
        void pushCloudSettings(settingsRef.current).catch(() => undefined);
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
      void pushCloudSettings(settings).catch(() => undefined);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [settings, account]);

  // Chats live in the same `chats` table as the desktop app: pull newest-wins
  // on sign-in, then push local changes back (debounced while streaming).
  useEffect(() => {
    chatsSyncedRef.current = false;
    pushedChatsRef.current = new Map();
    if (!account) return;
    let alive = true;
    void (async () => {
      const rows = await fetchCloudChats().catch(() => []);
      if (!alive) return;
      if (rows.length > 0) {
        const merged = await mergeCloudSessionsAsync(sessionsRef.current, rows);
        if (!alive) return;
        setSessions(merged);
        for (const row of rows) {
          pushedChatsRef.current.set(row.id, Date.parse(row.updated_at) || 0);
        }
      }
      chatsSyncedRef.current = true;
    })();
    return () => {
      alive = false;
    };
  }, [account]);

  useEffect(() => {
    if (!account || !chatsSyncedRef.current) return;
    const changed = sessions.filter(
      (session) => (pushedChatsRef.current.get(session.id) ?? 0) < session.updatedAt,
    );
    if (changed.length === 0) return;
    const timer = window.setTimeout(() => {
      const pending = changed.map((session) => ({ id: session.id, at: session.updatedAt }));
      void pushCloudChats(changed)
        .then((ok) => {
          if (!ok) return; // retry on the next change
          for (const entry of pending) pushedChatsRef.current.set(entry.id, entry.at);
        })
        .catch(() => undefined);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [sessions, account]);

  // Token usage: pull the account's entries once per sign-in (id-deduped).
  useEffect(() => {
    if (!account) return;
    let alive = true;
    void fetchCloudUsage().then((entries) => {
      if (alive && entries.length > 0) mergeUsageEntries(entries);
    });
    return () => {
      alive = false;
    };
  }, [account]);

  // Keep the chat list on disk (debounced: streaming updates it often).
  useEffect(() => {
    const timer = window.setTimeout(() => saveSessions(sessions), 500);
    return () => window.clearTimeout(timer);
  }, [sessions]);

  // Flush the debounce when the app is backgrounded/closed so tool activity is
  // never lost.
  const sessionsRef = useRef(sessions);
  useEffect(() => {
    sessionsRef.current = sessions;
  }, [sessions]);
  useEffect(() => {
    const flush = () => saveSessions(sessionsRef.current);
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  // Remember which chat was open and repair the id after hydration/merge.
  useEffect(() => {
    if (activeSessionId) saveActiveSessionId(activeSessionId);
  }, [activeSessionId]);
  useEffect(() => {
    if (sessions.length === 0) return;
    if (sessions.some((session) => session.id === activeSessionId)) return;
    const newest = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)[0];
    setActiveSessionId(newest?.id ?? "");
  }, [sessions, activeSessionId]);

  // Reminders fire in Rust while the app runs; the browser preview keeps the JS timer.
  useEffect(() => {
    let alive = true;
    let unlisten: (() => void) | undefined;
    let timer: number | undefined;
    const show = (texts: string[]) => {
      if (!alive || texts.length === 0) return;
      setReminderToast(texts.join(" · "));
      window.setTimeout(() => setReminderToast(null), 8000);
    };
    if (isTauri()) {
      void listen<string[]>("reminder:fired", (event) => show(event.payload)).then(
        (off) => {
          unlisten = off;
        },
      );
    } else {
      const tick = () => {
        void fireDueReminders().then((fired) => show(fired.map((reminder) => reminder.text)));
      };
      tick();
      timer = window.setInterval(tick, 15_000);
    }
    return () => {
      alive = false;
      unlisten?.();
      if (timer) window.clearInterval(timer);
    };
  }, []);

  // Resolve the context limit when the modal opens: quick value first, then
  // the provider's real model listing (same policy as the desktop app).
  useEffect(() => {
    if (!ctxOpen) return;
    let alive = true;
    setContextInfo(quickContextLimit(settings));
    void resolveContextLimit(settings)
      .then((info) => {
        if (alive) setContextInfo(info);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refetch on connection fields only
  }, [ctxOpen, settings.providerId, settings.model, settings.baseUrl, settings.apiKey, settings.localContextTokens]);

  const updateSettings = (patch: Partial<ProviderSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      return next;
    });
  };

  const updateUiSettings = (patch: Partial<MobileUiSettings>) => {
    setUiSettings((prev) => {
      const next = { ...prev, ...patch };
      saveUiSettings(next);
      return next;
    });
  };

  // Apply appearance settings and follow the OS while in "system" mode.
  useEffect(() => {
    applyUiSettings(uiSettings);
    if (uiSettings.themeMode !== "system") return;
    const media = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = () => applyUiSettings(uiSettings);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [uiSettings]);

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
      ...(provider && providerId !== settings.providerId
        ? { baseUrl: provider.baseUrl, keyOptional: provider.keyOptional }
        : {}),
    });
  };

  // Context-window breakdown for the dropdown modal.
  const contextQuick = quickContextLimit(settings);  const contextMax = contextInfo?.limit ?? contextQuick.limit;
  const contextSource = contextInfo?.source ?? contextQuick.source;
  const contextSegments = (() => {
    const estimate = (text: string) => Math.ceil((text?.length ?? 0) / 4);
    const systemTokens = estimate(settings.systemPrompt);
    const historyTokens = messages.reduce(
      (sum, message) =>
        sum +
        estimate(message.content) +
        (message.toolCalls ? estimate(JSON.stringify(message.toolCalls)) : 0) +
        (message.attachments ? estimate(message.attachments.map((a) => a.name).join(" ")) : 0),
      0,
    );
    const toolTokens = estimate(JSON.stringify(TOOL_SPECS));
    return [
      { id: "system", label: "System prompt", tokens: systemTokens, costPerMillion: 0, colorClass: "bg-sky-500" },
      { id: "history", label: "Conversation", tokens: historyTokens, costPerMillion: 0, colorClass: "bg-emerald-500" },
      { id: "tools", label: "Tools", tokens: toolTokens, costPerMillion: 0, colorClass: "bg-amber-500" },
      { id: "free", label: "Available", tokens: Math.max(0, contextMax - systemTokens - historyTokens - toolTokens), costPerMillion: 0, colorClass: "bg-neutral-700" },
    ];
  })();

  const filteredHistory = historyQuery.trim()
    ? sessions.filter((session) =>
        `${session.title} ${session.messages.map((m) => m.content).join(" ")}`
          .toLowerCase()
          .includes(historyQuery.trim().toLowerCase()),
      )
    : sessions;

  /** Reason a tool is blocked by the category matrix, or null. */
  const toolBlocked = useCallback(
    (call: ToolCall): string | null => {
      const spec = TOOL_SPECS.find((tool) => tool.name === call.name);
      return spec && uiSettings.toolPermissions[spec.category] === false
        ? `The "${spec.category}" tool category is disabled in Settings → Agent.`
        : null;
    },
    [uiSettings.toolPermissions],
  );

  const requestApproval = useCallback(
    (call: ToolCall) =>
      new Promise<boolean>((resolve) => {
        // Blocked calls skip the gate; executeTool reports the reason.
        if (toolBlocked(call) || !settings.askBeforeTools) {
          resolve(true);
          return;
        }
        approvalRef.current = resolve;
        setPendingApproval(call);
      }),
    [settings.askBeforeTools, toolBlocked],
  );

  const decideApproval = (allow: boolean) => {
    tapHaptic(allow ? 12 : 18);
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
      let id = streamingIdRef.current;
      if (!id) {
        id = uid("asst");
        streamingIdRef.current = id;
        streamQueuesRef.current.set(id, new StreamQueue());
        streamQueuesRef.current.get(id)?.push(text);
        setMessages((prev) => [
          ...prev,
          { id: id as string, role: "assistant", content: text, streaming: true },
        ]);
        return;
      }
      streamQueuesRef.current.get(id)?.push(text);
      setMessages((prev) =>
        prev.map((message) =>
          message.id === id ? { ...message, content: message.content + text } : message,
        ),
      );
    }, 40);
  };

  const finishStream = () => {
    const id = streamingIdRef.current;
    if (!id) return;
    streamQueuesRef.current.get(id)?.close();
    streamQueuesRef.current.delete(id);
    streamingIdRef.current = null;
  };

  const clearStreamBuffer = () => {
    if (streamTimerRef.current !== null) {
      window.clearTimeout(streamTimerRef.current);
      streamTimerRef.current = null;
    }
    streamBufferRef.current = "";
  };

  /** Alternatives tried only when the active provider fails before text. */
  const buildFallbacks = async (): Promise<ProviderSettings[]> => {
    const list: ProviderSettings[] = [];
    if (account) {
      for (const preset of PROVIDERS) {
        if (preset.id === settings.providerId || !preset.baseUrl || !preset.model) continue;
        const key = await fetchRemoteKey(toDesktopProvider(preset.id)).catch(() => null);
        if (key) {
          list.push({
            ...settings,
            providerId: preset.id,
            baseUrl: preset.baseUrl,
            model: preset.model,
            apiKey: key,
            keyOptional: preset.keyOptional,
          });
        }
      }
    }
    // A local model is the free last resort.
    try {
      const response = await fetch("http://127.0.0.1:11434/api/tags");
      if (response.ok) {
        const data = (await response.json()) as { models?: Array<{ name?: string }> };
        const model = data.models?.[0]?.name;
        if (model) {
          list.push({
            ...settings,
            providerId: "ollama",
            baseUrl: "http://127.0.0.1:11434/v1",
            model,
            apiKey: "",
            keyOptional: true,
          });
        }
      }
    } catch {
      /* no local runtime */
    }
    return list;
  };

  /** Summarize older turns when the history nears the context limit. The
   *  session keeps every message; only the request history is compacted. */
  const compactHistory = async (
    history: ChatMessage[],
    signal: AbortSignal,
  ): Promise<{ history: ChatMessage[]; compacted: boolean }> => {
    const max = quickContextLimit(settings).limit;
    const estimate = (text: string) => Math.ceil((text?.length ?? 0) / 4);
    const total = history.reduce(
      (sum, message) =>
        sum +
        estimate(message.content) +
        (message.toolCalls ? estimate(JSON.stringify(message.toolCalls)) : 0),
      0,
    );
    const keep = 8;
    if (total < max * 0.7 || history.length <= keep + 2) {
      return { history, compacted: false };
    }
    const split = history.length - keep;
    const older = history.slice(0, split);
    const recent = history.slice(split);
    const key = `${older.length}:${older[older.length - 1]?.id ?? ""}`;
    let summary = compactionRef.current?.key === key ? compactionRef.current.summary : "";
    if (!summary) {
      try {
        const transcript = older
          .map((message) => `${message.role.toUpperCase()}: ${message.content.slice(0, 2000)}`)
          .join("\n");
        let text = "";
        await streamChat({
          settings: {
            ...settings,
            systemPrompt:
              "You compress conversation history for another agent. Keep decisions, user constraints, file paths, tool outcomes, errors and open tasks. Be terse.",
            temperature: 0.2,
          },
          messages: [
            {
              id: uid("compact"),
              role: "user",
              content: `Summarize this earlier conversation in at most 250 words:\n\n${transcript}`,
            },
          ],
          tools: [],
          signal,
          onText: (delta) => {
            text += delta;
          },
        });
        summary = text.trim();
        if (summary) compactionRef.current = { key, summary };
      } catch {
        return { history, compacted: false };
      }
    }
    if (!summary) return { history, compacted: false };
    return {
      history: [
        {
          id: uid("compact"),
          role: "user",
          content: `[Earlier context, compacted]\n${summary}`,
        },
        ...recent,
      ],
      compacted: true,
    };
  };

  const send = async (textOverride?: string, attachments: FileAttachment[] = []) => {
    const text = (textOverride ?? "").trim();
    if ((!text && attachments.length === 0) || busy) return;
    tapHaptic(8);
    setError(null);
    const user: ChatMessage = {
      id: uid("user"),
      role: "user",
      content: text,
      attachments: attachments.length > 0 ? attachments : undefined,
    };
    const history = [...messages, user];
    const firstMessage = messages.length === 0;
    setMessages(history);
    if (activeSession) {
      setSessions((prev) =>
        prev.map((session) =>
          session.id === activeSession.id
            ? {
                ...session,
                title: firstMessage ? text.slice(0, 48) : session.title,
                settings: { provider: settings.providerId, model: settings.model },
              }
            : session,
        ),
      );
    }
    setBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const { history: modelHistory, compacted } = await compactHistory(history, controller.signal);
      if (compacted) showToast("Compacted earlier context to save tokens.");
      await runAgent({
        // Include remembered facts without mutating the saved system prompt.
        settings: { ...settings, systemPrompt: settings.systemPrompt + (await memoryBlockAsync().catch(() => "")) },
        history: modelHistory,
        tools: TOOL_SPECS,
        signal: controller.signal,
        fallbacks: buildFallbacks,
        callbacks: {
          onText: appendStreamingText,
          onAssistantMessage: (message) => {
            clearStreamBuffer();
            finishStream();
            const usage = lastUsageRef.current ?? undefined;
            lastUsageRef.current = null;
            setMessages((prev) => {
              const index = prev.findLastIndex((m) => m.role === "assistant" && m.streaming);
              if (index < 0) return [...prev, { ...message, model: settings.model, provider: settings.providerId, usage }];
              const next = [...prev];
              next[index] = {
                ...next[index],
                content: message.content,
                toolCalls: message.toolCalls,
                streaming: false,
                model: settings.model,
                provider: settings.providerId,
                usage,
              };
              return next;
            });
          },
          onToolStart: (call) =>
            setMessages((prev) => [
              ...prev,
              {
                id: uid("tool"),
                role: "tool",
                toolName: call.name,
                toolCallId: call.id,
                content: "Running…",
                running: true,
                startedAt: Date.now(),
              },
            ]),
          onToolEnd: (call, result) =>
            setMessages((prev) => {
              const content =
                result.output.length > 12000
                  ? `${result.output.slice(0, 12000)}\n… (truncated)`
                  : result.output;
              const index = prev.findLastIndex(
                (message) =>
                  message.role === "tool" &&
                  message.toolCallId === call.id &&
                  message.running,
              );
              if (index < 0) {
                return [
                  ...prev,
                  {
                    id: uid("tool"),
                    role: "tool",
                    toolName: call.name,
                    toolCallId: call.id,
                    content,
                    ok: result.ok,
                    denied: result.denied,
                  },
                ];
              }
              const next = [...prev];
              next[index] = {
                ...next[index],
                content,
                ok: result.ok,
                denied: result.denied,
                running: false,
                durationMs: Date.now() - (next[index].startedAt ?? Date.now()),
              };
              return next;
            }),
          requestApproval,
          onUsage: (usage) => {
            lastUsageRef.current = usage;
            const entry = recordUsage({ ...usage, model: settings.model });
            if (entry) void pushCloudUsage([entry]).catch(() => undefined);
          },
          onFallback: (next) =>
            showToast(`Switched to ${next.providerId} after a provider error.`),
          executeTool: (call) => {
            const blocked = toolBlocked(call);
            if (blocked) return Promise.resolve({ ok: false, output: blocked });
            return executeTool(call.name, call.args, {
              askUser,
              runSwarm: async (agents) => {
                setSwarmAgents(
                  agents.map((agent) => ({ ...agent, status: "queued", tools: 0 })),
                );
                setSwarmSelected("0");
                const result = await runSwarm(agents, {
                  settings,
                  signal: controller.signal,
                  onUpdate: setSwarmAgents,
                });
                return result.summary;
              },
            });
          },
        },
      });
    } catch (e) {
      setError(
        controller.signal.aborted ? "Stopped." : e instanceof Error ? e.message : String(e),
      );
    } finally {
      clearStreamBuffer();
      finishStream();
      setMessages((prev) =>
        prev.map((message) => (message.streaming ? { ...message, streaming: false } : message)),
      );
      setBusy(false);
      abortRef.current = null;
    }
  };

  const stop = () => abortRef.current?.abort();

  const newChat = () => {
    if (busy) {
      showToast("Stop the current run first.");
      return;
    }
    const session: MobileSession = {
      id: uid("chat"),
      title: "New chat",
      messages: [],
      updatedAt: Date.now(),
    };
    setSessions((prev) => [session, ...prev]);
    setActiveSessionId(session.id);
    pendingFilesRef.current.clear();
    setSwarmAgents([]);
    setSwarmSelected("0");
    setSwarmExpanded(false);
    setHistoryPageOpen(false);
    setError(null);
  };

  /** Open the system file picker; files are staged until the message is sent. */
  const pickFiles = () =>
    new Promise<string[]>((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.multiple = true;
      input.onchange = () => {
        const files = [...(input.files ?? [])];
        for (const file of files) pendingFilesRef.current.set(file.name, file);
        resolve(files.map((file) => file.name));
      };
      input.oncancel = () => resolve([]);
      input.click();
    });

  const selectSession = (id: string) => {
    if (busy) {
      showToast("Stop the current run first.");
      return;
    }
    const session = sessions.find((entry) => entry.id === id);
    if (session?.settings?.provider || session?.settings?.model) {
      const provider = PROVIDERS.find((entry) => entry.id === session.settings?.provider);
      updateSettings({
        providerId: session.settings?.provider ?? settings.providerId,
        model: session.settings?.model ?? settings.model,
        ...(provider ? { baseUrl: provider.baseUrl } : {}),
      });
    }
    // Transient composer state belongs to the chat it was typed in.
    pendingFilesRef.current.clear();
    setSwarmAgents([]);
    setSwarmSelected("0");
    setSwarmExpanded(false);
    setActiveSessionId(id);
    setHistoryPageOpen(false);
    setError(null);
  };

  const deleteSession = (id: string) => {
    if (busy) {
      showToast("Stop the current run first.");
      return;
    }
    if (account) void deleteCloudChat(id).catch(() => undefined);
    const remaining = sessions.filter((session) => session.id !== id);
    const next =
      remaining.length > 0
        ? remaining
        : [{ id: uid("chat"), title: "New chat", messages: [], updatedAt: Date.now() }];
    setSessions(next);
    if (id === activeSessionId) setActiveSessionId(next[0].id);
  };

  return (
    <div className="relative isolate flex h-full flex-col overflow-hidden bg-app text-ink my-4">
      {reminderToast && (
        <div className="pointer-events-none fixed inset-x-3 top-14 z-50 flex items-center gap-1.5 rounded-xl border border-line bg-elevated px-3 py-2 text-[12px] text-ink shadow-lg">
          <IoAlarmOutline size={12} className="shrink-0" />
          {reminderToast}
        </div>
      )}
      {toast && (
        <div className="pointer-events-none fixed inset-x-3 top-14 z-50 rounded-xl border border-line bg-elevated px-3 py-2 text-[12px] text-ink shadow-lg">
          {toast}
        </div>
      )}
      <header className="safe-top flex items-center gap-2 px-4 pb-2">
        <BrandMark
          brand={brandForAgent(settings.providerId, settings.model)}
          name={settings.model || "Agent"}
          size={26}
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[10px] text-faint">
            {settings.model || "No model selected"}
          </p> 
        </div>
        <DropdownProfile
          name={account?.name}
          email={account?.email}
          avatarUrl={account?.avatarUrl ?? undefined}
          onOpenHistory={() => setHistoryPageOpen(true)}
          onOpenAccount={() => setAccountOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenContext={() => setCtxOpen(true)}
          trigger={
            <button
              type="button"
              aria-label="Account menu"
              title="Account menu"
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
          }
        />

      </header>

      <main className="scroll-area min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {messages.length === 0 ? (
          <div className="msg-in flex h-full flex-col items-center justify-center px-4 text-center">
            
            {/* <BlurText
              text="Ready to start working?"
              className="justify-center text-[22px] font-semibold"
              animateBy="words"
              direction="top"
              delay={80}
              stepDuration={0.35}
              blur={10}
              distance={36}
            /> */}
                <ScrambledText
              className="scrambled-text-demo"
              effect="lift"
              radius={400}
              strength={1}
              trail={0.6}
              duration={2.2}
              speed={0.5}
              scrambleChars=".:.:"
              clickBurst
              intro
            >
              The sky is the limit here.
            </ScrambledText>
            <p className="mt-1.5 max-w-xs text-[11.5px] leading-5 text-muted">
             
            </p>
            {/* <div className="mt-5 grid w-full max-w-sm grid-cols-1 gap-1.5 sm:grid-cols-2">
              {SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion.label}
                  type="button"
                  onClick={() => void send(suggestion.prompt)}
                  className="rounded-xl border border-line bg-panel px-3 py-2.5 text-left transition hover:bg-active"
                >
                  <span className="block text-[12.5px] font-medium text-ink">
                    {suggestion.label}
                  </span>
                  <span className="block text-[10.5px] text-faint">{suggestion.desc}</span>
                </button>
              ))}
            </div> */}
          </div>
        ) : (
          <div className="mx-auto flex max-w-2xl flex-col gap-2">
            {renderMessageGroups(messages, setMessageFeedback, streamQueuesRef.current)}
            {busy && (
              <div className="flex items-center gap-2 px-1 text-[12px]">
                <ThinkingIndicator words={["Thinking", "Planning", "Working"]} />
                <span className="text-[10px] tabular-nums text-faint">{busySeconds}s</span>
              </div>
            )}
            {error && (
              <p className="break-words rounded-xl border border-danger/30 bg-danger/5 px-3 py-2 text-[11px] leading-4 text-danger [overflow-wrap:anywhere]">
                {error}
              </p>
            )}
            <div ref={bottomRef} className="h-1" />
          </div>
        )}
      </main>

      {swarmAgents.length > 0 && (
        <div className="mx-auto mb-1.5 w-full max-w-2xl px-2">
          <div className="rounded-xl border border-line bg-panel/60 p-2">
            <div className="flex items-center justify-between px-1 pb-1">
              <p className="text-[9px] font-semibold uppercase tracking-[0.08em] text-faint">
                Swarm  {swarmAgents.length}
              </p>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => setSwarmExpanded(true)}
                  aria-label="Enlarge swarm view"
                  title="Enlarge"
                  className="rounded px-1.5 text-[12px] leading-none text-faint transition hover:text-ink"
                >
                  <IoExpandOutline size={12} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSwarmAgents([]);
                    setSwarmExpanded(false);
                  }}
                  aria-label="Dismiss swarm"
                  className="rounded px-1.5 text-[13px] leading-none text-faint transition hover:text-ink"
                >
                  <IoClose size={13} />
                </button>
              </div>
            </div>
            <AgentRelay
              agents={swarmAgents.map((agent, index) => ({
                id: String(index),
                name: agent.name,
                task:
                  agent.status === "running"
                    ? `${agent.tools} tools`
                    : agent.status,
                color:
                  agent.status === "done"
                    ? "var(--app-success)"
                    : agent.status === "failed"
                      ? "var(--app-danger)"
                      : "var(--app-accent)",
              }))}
              value={swarmSelected}
              onChange={setSwarmSelected}
              label="Swarm"
              width={340}
              className="mx-auto pb-6"
            />
            {(() => {
              const selected = swarmAgents[Number(swarmSelected)];
              if (!selected) return null;
              return (
                <p className="mt-1 line-clamp-2 px-1 text-[10px] leading-4 text-muted">
                  <span className="text-secondary">{selected.name}:</span>{" "}
                  {selected.report ?? selected.task}
                </p>
              );
            })()}
          </div>
        </div>
      )}

      {swarmAgents.length > 0 && swarmExpanded && (
        <div className="fixed inset-0 z-40 flex flex-col bg-app">
          <header className="safe-top flex items-center justify-between border-b border-line px-4 pb-2">
            <div className="min-w-0">
              <h1 className="text-[15px] font-medium text-ink">Agent swarm</h1>
              <p className="truncate text-[10.5px] text-faint">
                {swarmAgents.filter((agent) => agent.status === "running").length} running ·{" "}
                {swarmAgents.length} agent{swarmAgents.length === 1 ? "" : "s"}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSwarmExpanded(false)}
              className="rounded-lg bg-panel px-3 py-1.5 text-[12px] text-secondary"
            >
              <IoClose/>
            </button>
          </header>
          <div className="scroll-area min-h-0 flex-1 overflow-y-auto px-3 py-3">
            <div className="mx-auto w-full max-w-2xl">
              <div className="rounded-xl border border-line bg-panel/60 p-2">
                <AgentRelay
                  agents={swarmAgents.map((agent, index) => ({
                    id: String(index),
                    name: agent.name,
                    task:
                      agent.status === "running" ? `${agent.tools} tools` : agent.status,
                    color:
                      agent.status === "done"
                        ? "var(--app-success)"
                        : agent.status === "failed"
                          ? "var(--app-danger)"
                          : "var(--app-accent)",
                  }))}
                  value={swarmSelected}
                  onChange={setSwarmSelected}
                  label="Swarm"
                  width={Math.min(520, Math.max(280, window.innerWidth - 72))}
                  className="mx-auto pb-6"
                />
              </div>

              <div className="mt-3 flex flex-col gap-1.5">
                {swarmAgents.map((agent, index) => {
                  const selected = String(index) === swarmSelected;
                  return (
                    <button
                      key={`${agent.name}-${index}`}
                      type="button"
                      onClick={() => setSwarmSelected(String(index))}
                      className={`rounded-xl border p-3 text-left transition ${
                        selected
                          ? "border-accent bg-accent-soft"
                          : "border-line bg-panel hover:bg-active"
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                            agent.status === "done"
                              ? "bg-success"
                              : agent.status === "failed"
                                ? "bg-danger"
                                : "animate-pulse bg-accent"
                          }`}
                        />
                        <span className="min-w-0 truncate text-[12.5px] font-medium text-ink">
                          {agent.name}
                        </span>
                        {agent.specialty && (
                          <span className="shrink-0 rounded bg-app px-1.5 py-0.5 text-[8.5px] uppercase tracking-wide text-faint">
                            {agent.specialty}
                          </span>
                        )}
                        <span className="ml-auto shrink-0 text-[9.5px] text-faint">
                          {agent.tools} tools · {agent.status}
                        </span>
                      </div>
                      <p className="mt-1 text-[10.5px] leading-4 text-muted">
                        {agent.task}
                      </p>
                      {agent.report && (
                        <p className="mt-1.5 whitespace-pre-wrap text-[11px] leading-5 text-secondary">
                          {agent.report}
                        </p>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      <footer className="safe-bottom bg-(--fill-0) px-2 pt-2">
      
        <div className="mx-auto max-w-2xl">
        <BorderBeam size = "line" className="overflow-visible!">
          <AIComposer
            key={activeSessionId}
            placeholder="...."
            busy={busy}
            onSend={(text, detail) => {
              void (async () => {
                const files = detail.attachmentItems
                  .map((item) => pendingFilesRef.current.get(item.path))
                  .filter((file): file is File => !!file);
                for (const item of detail.attachmentItems) {
                  pendingFilesRef.current.delete(item.path);
                }
                let attachments: FileAttachment[] = [];
                if (files.length > 0) {
                  const { toAttachment } = await import("./attachments");
                  attachments = await Promise.all(files.map(toAttachment));
                }
                void send(text, attachments);
              })();
            }}
            onAttach={() => pickFiles()}
            onTranscribe={(audio) => transcribeAudio(audio, settings)}
            onStop={stop}
            models={modelOptions}
            defaultModel={`${settings.providerId}:${settings.model}`}
            onModelChange={selectModel}
            defaultEffort="Medium"
            maxInputHeight={uiSettings.composerMaxHeight}
            inputDeviceId={uiSettings.inputDeviceId}
            ctrlEnterToSend={!uiSettings.enterToSend}
            className={`w-full ${uiSettings.customComposerBackground ? "composer-custom" : ""}`}
          />
          </BorderBeam>
          <p className="pb-1 pt-1 mx-5 text-[9px] text-faint">
            Ai can make mistakes. Verify important info
          </p>
        </div>
        
      </footer>

      {historyPageOpen && (
        <div className="fixed inset-0 z-40 flex flex-col bg-app">
          <header className="safe-top flex items-center gap-2  px-3 pb-2">
            <button
              type="button"
              onClick={() => setHistoryPageOpen(false)}
              aria-label="Back to chat"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-panel text-secondary"
            >
              <IoChevronBack size={15} />
            </button>
            <div className="min-w-0 flex-1">
              <input
                value={historyQuery}
                onChange={(event) => setHistoryQuery(event.target.value)}
                placeholder="Search chats"
                aria-label="Search chats"
                spellCheck={false}
                className="h-8 w-full rounded-lg bg-panel px-2.5 text-[12px] text-ink outline-none placeholder:text-faint"
              />
              {/* <p className="truncate text-[10.5px] text-faint">
                {sessions.length} conversation{sessions.length === 1 ? "" : "s"} · saved on this
                device
              </p> */}
            </div>
            <button
              type="button"
              onClick={newChat}
              className="shrink-0 rounded-lg  px-2.5 py-1.5 text-[11.5px] font-medium text-on-accent"
            >
              <IoAdd size = {15}/>
            </button>
          </header>
          <div className="scroll-area min-h-0 flex-1 overflow-y-auto px-3 py-3">
            <div className="mx-auto flex w-full max-w-2xl flex-col gap-3">
              {filteredHistory.length === 0 ? (
                <p className="px-3 py-8 text-center text-[11.5px] text-muted">
                  No chats match “{historyQuery.trim()}”.
                </p>
              ) : (
                <LineSidebar
                  key={activeSessionId}
                  items={filteredHistory.map((session) => session.title || "Untitled chat")}
                  defaultActive={Math.max(
                    0,
                    filteredHistory.findIndex((session) => session.id === activeSessionId),
                  )}
                  onItemClick={(index) => {
                    const session = filteredHistory[index];
                    if (session) {
                      selectSession(session.id);
                      setHistoryPageOpen(false);
                    }
                  }}
                  accentColor="var(--app-accent)"
                  textColor="var(--app-secondary)"
                  markerColor="var(--app-faint)"
                  fontSize={0.95}
                  itemGap={12}
                  markerLength={28}
                  markerGap={8}
                  maxShift={18}
                  proximityRadius={80}
                  className="w-full"
                />
              )}
              {activeSession && (
                <div className="flex items-center justify-between gap-2 rounded-xl  px-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-[12px] text-ink">{activeSession.title}</p>
                    <p className="text-[10px] text-faint">
                      {activeSession.messages.length} message
                      {activeSession.messages.length === 1 ? "" : "s"} ·{" "}
                      {new Date(activeSession.updatedAt).toLocaleString()}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteSession(activeSession.id)}
                    className="flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-[11px] text-danger transition hover:bg-panel"
                  >
                    <IoTrashOutline size={13} />
                    Delete
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {ctxOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end bg-black/55 sm:items-center sm:justify-center"
          onClick={() => setCtxOpen(false)}
        >
          <div
            className="safe-bottom max-h-[88vh] w-full overflow-y-auto rounded-t-3xl border-t border-line-strong bg-elevated p-3 sm:max-w-lg sm:rounded-3xl sm:border"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-1">
              <p className="text-[12.5px] font-medium text-ink">Context window</p>
              <button
                type="button"
                onClick={() => setCtxOpen(false)}
                aria-label="Close context window"
                className="flex h-7 w-7 items-center justify-center rounded-md text-faint transition hover:bg-panel hover:text-ink"
              >
                <IoClose size={14} />
              </button>
            </div>
            <ContextWindowVisualizer
              modelName={`${settings.model} · ${formatTokens(contextMax)}${
                contextSource === "estimate" ? " ≈" : ""
              }`}
              maxTokens={contextMax}
              segments={contextSegments}
              settings={{ provider: settings.providerId, model: settings.model }}
              onModelChange={selectModel}
            />
          </div>
        </div>
      )}

      <ApprovalSheet call={pendingApproval} onDecide={decideApproval} />
      <AskUserSheet
        key={pendingQuestion?.question ?? "none"}
        request={pendingQuestion}
        onSubmit={answerQuestion}
      />
      <Suspense fallback={null}>
        <SettingsPanel
          open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        ui={uiSettings}
        onUiChange={updateUiSettings}
        settings={settings}
        onSettingsChange={updateSettings}
        account={account}
        accountProfile={accountProfile}
        accountLoading={accountLoading}
        onAccountRefresh={() => void refreshAccount()}
        onClearChats={() => {
          if (busy) {
            showToast("Stop the current run first.");
            return;
          }
          if (account) {
            for (const session of sessions) void deleteCloudChat(session.id).catch(() => undefined);
            pushedChatsRef.current.clear();
          }
          const session: MobileSession = {
            id: uid("chat"),
            title: "New chat",
            messages: [],
            updatedAt: Date.now(),
          };
          setSessions([session]);
          setActiveSessionId(session.id);
        }}
        onResetSettings={() => {
          localStorage.removeItem("struct-mobile.settings.v1");
          localStorage.removeItem("struct-mobile.ui-settings.v1");
          setSettings(loadSettings());
          setUiSettings(loadUiSettings());
        }}
        />
      </Suspense>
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
