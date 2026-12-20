import { PROVIDERS } from "../providers";
import type { ProviderSettings } from "../types";

const field =
  "h-11 w-full rounded-xl bg-panel px-3 text-[13px] text-ink outline-none placeholder:text-faint";
const label = "mb-1.5 block text-[11px] font-medium text-secondary";

export default function SettingsSheet({
  open,
  settings,
  onChange,
  onClose,
}: {
  open: boolean;
  settings: ProviderSettings;
  onChange: (patch: Partial<ProviderSettings>) => void;
  onClose: () => void;
}) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-app">
      <header className="safe-top flex items-center justify-between border-b border-line px-4 pb-2">
        <div>
          <h1 className="text-[15px] font-medium text-ink">Settings</h1>
          <p className="text-[10.5px] text-faint">Model, key and agent behavior</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg bg-panel px-3 py-1.5 text-[12px] text-secondary"
        >
          Done
        </button>
      </header>

      <div className="scroll-area min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <p className={label}>Provider</p>
        <div className="grid grid-cols-3 gap-1.5">
          {PROVIDERS.map((provider) => {
            const selected = settings.providerId === provider.id;
            return (
              <button
                key={provider.id}
                type="button"
                onClick={() =>
                  onChange({
                    providerId: provider.id,
                    baseUrl: provider.baseUrl,
                    model: provider.model,
                  })
                }
                className={`rounded-xl border px-2 py-2 text-[12px] transition ${
                  selected
                    ? "border-accent bg-accent-soft text-ink"
                    : "border-line bg-panel text-secondary hover:bg-active"
                }`}
              >
                {provider.label}
              </button>
            );
          })}
        </div>

        <div className="mt-4">
          <label className={label} htmlFor="base-url">API base URL</label>
          <input
            id="base-url"
            value={settings.baseUrl}
            onChange={(event) => onChange({ baseUrl: event.target.value })}
            placeholder="https://api.openai.com/v1"
            spellCheck={false}
            autoCapitalize="none"
            autoCorrect="off"
            className={field}
          />
        </div>

        <div className="mt-3">
          <label className={label} htmlFor="model">Model</label>
          <input
            id="model"
            value={settings.model}
            onChange={(event) => onChange({ model: event.target.value })}
            placeholder="gpt-4o-mini"
            spellCheck={false}
            autoCapitalize="none"
            autoCorrect="off"
            className={field}
          />
        </div>

        <div className="mt-3">
          <label className={label} htmlFor="api-key">API key</label>
          <input
            id="api-key"
            type="password"
            value={settings.apiKey}
            onChange={(event) => onChange({ apiKey: event.target.value })}
            placeholder="sk-…"
            autoComplete="off"
            spellCheck={false}
            className={field}
          />
          <p className="mt-1 text-[10px] leading-4 text-faint">
            Stored locally on this device. Not sent anywhere except your provider.
          </p>
        </div>

        <div className="mt-3">
          <label className={label} htmlFor="system-prompt">System prompt</label>
          <textarea
            id="system-prompt"
            value={settings.systemPrompt}
            onChange={(event) => onChange({ systemPrompt: event.target.value })}
            rows={4}
            className="w-full resize-none rounded-xl bg-panel px-3 py-2.5 text-[13px] leading-5 text-ink outline-none placeholder:text-faint"
          />
        </div>

        <div className="mt-3 flex items-center justify-between rounded-xl bg-panel px-3 py-2.5">
          <div>
            <p className="text-[12.5px] text-ink">Temperature</p>
            <p className="text-[10.5px] text-faint">Lower is more focused</p>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="range"
              min={0}
              max={2}
              step={0.1}
              value={settings.temperature}
              onChange={(event) => onChange({ temperature: Number(event.target.value) })}
              className="w-24 accent-[var(--app-accent)]"
            />
            <span className="w-8 text-right text-[11px] tabular-nums text-secondary">
              {settings.temperature.toFixed(1)}
            </span>
          </div>
        </div>

        <div className="mt-2 flex items-center justify-between rounded-xl bg-panel px-3 py-2.5">
          <div className="min-w-0 pr-3">
            <p className="text-[12.5px] text-ink">Ask before tools</p>
            <p className="text-[10.5px] leading-4 text-faint">
              Show an approval card before the agent uses the clipboard, shares, notifications, location or opens links.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.askBeforeTools}
            onClick={() => onChange({ askBeforeTools: !settings.askBeforeTools })}
            className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${
              settings.askBeforeTools ? "bg-accent" : "bg-active"
            }`}
          >
            <span
              className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${
                settings.askBeforeTools ? "left-[18px]" : "left-0.5"
              }`}
            />
          </button>
        </div>

        <p className="pb-6 pt-4 text-[10px] leading-4 text-faint">
          Struct Mobile · built with React + Tauri. The desktop app stays a separate product.
        </p>
      </div>
    </div>
  );
}
