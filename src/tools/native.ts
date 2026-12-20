import { isTauri } from "@tauri-apps/api/core";
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import { openUrl } from "@tauri-apps/plugin-opener";

/** Clipboard: Tauri plugin on device, web API in the browser preview. */
export async function copyToClipboard(text: string): Promise<string> {
  if (isTauri()) await writeText(text);
  else await navigator.clipboard.writeText(text);
  return `Copied ${text.length} character${text.length === 1 ? "" : "s"} to the clipboard.`;
}

export async function readClipboard(): Promise<string> {
  const text = isTauri() ? ((await readText()) ?? "") : await navigator.clipboard.readText();
  return text || "(clipboard is empty)";
}

/** Local notification with an explicit permission prompt. */
export async function notify(title: string, body: string): Promise<string> {
  if (isTauri()) {
    let granted = await isPermissionGranted();
    if (!granted) granted = (await requestPermission()) === "granted";
    if (!granted) throw new Error("Notification permission was denied.");
    sendNotification({ title, body });
    return "Notification sent.";
  }
  if (!("Notification" in window)) throw new Error("Notifications are not supported here.");
  if (Notification.permission !== "granted") {
    const permission = await Notification.requestPermission();
    if (permission !== "granted") throw new Error("Notification permission was denied.");
  }
  new Notification(title, { body });
  return "Notification sent.";
}

/** Open a link or app URL (http(s), mailto:, tel:, sms:) in the system handler. */
export async function openExternal(url: string): Promise<string> {
  if (!/^(https?|mailto|tel|sms):/i.test(url)) {
    throw new Error("Only http(s), mailto, tel and sms links can be opened.");
  }
  if (isTauri()) await openUrl(url);
  else window.open(url, "_blank", "noopener,noreferrer");
  return `Opened ${url}`;
}

/** Native share sheet, falling back to the clipboard. */
export async function shareText(text: string, title?: string): Promise<string> {
  if (typeof navigator.share === "function") {
    await navigator.share({ text, title });
    return "Shared.";
  }
  await copyToClipboard(text);
  return "Sharing is not available here, so the text was copied to the clipboard instead.";
}

/** Short haptic tick for touch interactions (no-op where unsupported). */
export function tapHaptic(durationMs = 10): void {
  try {
    navigator.vibrate?.(Math.max(5, Math.min(40, durationMs)));
  } catch {
    /* no vibration support */
  }
}

export function vibrate(durationMs: number): string {
  const ms = Math.max(20, Math.min(1000, Math.round(durationMs) || 60));
  if (typeof navigator.vibrate === "function") {
    navigator.vibrate(ms);
    return `Vibrated for ${ms}ms.`;
  }
  return "Vibration is not supported on this device.";
}

/** Compact snapshot of the device for the model. */
export function deviceInfo(): string {
  const nav = navigator as Navigator & { deviceMemory?: number };
  return [
    `User agent: ${nav.userAgent}`,
    `Language: ${nav.language}`,
    `Online: ${nav.onLine ? "yes" : "no"}`,
    `Screen: ${window.screen.width}x${window.screen.height} @${window.devicePixelRatio}x`,
    `Timezone: ${Intl.DateTimeFormat().resolvedOptions().timeZone}`,
    `Local time: ${new Date().toString()}`,
    `Logical cores: ${nav.hardwareConcurrency ?? "unknown"}`,
    `Device memory: ${nav.deviceMemory ? `${nav.deviceMemory} GB` : "unknown"}`,
    `Touch: ${"ontouchstart" in window ? "yes" : "no"}`,
  ].join("\n");
}

/** Foreground location, asking the OS for permission. */
export function getLocation(): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("Location is not available on this device."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) =>
        resolve(
          [
            `Latitude: ${position.coords.latitude.toFixed(5)}`,
            `Longitude: ${position.coords.longitude.toFixed(5)}`,
            `Accuracy: ±${Math.round(position.coords.accuracy)} m`,
          ].join("\n"),
        ),
      (error) => reject(new Error(error.message || "Location permission was denied.")),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 },
    );
  });
}
