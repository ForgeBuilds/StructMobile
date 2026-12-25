import { useEffect, useMemo, useState, type ReactNode } from "react";
import CanvasJSReact from "@canvasjs/react-charts";
import {
  IoChatbubblesOutline,
  IoChevronBack,
  IoChevronForward,
  IoClose,
  IoColorPaletteOutline,
  IoExtensionPuzzle,
  IoFlashOutline,
  IoGlobe,
  IoHardwareChipOutline,
  IoInformationCircleOutline,
  IoKeypadOutline,
  IoLinkOutline,
  IoOpenOutline,
  IoPersonCircleOutline,
  IoShieldCheckmarkOutline,
  IoStatsChartOutline,
} from "react-icons/io5";
import AccountSection from "./AccountSection";
import { PROVIDERS, providerFetch } from "../providers";
import type { ProviderSettings, ToolCategory } from "../types";
import type { NeoUser, Profile } from "../lib/auth";
import type { MobileUiSettings } from "../mobileSettings";
import { ACCENT_SWATCHES } from "../mobileSettings";
import { LANGUAGE_OPTIONS, languageCoverage, setActiveLanguage, useTranslation } from "../i18n";
import { TOOL_SPECS } from "../tools/registry";
import { formatTokens, getUsage, hydrateUsageFromRust, last7Days, resetUsage, todayUsage } from "../tokenUsage";
import { deleteAllCloudData } from "../lib/cloudSync";
import { clearNotes, loadNotes, loadSessions } from "../store";
import { connectGitHub, disconnectGitHub, githubAuth, hydrateGitHubAuth } from "../plugins";
import { fetchRemoteKey, removeRemoteKey, saveRemoteKey } from "../lib/byok";
import { toDesktopProvider } from "../lib/cloudSync";
import { forgetFactAsync, loadFactsAsync, type MemoryFact } from "../memory";
import {
  addConnector,
  beginAuth,
  completeAuth,
  loadConnectors,
  removeConnector,
  setConnectorToken,
} from "../connectors";
import { CONNECTOR_PRESETS } from "../connectorCatalog";
import { openExternal } from "../tools/native";
import appIcon from "../assets/images/icon.png";

type SectionId =
  | "account"
  | "appearance"
  | "ai"
  | "agent"
  | "chat"
  | "tools"
  | "plugins"
  | "connectors"
  | "dashboard"
  | "shortcuts"
  | "data"
  | "about";

interface SectionMeta {
  id: SectionId;
  label: string;
  hint: string;
  /** Translation keys (English literals above are the fallback). */
  labelKey: string;
  hintKey: string;
  group: "Personal" | "Workspace" | "AI" | "System";
  icon: ReactNode;
}

const SECTIONS: SectionMeta[] = [
  { id: "account", label: "Account", hint: "Profile, sync and signed-in devices", labelKey: "settings.account", hintKey: "settings.hintAccount", group: "Personal", icon: <IoPersonCircleOutline size={16} /> },
  { id: "appearance", label: "Appearance", hint: "Theme, accent, type and motion", labelKey: "settings.appearance", hintKey: "settings.hintAppearance", group: "Workspace", icon: <IoColorPaletteOutline size={16} /> },
  { id: "chat", label: "Chat & Composer", hint: "Sending, approvals and the prompt bar", labelKey: "settings.chat", hintKey: "settings.hintChat", group: "Workspace", icon: <IoChatbubblesOutline size={16} /> },
  { id: "tools", label: "Device tools", hint: "What the agent can do on this phone", labelKey: "settings.deviceTools", hintKey: "settings.hintTools", group: "Workspace", icon: <IoFlashOutline size={16} /> },
  { id: "plugins", label: "Plugins", hint: "Connected services and integrations", labelKey: "settings.labelPlugins", hintKey: "settings.hintPlugins", group: "Workspace", icon: <IoExtensionPuzzle size={16} /> },
  { id: "connectors", label: "Connectors", hint: "OAuth apps, tokens and service links", labelKey: "settings.connectors", hintKey: "settings.hintConnectors", group: "Workspace", icon: <IoLinkOutline size={16} /> },
  { id: "shortcuts", label: "Shortcuts", hint: "Keys and gestures at a glance", labelKey: "settings.shortcuts", hintKey: "settings.hintShortcuts", group: "Workspace", icon: <IoKeypadOutline size={16} /> },
  { id: "ai", label: "AI Providers", hint: "Provider, endpoint, model and key", labelKey: "settings.aiProviders", hintKey: "settings.hintAi", group: "AI", icon: <IoHardwareChipOutline size={16} /> },
  { id: "agent", label: "Agent", hint: "Approvals and tool permissions", labelKey: "settings.agent", hintKey: "settings.hintAgent", group: "AI", icon: <IoGlobe size={16} /> },
  { id: "dashboard", label: "Dashboard", hint: "Token usage on this device", labelKey: "settings.dashboard", hintKey: "settings.hintDashboard", group: "AI", icon: <IoStatsChartOutline size={16} /> },
  { id: "data", label: "Privacy & Data", hint: "Local and cloud data", labelKey: "settings.privacy", hintKey: "settings.hintPrivacy", group: "System", icon: <IoShieldCheckmarkOutline size={16} /> },
  { id: "about", label: "About", hint: "Version, stack and links", labelKey: "settings.about", hintKey: "settings.hintAbout", group: "System", icon: <IoInformationCircleOutline size={16} /> },
];

const GROUPS: Array<SectionMeta["group"]> = ["Personal", "Workspace", "AI", "System"];

/** Quick starting points for custom app backgrounds (dark + soft light). */
const BG_PRESETS = [
  "#000000",
  "#0b0f14",
  "#101418",
  "#16110d",
  "#0d1512",
  "#ececec",
  "#e9e4da",
  "#e6edf5",
];

/** Prompt-bar backgrounds that keep the composer readable. */
const COMPOSER_PRESETS = ["#0b0b0b", "#151515", "#1d1a2b", "#0d1a14", "#e3e3e3", "#eee7da"];

/** Token split ring, migrated from the desktop dashboard. */
function TokenShareRing({
  label,
  tokens,
  percent,
  color,
}: {
  label: string;
  tokens: number;
  percent: number;
  color: string;
}) {
  const radius = 30;
  const circumference = 2 * Math.PI * radius;
  const boundedPercent = Math.max(0, Math.min(100, percent));
  return (
    <div
      className="flex items-center gap-2 rounded-xl bg-app px-2.5 py-2"
      role="img"
      aria-label={`${label}: ${boundedPercent}%, ${tokens.toLocaleString()} tokens`}
    >
      <svg viewBox="0 0 72 72" className="h-16 w-16 shrink-0 -rotate-90">
        <circle cx="36" cy="36" r={radius} fill="none" stroke="var(--fill-3)" strokeWidth="7" />
        <circle
          cx="36"
          cy="36"
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth="7"
          strokeLinecap="round"
          strokeDasharray={`${(circumference * boundedPercent) / 100} ${circumference}`}
        />
        <text
          x="36"
          y="36"
          dominantBaseline="central"
          textAnchor="middle"
          fill="var(--app-ink)"
          fontSize="13"
          fontWeight="600"
          transform="rotate(90 36 36)"
        >
          {boundedPercent}%
        </text>
      </svg>
      <div className="min-w-0">
        <p className="truncate text-[10px] text-muted">{label}</p>
        <p className="mt-0.5 text-[12.5px] font-semibold tabular-nums text-ink">
          {formatTokens(tokens)}
        </p>
      </div>
    </div>
  );
}

