# Struct Mobile

A mobile-first agent app built with **React + Vite + TypeScript** and **Tauri 2**, designed to live on a phone instead of a desktop. It is a separate product from the Struct desktop app: no file-system or shell tools, just the things a personal mobile agent can actually do on a device.

## What it can do

The agent runs a normal tool loop (stream → tool calls → results → stream again) against any OpenAI-compatible provider, and has these device tools:

| Tool | What it does |
| --- | --- |
| `device_info` | Platform, screen, language, timezone, network, touch support |
| `get_time` | Current local date/time |
| `read_clipboard` / `write_clipboard` | Clipboard via the Tauri clipboard plugin (web API fallback) |
| `send_notification` | Local notification with an OS permission prompt |
| `share_text` | Native share sheet, falling back to the clipboard |
| `open_url` | Open an http(s) link in the system browser |
| `get_location` | Foreground location with an OS permission prompt |
| `vibrate` | Short haptic feedback |
| `save_note` / `list_notes` | Small on-device notes/reminders store |
| `ask_user` | Ask the user a question (with optional quick options) |

Every tool call goes through an approval sheet first (unless you turn off **Ask before tools** in Settings), and the OS asks separately for notification/location/clipboard permissions.

There are deliberately **no file-system, shell or arbitrary-code tools** in the mobile build.

## Run it

```bash
npm install
npm run dev          # web preview at http://localhost:5173
npm run tauri dev    # native window (needs the Tauri system deps)
```

Open **Settings** (gear icon) and set a provider, model, API base URL and your API key. Keys stay on the device in `localStorage` and are only sent to the provider you configure.

### Supported provider presets

OpenAI, Groq, OpenRouter, Gemini (OpenAI-compatible endpoint), Ollama (local) and Custom. Any OpenAI-compatible `/chat/completions` endpoint works.

## Build for phones

Tauri 2 builds the same Rust shell for Android and iOS:

```bash
npm run tauri android init
npm run tauri android dev
npm run tauri android build

npm run tauri ios init     # macOS + Xcode only
npm run tauri ios dev
```

Prerequisites:

- **Android**: Android Studio, Android SDK/NDK, Java 17+, and the Rust Android targets.
- **iOS**: macOS, Xcode and the Rust iOS targets.

The bundle identifier is `com.lumorixstudios.structmobile`.

## Project layout

```
src/
  App.tsx                 chat UI, composer, sheets, message list
  agent.ts                agent loop (stream → tools → repeat)
  providers.ts            OpenAI-compatible streaming + tool schemas
  store.ts                settings and notes persistence
  tools/
    registry.ts           tool specs and execution
    native.ts             Tauri plugin wrappers with browser fallbacks
  components/
    ApprovalSheet.tsx     per-tool permission card
    AskUserSheet.tsx      ask_user UI
    SettingsSheet.tsx     provider/model/key/behavior settings
src-tauri/                Rust shell, Tauri config and capabilities
```

## Privacy

- API keys and notes live in the webview's local storage on the device.
- Tool results only leave the device as part of the conversation you send to your configured provider.
- No analytics or telemetry.

## Status

Early MVP. The web UI runs anywhere; the native tool wrappers use Tauri plugins when running inside the Tauri shell and fall back to browser APIs during web development.