const CanvasJSChart = CanvasJSReact.CanvasJSChart;

/** CanvasJS pie of the last 7 days' token usage (same chart as desktop). */
function TokenUsageChart({
  days,
  chartLabel,
  totalLabel,
  emptyLabel,
}: {
  days: Array<{ date: string; input: number; output: number }>;
  chartLabel: string;
  totalLabel: string;
  emptyLabel: string;
}) {
  const weekTotal = days.reduce((sum, day) => sum + day.input + day.output, 0);
  const empty = weekTotal === 0;
  const light = document.documentElement.dataset.theme === "light";
  const options = useMemo(
    () => ({
      animationEnabled: true,
      theme: light ? "light2" : "dark2",
      backgroundColor: "transparent",
      height: 210,
      title: {
        text: chartLabel,
        fontSize: 12,
        fontColor: light ? "#4d4d4d" : "#a1a1a1",
        fontWeight: "normal",
      },
      legend: { fontSize: 10, fontColor: light ? "#4d4d4d" : "#a1a1a1", markerSize: 6 },
      data: [
        {
          type: "pie",
          indexLabel: "{label}: {y}%",
          indexLabelFontSize: 10,
          dataPoints: days.map((day) => ({
            y: day.input + day.output,
            label: new Date(`${day.date}T00:00:00`).toLocaleDateString(undefined, {
              weekday: "short",
            }),
          })),
        },
      ],
    }),
    [days, chartLabel, light],
  );

  return (
    <div className="rounded-xl bg-app px-2 py-2">
      <div className="mb-1 flex items-center justify-between text-[10px] text-muted">
        <span className="flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-accent" />
          {totalLabel}
        </span>
        <span className="tabular-nums">{formatTokens(weekTotal)}</span>
      </div>
      {empty ? (
        <p className="py-10 text-center text-[10.5px] text-faint">{emptyLabel}</p>
      ) : (
        <CanvasJSChart options={options} containerProps={{ width: "100%", height: "210px" }} />
      )}
    </div>
  );
}

const inputClass =
  "h-11 w-full min-w-0 rounded-2xl border border-line/70 bg-panel px-3.5 text-[13px] text-ink outline-none transition placeholder:text-faint focus:border-accent/70 focus:ring-2 focus:ring-accent/10 ";

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-5">
      <div className="mb-2 mt-6 flex items-center gap-3 first:mt-0">
        <p className="select-none text-[10px] font-bold uppercase tracking-[0.16em] text-faint">
          {title}
        </p>
        <span aria-hidden className="h-px min-w-6 flex-1 bg-line/70" />
      </div>
      <div className="overflow-hidden rounded-2xl border border-line/70 bg-panel/55">{children}</div>
    </section>
  );
}

function Row({
  title,
  description,
  children,
  stacked = false,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
  stacked?: boolean;
}) {
  return (
    <div
      className={`flex gap-3 border-b border-line/50 px-4 py-3.5 last:border-b-0 ${
        stacked ? "flex-col" : "flex-col sm:flex-row sm:items-center sm:justify-between"
      }`}
    >
      <div className="min-w-0 max-w-xl">
        <p className="text-[13.5px] font-semibold text-ink">{title}</p>
        {description && (
          <p className="mt-1 text-[11.5px] leading-[1.55] text-muted">{description}</p>
        )}
      </div>
      {children && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 sm:ml-4">{children}</div>
      )}
    </div>
  );
}

function Toggle({ checked, onChange }: { checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
        checked ? "bg-accent" : "bg-active"
      }`}
    >
      <span
        className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${
          checked ? "left-[18px]" : "left-0.5"
        }`}
      />
    </button>
  );
}

function Slider({
  value,
  min,
  max,
  step,
  unit,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  onChange: (value: number) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="w-28 accent-[var(--app-accent)]"
      />
      <span className="w-10 text-right text-[10.5px] tabular-nums text-secondary">
        {value}
        {unit ?? ""}
      </span>
    </div>
  );
}

function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: Array<{ id: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex shrink-0 rounded-xl border border-line/70 bg-app p-0.5">
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          onClick={() => onChange(option.id)}
          className={`rounded-[9px] px-2.5 py-1.5 text-[11px] transition ${
            value === option.id
              ? "bg-accent text-on-accent shadow-sm"
              : "text-secondary hover:bg-panel"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function QuietButton({
  children,
  onClick,
  danger = false,
}: {
  children: ReactNode;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-xl border border-line/70 bg-app px-3 py-1.5 text-[11px] font-medium transition hover:border-accent/50 hover:bg-active ${
        danger ? "text-danger" : "text-secondary"
      }`}
    >
      {children}
    </button>
  );
}

const TOOL_CATEGORY_META: Array<{ id: ToolCategory; label: string; description: string }> = [
  { id: "device", label: "Device access", description: "Clipboard, location, vibration, notes and device info." },
  { id: "communication", label: "Communication", description: "Notifications, sharing and the mail app." },
  { id: "network", label: "Network", description: "Opening links and GitHub requests." },
  { id: "app", label: "App data", description: "Saved notes and asking you a question." },
  { id: "swarm", label: "Agent swarms", description: "Let the agent delegate to named sub-agents." },
];

export interface SettingsPanelProps {
  open: boolean;
  onClose: () => void;
  ui: MobileUiSettings;
  onUiChange: (patch: Partial<MobileUiSettings>) => void;
  settings: ProviderSettings;
  onSettingsChange: (patch: Partial<ProviderSettings>) => void;
  account: NeoUser | null;
  accountProfile: Profile | null;
  accountLoading: boolean;
  onAccountRefresh: () => void;
  onClearChats: () => void;
  onResetSettings: () => void;
}

export default function SettingsPanel({
  open,
  onClose,
  ui,
  onUiChange,
  settings,
  onSettingsChange,
  account,
  accountProfile,
  accountLoading,
  onAccountRefresh,
  onClearChats,
  onResetSettings,
}: SettingsPanelProps) {
  const [section, setSection] = useState<SectionId | null>(null);
  const [query, setQuery] = useState("");
  const [usageTick, setUsageTick] = useState(0);
  const [dataMsg, setDataMsg] = useState("");
  const [githubLogin, setGithubLogin] = useState<string | null>(
    () => githubAuth()?.login ?? null,
  );
  const [githubToken, setGithubToken] = useState("");
  const [githubBusy, setGithubBusy] = useState(false);
  const [githubError, setGithubError] = useState("");
  const [githubNotice, setGithubNotice] = useState("");
  const [testBusy, setTestBusy] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [micTest, setMicTest] = useState<{ busy: boolean; message: string }>({
    busy: false,
    message: "",
  });
  const [keyDraft, setKeyDraft] = useState("");
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyState, setKeyState] = useState<"none" | "checking" | "stored">("none");
  const [keyMsg, setKeyMsg] = useState("");
  const [memoryVersion, setMemoryVersion] = useState(0);
  const [facts, setFacts] = useState<MemoryFact[]>([]);
  const [connectorsVersion, setConnectorsVersion] = useState(0);
  const [connectorDraft, setConnectorDraft] = useState({
    name: "",
    authUrl: "",
    tokenUrl: "",
    clientId: "",
    scopes: "",
    baseUrl: "",
    redirectUri: "",
  });
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [tokenTarget, setTokenTarget] = useState<string | null>(null);
  const [tokenDrafts, setTokenDrafts] = useState<Record<string, string>>({});
  const [callbackDrafts, setCallbackDrafts] = useState<Record<string, string>>({});
  const [connectorMsg, setConnectorMsg] = useState("");
  const { t, language } = useTranslation();
  void usageTick;

  // Signed-in keys live in the account: mirror the stored one into memory.
  useEffect(() => {
    if (!account) {
      setKeyState("none");
      return;
    }
    let alive = true;
    setKeyState("checking");
    void fetchRemoteKey(toDesktopProvider(settings.providerId))
      .then((key) => {
        if (!alive) return;
        setKeyState(key ? "stored" : "none");
        if (key) onSettingsChange({ apiKey: key });
      })
      .catch(() => {
        if (alive) setKeyState("none");
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refetch only when the account/provider changes
  }, [account, settings.providerId]);

  // Memory is Rust-backed on device, so load it asynchronously.
  useEffect(() => {
    let alive = true;
    void loadFactsAsync().then((rows) => {
      if (alive) setFacts(rows);
    });
    return () => {
      alive = false;
    };
  }, [memoryVersion]);

  // GitHub auth lives in Rust; adopt it once on mount.
  useEffect(() => {
    let alive = true;
    void hydrateGitHubAuth().then((login) => {
      if (alive) setGithubLogin(login);
    });
    return () => {
      alive = false;
    };
  }, []);

  // Microphone list for Settings → Chat (labels need mic permission once).
  useEffect(() => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    let alive = true;
    const refresh = () => {
      void navigator.mediaDevices.enumerateDevices().then((devices) => {
        if (alive) setAudioInputs(devices.filter((device) => device.kind === "audioinput"));
      });
    };
    refresh();
    navigator.mediaDevices.addEventListener?.("devicechange", refresh);
    return () => {
      alive = false;
      navigator.mediaDevices.removeEventListener?.("devicechange", refresh);
    };
  }, []);

  // Dashboard: hydrate the Rust-owned usage store and refresh live.
  useEffect(() => {
    if (section !== "dashboard") return;
    let alive = true;
    void hydrateUsageFromRust().then(() => {
      if (alive) setUsageTick((value) => value + 1);
    });
    const timer = window.setInterval(() => setUsageTick((value) => value + 1), 2000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [section]);

  if (!open) return null;

  /** Record 3s from the selected mic and report its peak level. */
  const testMicrophone = async () => {
    setMicTest({ busy: true, message: "Recording 3 seconds…" });
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: ui.inputDeviceId ? { deviceId: { exact: ui.inputDeviceId } } : true,
      });
      const context = new AudioContext();
      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      const data = new Uint8Array(analyser.fftSize);
      let peak = 0;
      const started = performance.now();
      await new Promise<void>((resolve) => {
        const tick = () => {
          analyser.getByteTimeDomainData(data);
          let sum = 0;
          for (const value of data) {
            const normalized = (value - 128) / 128;
            sum += normalized * normalized;
          }
          peak = Math.max(peak, Math.sqrt(sum / data.length));
          if (performance.now() - started > 3000) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      await context.close();
      setMicTest({
        busy: false,
        message:
          peak > 0.02
            ? `Peak level ${peak.toFixed(3)} – the mic is picking you up.`
            : peak > 0.004
              ? `Peak level ${peak.toFixed(3)} – quiet; try another mic or raise the input volume.`
              : `Peak level ${peak.toFixed(3)} – almost silent; this device isn't capturing your voice.`,
      });
    } catch (error) {
      setMicTest({
        busy: false,
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      stream?.getTracks().forEach((track) => track.stop());
    }
  };

  const connectors = loadConnectors();
  void connectorsVersion;

  const addOAuthConnector = () => {
    const name = connectorDraft.name.trim();
    const authUrl = connectorDraft.authUrl.trim();
    const tokenUrl = connectorDraft.tokenUrl.trim();
    const clientId = connectorDraft.clientId.trim();
    if (!name || !authUrl || !tokenUrl || !clientId) {
      setConnectorMsg("Name, authorization URL, token URL and client ID are required.");
      return;
    }
    addConnector({
      name,
      authUrl,
      tokenUrl,
      clientId,
      scopes: connectorDraft.scopes.trim(),
      baseUrl: connectorDraft.baseUrl.trim(),
      redirectUri: connectorDraft.redirectUri.trim() || undefined,
    });
    setConnectorDraft({ name: "", authUrl: "", tokenUrl: "", clientId: "", scopes: "", baseUrl: "", redirectUri: "" });
    setConnectorMsg(`Added ${name}.`);
    setConnectorsVersion((value) => value + 1);
  };

  const startConnectorAuth = async (id: string) => {
    try {
      const url = await beginAuth(id);
      setConnectingId(id);
      setConnectorMsg("");
      await openExternal(url);
    } catch (error) {
      setConnectorMsg(error instanceof Error ? error.message : String(error));
    }
  };

  const finishConnectorAuth = async (id: string) => {
    try {
      await completeAuth(id, callbackDrafts[id] ?? "");
      setConnectorMsg("Connector connected.");
      setConnectingId(null);
      setCallbackDrafts((prev) => ({ ...prev, [id]: "" }));
      setConnectorsVersion((value) => value + 1);
    } catch (error) {
      setConnectorMsg(error instanceof Error ? error.message : String(error));
    }
  };

  /** Persist the provider key in the account (never on disk when signed in). */
  const saveKeyToAccount = async () => {
    const value = keyDraft.trim();
    if (!value) return;
    setKeyBusy(true);
    setKeyMsg("");
    try {
      await saveRemoteKey(toDesktopProvider(settings.providerId), value);
      onSettingsChange({ apiKey: value });
      setKeyState("stored");
      setKeyDraft("");
      setKeyMsg("Key saved to your account.");
    } catch (error) {
      setKeyMsg(error instanceof Error ? error.message : String(error));
    } finally {
      setKeyBusy(false);
    }
  };

  const removeKeyFromAccount = async () => {
    setKeyBusy(true);
    setKeyMsg("");
    try {
      await removeRemoteKey(toDesktopProvider(settings.providerId));
      onSettingsChange({ apiKey: "" });
      setKeyState("none");
      setKeyMsg("Key removed from your account.");
    } catch (error) {
      setKeyMsg(error instanceof Error ? error.message : String(error));
    } finally {
      setKeyBusy(false);
    }
  };

  /** Probe the configured endpoint's /models list with the current key. */
  const testConnection = async () => {
    setTestBusy(true);
    setTestResult(null);
    try {
      const base = settings.baseUrl.trim().replace(/\/+$/, "");
      if (!base) throw new Error("Set an API base URL first.");
      const response = await providerFetch(`${base}/models`, {
        headers: settings.apiKey.trim()
          ? { Authorization: `Bearer ${settings.apiKey.trim()}` }
          : {},
      });
      if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`);
      const data = (await response.json().catch(() => null)) as
        | { data?: unknown[]; models?: unknown[] }
        | null;
      const count = Array.isArray(data?.data)
        ? data.data.length
        : Array.isArray(data?.models)
          ? data.models.length
          : 0;
      setTestResult({
        ok: true,
        message: `Connected${count ? ` · ${count} model${count === 1 ? "" : "s"}` : ""}.`,
      });
    } catch (error) {
      setTestResult({
        ok: false,
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setTestBusy(false);
    }
  };

  const active = section ? SECTIONS.find((item) => item.id === section) ?? null : null;
  const normalized = query.trim().toLowerCase();
  const filtered = normalized
    ? SECTIONS.filter((item) =>
        `${t(item.labelKey)} ${t(item.hintKey)} ${item.group}`.toLowerCase().includes(normalized),
      )
    : SECTIONS;

  const setPermission = (category: ToolCategory, value: boolean) =>
    onUiChange({ toolPermissions: { ...ui.toolPermissions, [category]: value } });

  const usage = getUsage();
  const today = todayUsage();

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-app">
      <header className="safe-top flex items-center gap-3 border-b border-line/60 bg-app/95 pb-3 backdrop-blur-xl">
        {active && (
          <button
            type="button"
            onClick={() => setSection(null)}
            aria-label="Back to settings"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line/70 bg-panel text-secondary"
          >
            <IoChevronBack size={15} />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[17px] font-semibold tracking-tight text-ink">
            {active ? t(active.labelKey) : t("app.settings")}
          </h1>
          <p className="mt-0.5 truncate text-[11px] text-faint">
            {active ? t(active.hintKey) : "Account, appearance, AI, agent and data"}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close settings"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line/70 bg-panel text-secondary"
        >
          <IoClose size={16}/>
        </button>
      </header>

      <div className="scroll-area min-h-0 flex-1 overflow-y-auto pb-[max(env(safe-area-inset-bottom),0.75rem)]">
        {!active ? (
          <div className="mx-auto w-full max-w-3xl px-4 py-5">
            <input
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search settings"
              spellCheck={false}
              aria-label="Search settings"
              className={`${inputClass} sticky top-0`}
            />
            {filtered.length === 0 && (
              <p className="rounded-2xl border border-line/70 bg-panel px-4 py-10 text-center text-[12px] text-muted">
                No settings match “{query.trim()}”.
              </p>
            )}
            {GROUPS.map((group) => {
              const items = filtered.filter((item) => item.group === group);
              if (items.length === 0) return null;
              return (
                <section key={group} className="mt-6 first:mt-5">
                  <p className="mb-2 px-1 text-[10px] font-bold uppercase tracking-[0.16em] text-faint">
                    {group}
                  </p>
                  <div className="overflow-hidden rounded-2xl border border-line/70 bg-panel/55">
                    {items.map((item, index) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setSection(item.id)}
                        className={`flex w-full items-center gap-3 px-4 py-3.5 text-left transition hover:bg-elevated/60 active:bg-active ${
                          index > 0 ? "border-t border-line/50" : ""
                        }`}
                      >
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-app text-secondary">
                          {item.icon}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-[13.5px] font-semibold text-ink">{t(item.labelKey)}</span>
                          <span className="block truncate text-[10.5px] text-faint">
                            {t(item.hintKey)}
                          </span>
                        </span>
                        <span aria-hidden className="shrink-0 text-[12px] text-faint">
                          <IoChevronForward size={12} />
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        ) : (
          <div className="mx-auto w-full max-w-3xl px-4 py-5">
            {section === "account" && (
              <AccountSection
                account={account}
                profile={accountProfile}
                authLoading={accountLoading}
                onAccountRefresh={onAccountRefresh}
              />
            )}

            {section === "appearance" && (
              <>
                <Group title="Theme">
                  <Row title="Appearance" description="Follow the system or force a mode.">
                    <Segmented
                      value={ui.themeMode}
                      onChange={(themeMode) => onUiChange({ themeMode })}
                      options={[
                        { id: "system", label: "Auto" },
                        { id: "dark", label: "Dark" },
                        { id: "light", label: "Light" },
                      ]}
                    />
                  </Row>
                </Group>
                <Group title="Accent">
                  <div className="flex flex-wrap items-center gap-2 px-3 py-3">
                    {ACCENT_SWATCHES.map((swatch) => (
                      <button
                        key={swatch.value}
                        type="button"
                        title={swatch.label}
                        aria-label={swatch.label}
                        onClick={() => onUiChange({ accent: swatch.value })}
                        className={`h-6 w-6 rounded-full border transition ${
                          ui.accent === swatch.value
                            ? "border-ink"
                            : "border-line-strong hover:border-muted"
                        }`}
                        style={{ background: swatch.value }}
                      />
                    ))}
                    <input
                      type="color"
                      aria-label="Custom accent"
                      value={ui.accent}
                      onChange={(event) => onUiChange({ accent: event.target.value })}
                      className="h-7 w-9 cursor-pointer rounded border border-line bg-transparent p-0.5"
                    />
                  </div>
                </Group>
                <Group title="Backgrounds">
                  <Row
                    title="App background"
                    description="Overrides the theme surfaces; ink and borders adapt."
                    stacked
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      {BG_PRESETS.map((color) => (
                        <button
                          key={color}
                          type="button"
                          title={color}
                          aria-label={`Background ${color}`}
                          onClick={() => onUiChange({ customBackground: color })}
                          className={`h-6 w-6 rounded-full border transition ${
                            ui.customBackground === color
                              ? "border-ink"
                              : "border-line-strong hover:border-muted"
                          }`}
                          style={{ background: color }}
                        />
                      ))}
                      <input
                        type="color"
                        aria-label="Custom background"
                        value={
                          ui.customBackground ??
                          (document.documentElement.dataset.theme === "light"
                            ? "#ececec"
                            : "#000000")
                        }
                        onChange={(event) =>
                          onUiChange({ customBackground: event.target.value })
                        }
                        className="h-7 w-9 cursor-pointer rounded border border-line bg-transparent p-0.5"
                      />
                      {ui.customBackground && (
                        <QuietButton onClick={() => onUiChange({ customBackground: null })}>
                          Reset
                        </QuietButton>
                      )}
                    </div>
                  </Row>
                  <Row
                    title="Input field bg"
                    description="Text, icons and pills stay readable on top."
                    stacked
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      {COMPOSER_PRESETS.map((color) => (
                        <button
                          key={color}
                          type="button"
                          title={color}
                          aria-label={`Prompt bar ${color}`}
                          onClick={() => onUiChange({ customComposerBackground: color })}
                          className={`h-6 w-6 rounded-full border transition ${
                            ui.customComposerBackground === color
                              ? "border-ink"
                              : "border-line-strong hover:border-muted"
                          }`}
                          style={{ background: color }}
                        />
                      ))}
                      <input
                        type="color"
                        aria-label="Custom prompt bar background"
                        value={ui.customComposerBackground ?? "#0b0b0b"}
                        onChange={(event) =>
                          onUiChange({ customComposerBackground: event.target.value })
                        }
                        className="h-7 w-9 cursor-pointer rounded border border-line bg-transparent p-0.5"
                      />
                      {ui.customComposerBackground && (
                        <QuietButton
                          onClick={() => onUiChange({ customComposerBackground: null })}
                        >
                          Match app
                        </QuietButton>
                      )}
                    </div>
                  </Row>
                </Group>
                <Group title="Language">
                  <Row
                    title="Interface language"
                    description="Applies immediately. Missing strings fall back to English."
                  >
                    <select
                      value={language}
                      onChange={(event) => setActiveLanguage(event.target.value)}
                      className="ui-select w-40"
                    >
                      {LANGUAGE_OPTIONS.map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </select>
                  </Row>
                  <p className="px-2 pb-3 text-[10px] leading-4 text-faint">
                    {language === "English"
                      ? "English is the source language."
                      : `${Math.round(languageCoverage(language) * 100)}% translated · missing strings fall back to English.`}
                  </p>
                </Group>
                <Group title="Type & motion">
                  <Row title="Interface font" description="Applies to the whole app.">
                    <select
                      value={ui.uiFont}
                      onChange={(event) =>
                        onUiChange({ uiFont: event.target.value as MobileUiSettings["uiFont"] })
                      }
                      className="ui-select w-40"
                    >
                      <option value="system">System</option>
                      <option value="rounded">Rounded</option>
                      <option value="serif">Serif</option>
                      <option value="mono">Mono</option>
                    </select>
                  </Row>
                  <Row title="Chat font size" description="Message text on this device.">
                    <Slider
                      value={ui.chatFontSize}
                      min={11}
                      max={20}
                      step={0.5}
                      unit="px"
                      onChange={(chatFontSize) => onUiChange({ chatFontSize })}
                    />
                  </Row>
                  <Row title="Line height" description="Spacing between lines of a reply.">
                    <Slider
                      value={ui.chatLineHeight}
                      min={1.1}
                      max={2.2}
                      step={0.05}
                      onChange={(chatLineHeight) => onUiChange({ chatLineHeight })}
                    />
                  </Row>
                  <Row title="Reduce motion" description="Turns off animations and transitions.">
                    <Toggle
                      checked={ui.reduceMotion}
                      onChange={(reduceMotion) => onUiChange({ reduceMotion })}
                    />
                  </Row>
                  <Row
                    title="Performance mode"
                    description="Also drops blur and shadows. On by default on low-end devices."
                  >
                    <Toggle
                      checked={!!ui.performanceMode}
                      onChange={(performanceMode) => onUiChange({ performanceMode })}
                    />
                  </Row>
                </Group>
              </>
            )}

            {section === "ai" && (
              <>
                <Group title="Provider">
                  <Row title="AI provider" description="Where chat requests are sent.">
                    <select
                      value={settings.providerId}
                      onChange={(event) => {
                        const provider = PROVIDERS.find((entry) => entry.id === event.target.value);
                        if (!provider) return;
                        setTestResult(null);
                        onSettingsChange({
                          providerId: provider.id,
                          baseUrl: provider.baseUrl,
                          model: provider.model,
                          keyOptional: provider.keyOptional,
                        });
                      }}
                      className="ui-select w-44"
                    >
                      {PROVIDERS.map((provider) => (
                        <option key={provider.id} value={provider.id}>
                          {provider.label}
                        </option>
                      ))}
                    </select>
                  </Row>
                  <Row title="Local models" description="Ollama and llama.cpp model browser.">
                    <span className="rounded-full bg-app px-2 py-0.5 text-[9px] uppercase tracking-wide">
                      Locked to desktop
                    </span>
                  </Row>
                </Group>
                <Group title="Connection">
                  <Row title="API base URL" stacked>
                    <input
                      value={settings.baseUrl}
                      onChange={(event) => onSettingsChange({ baseUrl: event.target.value })}
                      placeholder="https://api.openai.com/v1"
                      spellCheck={false}
                      autoCapitalize="none"
                      autoCorrect="off"
                      className={`${inputClass} w-full`}
                    />
                  </Row>
                  <Row title="Test connection" description="Check the endpoint and key before chatting.">
                    <button
                      type="button"
                      disabled={testBusy}
                      onClick={() => void testConnection()}
                      className="rounded-lg bg-app px-2.5 py-1 text-[11px] text-secondary transition hover:bg-active disabled:opacity-50"
                    >
                      {testBusy ? "Testing…" : "Test"}
                    </button>
                  </Row>
                  {testResult && (
                    <p
                      className={`px-3 pb-3 text-[10.5px] leading-4 ${
                        testResult.ok ? "text-success" : "text-danger"
                      }`}
                    >
                      {testResult.message}
                    </p>
                  )}
                  <Row title="Model" stacked>
                    <input
                      value={settings.model}
                      onChange={(event) => onSettingsChange({ model: event.target.value })}
                      placeholder="gpt-4o-mini"
                      spellCheck={false}
                      autoCapitalize="none"
                      autoCorrect="off"
                      className={`${inputClass} w-full`}
                    />
                  </Row>
                  <Row
                    title="Requires API key"
                    description="Turn off for local servers that don't check a key."
                  >
                    <Toggle
                      checked={!settings.keyOptional}
                      onChange={(requires) => onSettingsChange({ keyOptional: !requires })}
                    />
                  </Row>
                  {!settings.keyOptional &&
                    (account ? (
                      <Row
                        title="API key"
                        description={
                          keyState === "stored"
                            ? "Stored encrypted in your Struct account."
                            : "Saved encrypted (AES-256-GCM) in your Struct account, never on disk."
                        }
                        stacked
                      >
                        <div className="flex w-full items-center gap-2">
                          <input
                            type="password"
                            value={keyDraft}
                            onChange={(event) => setKeyDraft(event.target.value)}
                            placeholder={
                              keyState === "stored"
                                ? "•••• stored — paste to replace"
                                : keyState === "checking"
                                  ? "Checking your account…"
                                  : "sk-…"
                            }
                            autoComplete="off"
                            spellCheck={false}
                            className={inputClass}
                          />
                          <button
                            type="button"
                            onClick={() => void saveKeyToAccount()}
                            disabled={!keyDraft.trim() || keyBusy}
                            className="shrink-0 rounded-lg bg-accent px-3 py-2 text-[11.5px] font-medium text-on-accent disabled:opacity-40"
                          >
                            {keyBusy ? "Saving…" : "Save"}
                          </button>
                          {keyState === "stored" && (
                            <button
                              type="button"
                              onClick={() => void removeKeyFromAccount()}
                              disabled={keyBusy}
                              className="shrink-0 rounded-lg bg-app px-2.5 py-2 text-[11px] text-danger disabled:opacity-40"
                            >
                              Remove
                            </button>
                          )}
                        </div>
                        {keyMsg && (
                          <p className="w-full text-[10px] leading-4 text-muted">{keyMsg}</p>
                        )}
                      </Row>
                    ) : (
                      <Row
                        title="API key"
                        description="Stored on this device; sent only to your provider. Sign in from Account to keep keys in your account instead."
                        stacked
                      >
                        <input
                          type="password"
                          value={settings.apiKey}
                          onChange={(event) => onSettingsChange({ apiKey: event.target.value })}
                          placeholder="sk-…"
                          autoComplete="off"
                          spellCheck={false}
                          className={inputClass}
                        />
                      </Row>
                    ))}
                </Group>
                <p className="px-1 pb-4 text-[10px] leading-4 text-faint">
                  Pointing at a local server? Use http://127.0.0.1:PORT/v1 on the same machine,
                  or your computer’s LAN address (e.g. http://192.168.1.20:11434/v1) from a phone.
                </p>
                <Group title="Behavior">
                  <Row title="System prompt" stacked>
                    <textarea
                      value={settings.systemPrompt}
                      onChange={(event) => onSettingsChange({ systemPrompt: event.target.value })}
                      rows={4}
                      className="w-full resize-none rounded-xl bg-app px-3 py-2.5 text-[12.5px] leading-5 text-ink outline-none"
                    />
                  </Row>
                  <Row title="Temperature" description="Lower is more focused.">
                    <Slider
                      value={settings.temperature}
                      min={0}
                      max={2}
                      step={0.1}
                      onChange={(temperature) => onSettingsChange({ temperature })}
                    />
                  </Row>
                </Group>
                <p className="px-1 text-[10px] leading-4 text-faint">
                  {account
                    ? "Provider settings sync to your Struct account."
                    : "Sign in from Account to sync provider settings across devices."}
                </p>
              </>
            )}

            {section === "agent" && (
              <>
                <Group title="Approval">
                  <Row
                    title="Ask before tools"
                    description="Show a permission card before the agent acts on the device."
                  >
                    <Toggle
                      checked={settings.askBeforeTools}
                      onChange={(askBeforeTools) => onSettingsChange({ askBeforeTools })}
                    />
                  </Row>
                </Group>
                <Group title="Tool categories">
                  {TOOL_CATEGORY_META.map((category) => (
                    <Row
                      key={category.id}
                      title={category.label}
                      description={category.description}
                    >
                      <Toggle
                        checked={ui.toolPermissions[category.id] !== false}
                        onChange={(value) => setPermission(category.id, value)}
                      />
                    </Row>
                  ))}
                </Group>
                <p className="px-1 text-[10.5px] leading-4 text-faint">
                  Disabled categories are blocked before the approval card, even in Full access.
                </p>
              </>
            )}

            {section === "chat" && (
              <>
                <Group title="Composer">
                  <Row title="Enter sends" description="Off: Enter adds a newline; use the send button.">
                    <Toggle
                      checked={ui.enterToSend}
                      onChange={(enterToSend) => onUiChange({ enterToSend })}
                    />
                  </Row>
                  <Row title="Composer max height" description="How tall the prompt bar grows before scrolling.">
                    <Slider
                      value={ui.composerMaxHeight}
                      min={72}
                      max={320}
                      step={4}
                      unit="px"
                      onChange={(composerMaxHeight) => onUiChange({ composerMaxHeight })}
                    />
                  </Row>
                  <Row
                    title="Microphone"
                    description="Used for dictation and continuous voice. Pick your real mic if the system default is a monitor."
                  >
                    <div className="flex items-center gap-2">
                      <select
                        value={ui.inputDeviceId}
                        onChange={(event) => onUiChange({ inputDeviceId: event.target.value })}
                        className="ui-select w-48"
                      >
                        <option value="">System default</option>
                        {audioInputs.map((device, index) => (
                          <option key={device.deviceId || index} value={device.deviceId}>
                            {device.label || `Microphone ${index + 1}`}
                          </option>
                        ))}
                      </select>
                      <QuietButton onClick={() => void testMicrophone()}>
                        {micTest.busy ? "Testing…" : "Test"}
                      </QuietButton>
                    </div>
                  </Row>
                  {micTest.message && (
                    <p className="px-3 pb-3 text-[10.5px] leading-4 text-muted">
                      {micTest.message}
                    </p>
                  )}
                </Group>
              </>
            )}

            {section === "tools" && (
              <>
                {TOOL_CATEGORY_META.map((category) => {
                  const tools = TOOL_SPECS.filter((tool) => tool.category === category.id);
                  if (tools.length === 0) return null;
                  const enabled = ui.toolPermissions[category.id] !== false;
                  return (
                    <Group key={category.id} title={category.label}>
                      <Row
                        title={`${tools.length} tool${tools.length === 1 ? "" : "s"}`}
                        description={enabled ? "Allowed by Agent permissions." : "Blocked by Agent permissions."}
                      >
                        <span
                          className={`rounded-full px-2 py-0.5 text-[9px] uppercase tracking-wide ${
                            enabled ? "bg-success/10 text-success" : "bg-danger/10 text-danger"
                          }`}
                        >
                          {enabled ? "on" : "off"}
                        </span>
                      </Row>
                      {tools.map((tool) => (
                        <Row
                          key={tool.name}
                          title={tool.name.replaceAll("_", " ")}
                          description={tool.description}
                        />
                      ))}
                    </Group>
                  );
                })}
              </>
            )}

            {section === "dashboard" && (
              <>
                <Group title="Today">
                  <div className="grid grid-cols-3 gap-2 p-3">
                    {[
                      { label: "Requests", value: today.requests },
                      { label: "Input", value: today.input },
                      { label: "Output", value: today.output },
                    ].map((stat) => (
                      <div key={stat.label} className="rounded-xl bg-app px-2.5 py-2">
                        <p className="text-[9px] uppercase tracking-wide text-faint">{stat.label}</p>
                        <p className="mt-0.5 text-[14px] font-semibold tabular-nums text-ink">
                          {formatTokens(stat.value)}
                        </p>
                      </div>
                    ))}
                  </div>
                </Group>
                <Group title="All time">
                  <Row title="Total tokens" description="Input + output recorded on this device.">
                    <span className="text-[12px] font-medium tabular-nums text-ink">
                      {formatTokens(usage.input + usage.output)}
                    </span>
                  </Row>
                  <Row title="Requests" description="Completed assistant replies.">
                    <span className="text-[12px] font-medium tabular-nums text-ink">
                      {usage.requests}
                    </span>
                  </Row>
                </Group>
                <Group title="Token share">
                  <div className="grid grid-cols-2 gap-2 p-3">
                    {(() => {
                      const total = today.input + today.output;
                      return (
                        <>
                          <TokenShareRing
                            label="Input"
                            tokens={today.input}
                            percent={total ? Math.round((today.input / total) * 100) : 0}
                            color="var(--app-accent)"
                          />
                          <TokenShareRing
                            label="Output"
                            tokens={today.output}
                            percent={total ? Math.round((today.output / total) * 100) : 0}
                            color="var(--app-success)"
                          />
                        </>
                      );
                    })()}
                  </div>
                </Group>
                <Group title="Last 7 days">
                  <div className="px-3 py-3">
                    <TokenUsageChart
                      days={last7Days()}
                      chartLabel="Tokens · 7 days"
                      totalLabel="Week total"
                      emptyLabel="No usage yet."
                    />
                  </div>
                </Group>
                <Group title="Feedback">
                  {(() => {
                    let up = 0;
                    let down = 0;
                    for (const session of loadSessions()) {
                      for (const message of session.messages) {
                        if (message.feedback === "up") up += 1;
                        else if (message.feedback === "down") down += 1;
                      }
                    }
                    return (
                      <>
                        <Row title="Helpful replies" description="Rated with the thumbs up.">
                          <span className="text-[12px] font-medium tabular-nums text-success">{up}</span>
                        </Row>
                        <Row title="Unhelpful replies" description="Rated with the thumbs down.">
                          <span className="text-[12px] font-medium tabular-nums text-danger">{down}</span>
                        </Row>
                      </>
                    );
                  })()}
                </Group>
                <Group title="Recent">
                  {usage.recent.length === 0 ? (
                    <Row title="Nothing recorded yet" description="Send a message to start tracking usage." />
                  ) : (
                    usage.recent.slice(0, 8).map((entry) => (
                      <Row
                        key={`${entry.at}-${entry.model}`}
                        title={entry.model || "model"}
                        description={new Date(entry.at).toLocaleString()}
                      >
                        <span className="text-[10.5px] tabular-nums text-secondary">
                          ↑{formatTokens(entry.input)} ↓{formatTokens(entry.output)}
                        </span>
                      </Row>
                    ))
                  )}
                </Group>
                <Group title="Reset">
                  <Row title="Clear usage history" description="Only affects this device.">
                    <QuietButton
                      onClick={() => {
                        resetUsage();
                        setUsageTick((value) => value + 1);
                      }}
                    >
                      Reset
                    </QuietButton>
                  </Row>
                </Group>
              </>
            )}

            {section === "shortcuts" && (
              <Group title="Keyboard">
                {[
                  ["Enter", "Send the message (when Enter sends is on)"],
                  ["Shift + Enter", "Insert a newline"],
                  ["Tab", "Move between controls"],
                  ["Esc", "Close menus and sheets"],
                ].map(([keys, label]) => (
                  <Row key={keys} title={label}>
                    <span className="rounded bg-app px-2 py-0.5 font-mono text-[10px] text-secondary">
                      {keys}
                    </span>
                  </Row>
                ))}
              </Group>
            )}

            {section === "data" && (
              <>
                <Group title="Local data">
                  <Row title="Chats" description={`${loadSessions().length} saved conversations.`}>
                    <QuietButton
                      onClick={() => {
                        onClearChats();
                        setDataMsg("Chats cleared.");
                      }}
                    >
                      Clear
                    </QuietButton>
                  </Row>
                  <Row title="Notes" description={`${loadNotes().length} saved notes.`}>
                    <QuietButton
                      onClick={() => {
                        clearNotes();
                        setDataMsg("Notes cleared.");
                      }}
                    >
                      Clear
                    </QuietButton>
                  </Row>
                  <Row title="Settings" description="Providers, appearance and permissions.">
                    <QuietButton
                      danger
                      onClick={() => {
                        onResetSettings();
                        setDataMsg("Settings reset to defaults.");
                      }}
                    >
                      Reset
                    </QuietButton>
                  </Row>
                </Group>
                {account && (
                  <Group title="Cloud account">
                    <Row
                      title="Delete synced data"
                      description="Chats, settings, keys and plugin connections in your account. Device copies stay."
                    >
                      <QuietButton
                        danger
                        onClick={() => {
                          if (!window.confirm("Delete all synced data from your account? This cannot be undone.")) return;
                          void deleteAllCloudData().then(
                            () => setDataMsg("Synced data deleted."),
                            (error) => setDataMsg(error instanceof Error ? error.message : String(error)),
                          );
                        }}
                      >
                        Delete
                      </QuietButton>
                    </Row>
                  </Group>
                )}
                {dataMsg && (
                  <p className="px-1 text-[10.5px] leading-4 text-muted">{dataMsg}</p>
                )}
              </>
            )}

            {section === "connectors" && (
              <>
                <Group title="Connector catalog">
                  {CONNECTOR_PRESETS.map((preset) => (
                    <Row
                      key={preset.id}
                      title={preset.name}
                      description={`${preset.flow} · ${preset.notes}`}
                    >
                      <QuietButton
                        onClick={() => {
                          setConnectorDraft({
                            name: preset.name,
                            authUrl: preset.authUrl,
                            tokenUrl: preset.tokenUrl,
                            clientId: "",
                            scopes: preset.scopes,
                            baseUrl: preset.baseUrl,
                            redirectUri: "",
                          });
                          setConnectorMsg(
                            preset.flow === "PKCE"
                              ? `${preset.name} preset loaded. Enter the public OAuth client ID.`
                              : `${preset.name} preset loaded, but this flow may require a secure backend.`,
                          );
                        }}
                      >
                        Use preset
                      </QuietButton>
                    </Row>
                  ))}
                </Group>
                <Group title="OAuth connectors">
                  {connectors.map((connector) => (
                    <div key={connector.id}>
                      <Row
                        title={connector.name}
                        description={
                          connector.tokens
                            ? "Connected · the agent can call this API."
                            : `Redirect URI: ${connector.redirectUri}`
                        }
                      >
                        {connector.tokens ? (
                          <QuietButton
                            onClick={() => {
                              removeConnector(connector.id);
                              setConnectorsVersion((value) => value + 1);
                            }}
                          >
                            Disconnect
                          </QuietButton>
                        ) : (
                          <>
                            <QuietButton
                              onClick={() =>
                                setTokenTarget(tokenTarget === connector.id ? null : connector.id)
                              }
                            >
                              Use token
                            </QuietButton>
                            <QuietButton onClick={() => void startConnectorAuth(connector.id)}>
                              Connect
                            </QuietButton>
                          </>
                        )}
                      </Row>
                      {!connector.tokens && tokenTarget === connector.id && (
                        <Row
                          title="Paste an access token"
                          description="Stored on this device. Useful when you already have a token."
                          stacked
                        >
                          <div className="flex w-full items-center gap-2">
                            <input
                              type="password"
                              value={tokenDrafts[connector.id] ?? ""}
                              onChange={(event) =>
                                setTokenDrafts((prev) => ({
                                  ...prev,
                                  [connector.id]: event.target.value,
                                }))
                              }
                              placeholder="ya29.…"
                              autoComplete="off"
                              className={inputClass}
                            />
                            <button
                              type="button"
                              onClick={() => {
                                try {
                                  setConnectorToken(
                                    connector.id,
                                    tokenDrafts[connector.id] ?? "",
                                  );
                                  setTokenTarget(null);
                                  setConnectorMsg("Token saved.");
                                  setConnectorsVersion((value) => value + 1);
                                } catch (error) {
                                  setConnectorMsg(
                                    error instanceof Error ? error.message : String(error),
                                  );
                                }
                              }}
                              className="shrink-0 rounded-lg bg-accent px-3 py-2 text-[11.5px] font-medium text-on-accent"
                            >
                              Save
                            </button>
                          </div>
                        </Row>
                      )}
                      {!connector.tokens && connectingId === connector.id && (
                        <Row
                          title="Finish sign-in"
                          description="Paste the redirect URL (or the code) from the browser."
                          stacked
                        >
                          <div className="flex w-full items-center gap-2">
                            <input
                              value={callbackDrafts[connector.id] ?? ""}
                              onChange={(event) =>
                                setCallbackDrafts((prev) => ({
                                  ...prev,
                                  [connector.id]: event.target.value,
                                }))
                              }
                              placeholder="http://127.0.0.1:43821/callback?code=…"
                              className={inputClass}
                            />
                            <button
                              type="button"
                              onClick={() => void finishConnectorAuth(connector.id)}
                              className="shrink-0 rounded-lg bg-accent px-3 py-2 text-[11.5px] font-medium text-on-accent"
                            >
                              Finish
                            </button>
                          </div>
                        </Row>
                      )}
                    </div>
                  ))}
                  {connectors.length === 0 && (
                    <Row
                      title="No connectors yet"
                      description="Add one below with credentials from your own OAuth app."
                    />
                  )}
                </Group>
                <Group title="Add a connector">
                  {(
                    [
                      ["name", "Name"],
                      ["authUrl", "Authorization URL"],
                      ["tokenUrl", "Token URL"],
                      ["clientId", "Client ID"],
                      ["scopes", "Scopes (space separated)"],
                      ["baseUrl", "API base URL"],
                      ["redirectUri", "Redirect URI (optional)"],
                    ] as Array<[keyof typeof connectorDraft, string]>
                  ).map(([field, label]) => (
                    <Row key={field} title={label} stacked>
                      <input
                        value={connectorDraft[field]}
                        onChange={(event) =>
                          setConnectorDraft((prev) => ({ ...prev, [field]: event.target.value }))
                        }
                        spellCheck={false}
                        autoCapitalize="none"
                        autoCorrect="off"
                        className={inputClass}
                      />
                    </Row>
                  ))}
                  <Row
                    title="Redirect URI"
                    description="Register it on your OAuth app. Defaults to http://127.0.0.1:43821/callback."
                  />
                  <div className="px-3 pb-3 pt-1">
                    <button
                      type="button"
                      onClick={addOAuthConnector}
                      className="rounded-lg bg-accent px-3 py-2 text-[11.5px] font-medium text-on-accent"
                    >
                      Add connector
                    </button>
                    {connectorMsg && (
                      <p className="mt-1.5 text-[10.5px] leading-4 text-muted">{connectorMsg}</p>
                    )}
                  </div>
                </Group>
              </>
            )}

            {section === "plugins" && (
              <>
                <Group title="GitHub">
                  {githubLogin ? (
                    <Row
                      title={`Connected as ${githubLogin}`}
                      description="The agent can list repositories and issues, and create issues."
                    >
                      <QuietButton
                        onClick={() => {
                          disconnectGitHub();
                          setGithubLogin(null);
                          setGithubNotice("GitHub disconnected.");
                        }}
                      >
                        Disconnect
                      </QuietButton>
                    </Row>
                  ) : (
                    <Row
                      title="Personal access token"
                      description="Fine-grained token with repository metadata and issues access."
                      stacked
                    >
                      <div className="flex w-full items-center gap-2">
                        <input
                          type="password"
                          value={githubToken}
                          onChange={(event) => setGithubToken(event.target.value)}
                          placeholder="github_pat_…"
                          autoComplete="off"
                          className={inputClass}
                        />
                        <button
                          type="button"
                          disabled={!githubToken.trim() || githubBusy}
                          onClick={() => {
                            setGithubBusy(true);
                            setGithubError("");
                            setGithubNotice("");
                            void connectGitHub(githubToken)
                              .then(
                                (login) => {
                                  setGithubLogin(login);
                                  setGithubToken("");
                                  setGithubNotice(`Connected as ${login}.`);
                                },
                                (error) =>
                                  setGithubError(
                                    error instanceof Error ? error.message : String(error),
                                  ),
                              )
                              .finally(() => setGithubBusy(false));
                          }}
                          className="shrink-0 rounded-lg bg-accent px-3 py-2 text-[11.5px] font-medium text-on-accent disabled:opacity-40"
                        >
                          {githubBusy ? "Connecting…" : "Connect"}
                        </button>
                      </div>
                    </Row>
                  )}
                  {githubError && (
                    <p className="px-2 pb-2 text-[10.5px] leading-4 text-danger">{githubError}</p>
                  )}
                  {githubNotice && (
                    <p className="px-2 pb-2 text-[10.5px] leading-4 text-success">
                      {githubNotice}
                    </p>
                  )}
                </Group>
                <Group title="Connectors">
                  <Row title="OAuth connectors" description="Link services with your own OAuth app or a pasted token.">
                    <QuietButton onClick={() => setSection("connectors")}>Open</QuietButton>
                  </Row>
                </Group>
                <Group title="On this phone">
                  {[
                    ["Memory", "Facts saved across chats and injected into new ones"],
                    ["Calendar invites", "Creates .ics events and opens the share sheet"],
                    ["Documents", "Writes Markdown/HTML files and shares them"],
                    ["Phone & SMS", "Opens the dialer and messages app"],
                    ["GitHub", "Repos, issues and issue creation"],
                    ["Agent swarms", "Named sub-agents working in parallel"],
                  ].map(([name, reason]) => (
                    <Row key={name} title={name} description={reason}>
                      <span className="rounded-full bg-success/10 px-2 py-0.5 text-[9px] uppercase tracking-wide text-success">
                        Ready
                      </span>
                    </Row>
                  ))}
                  <Row
                    title="Memory"
                    description={
                      facts.length > 0
                        ? `${facts.length} saved fact${facts.length === 1 ? "" : "s"} · included in new chats`
                        : "The agent can save facts with remember_fact."
                    }
                  >
                    {facts.length > 0 && (
                      <QuietButton
                        onClick={() => {
                          void Promise.all(facts.map((fact) => forgetFactAsync(fact.id))).then(
                            () => setMemoryVersion((value) => value + 1),
                          );
                        }}
                      >
                        Clear
                      </QuietButton>
                    )}
                  </Row>
                  {facts.slice(0, 8).map((fact) => (
                    <Row key={fact.id} title={fact.text}>
                      <QuietButton
                        onClick={() => {
                          void forgetFactAsync(fact.id).then(() =>
                            setMemoryVersion((value) => value + 1),
                          );
                        }}
                      >
                        Forget
                      </QuietButton>
                    </Row>
                  ))}
                </Group>
                <Group title="Connectors">
                  {[
                    ["Gmail / Outlook", "Email search, drafts and sending", "OAuth"],
                    ["Google Calendar / Drive", "Events and documents", "OAuth"],
                    ["Notion / Slack / Teams", "Docs and messaging", "OAuth"],
                    ["Spotify / X", "Music and social search", "OAuth"],
                    ["Shopping & travel", "Orders, bookings and payments", "Backend"],
                    ["Finance dashboards", "Accounts and spending", "Backend"],
                    ["FreeCAD / local MCP", "Local desktop processes", "Desktop"],
                  ].map(([name, reason, badge]) => (
                    <Row key={name} title={name} description={reason}>
                      <span className="rounded-full bg-app px-2 py-0.5 text-[9px] uppercase tracking-wide text-faint">
                        {badge}
                      </span>
                    </Row>
                  ))}
                </Group>
                <p className="px-1 text-[10.5px] leading-4 text-faint">
                  Connectors that need a third-party OAuth app or a backend stay in the
                  desktop app. Everything that can run inside a phone webview is enabled here.
                </p>
              </>
            )}

            {section === "about" && (
              <>
                <div className="flex items-center gap-3 rounded-xl border border-line bg-panel/40 p-4">
                  <img src={appIcon} alt="" className="h-11 w-11 rounded-xl object-contain" />
                  <div className="min-w-0">
                    <p className="text-[14px] font-medium text-ink">Struct Mobile</p>
                    <p className="text-[11px] text-faint">v0.1.0 · React + Tauri 2</p>
                  </div>
                </div>
                <Group title="Build">
                  <Row title="Frontend" description="React 19 · Vite · Tailwind CSS 4" />
                  <Row title="Shell" description="Tauri 2 (Rust) for Android, iOS, macOS, Windows and Linux" />
                  <Row title="Composer UI" description="Shared with the Struct desktop app" />
                </Group>
                <Group title="Links">
                  {[
                    ["GitHub repository", "https://github.com/f-ai-labs/StructMobile"],
                    ["Struct desktop", "https://github.com/f-ai-labs/Struct"],
                  ].map(([label, href]) => (
                    <a
                      key={href}
                      href={href}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center justify-between gap-3 px-3 py-3 text-[12.5px] text-secondary transition hover:bg-panel"
                    >
                      {label}
                      <IoOpenOutline size={12} className="text-faint" />
                    </a>
                  ))}
                </Group>
                <p className="px-1 text-[10px] leading-4 text-faint">
                  The account and settings row are shared with the Struct desktop app through
                  the same Supabase project.
                </p>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
