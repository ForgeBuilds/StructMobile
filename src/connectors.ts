/**
 * Generic OAuth 2.0 (PKCE) connectors: you register the OAuth app with a
 * service yourself, paste its client id here, and the agent can then call that
 * service's API with the stored token.
 */

import { invoke, isTauri } from "@tauri-apps/api/core";

export interface ConnectorConfig {
  id: string;
  name: string;
  /** Authorization endpoint, e.g. https://accounts.google.com/o/oauth2/v2/auth */
  authUrl: string;
  /** Token endpoint, e.g. https://oauth2.googleapis.com/token */
  tokenUrl: string;
  clientId: string;
  /** Space-separated OAuth scopes. */
  scopes: string;
  /** Must be registered on the OAuth app; shown in Settings. */
  redirectUri: string;
  /** Service API root used by connector_request. */
  baseUrl: string;
}

export interface ConnectorTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
}

export interface Connector extends ConnectorConfig {
  tokens?: ConnectorTokens;
}

const KEY = "struct-mobile.connectors.v1";
const verifierKey = (id: string) => `struct-mobile.connector-verifier.${id}`;

export function loadConnectors(): Connector[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(parsed) ? (parsed as Connector[]) : [];
  } catch {
    return [];
  }
}

function save(connectors: Connector[]): void {
  localStorage.setItem(KEY, JSON.stringify(connectors));
}

export function addConnector(
  config: Omit<ConnectorConfig, "id" | "redirectUri"> & { redirectUri?: string },
): Connector {
  const connector: Connector = {
    ...config,
    id: `con_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    redirectUri: config.redirectUri?.trim() || "http://127.0.0.1:43821/callback",
  };
  save([...loadConnectors(), connector]);
  if (isTauri()) void invoke("connectors_save", { connector }).catch(() => undefined);
  return connector;
}

export function removeConnector(id: string): void {
  save(loadConnectors().filter((connector) => connector.id !== id));
  localStorage.removeItem(verifierKey(id));
  if (isTauri()) void invoke("connectors_remove", { id }).catch(() => undefined);
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function createPkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(48)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: base64Url(new Uint8Array(digest)) };
}

/** Build the consent URL and remember the PKCE verifier for this connector. */
export async function beginAuth(id: string): Promise<string> {
  const connector = loadConnectors().find((entry) => entry.id === id);
  if (!connector) throw new Error("Connector not found.");
  const { verifier, challenge } = await createPkce();
  localStorage.setItem(verifierKey(id), verifier);
  const url = new URL(connector.authUrl);
  url.searchParams.set("client_id", connector.clientId);
  url.searchParams.set("redirect_uri", connector.redirectUri);
  url.searchParams.set("response_type", "code");
  if (connector.scopes.trim()) url.searchParams.set("scope", connector.scopes.trim());
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", id);
  return url.toString();
}

function extractCode(pasted: string): string {
  const value = pasted.trim();
  try {
    const url = new URL(value);
    const code = url.searchParams.get("code");
    if (code) return code;
  } catch {
    /* not a URL */
  }
  const match = value.match(/[?&]?code=([^&\s]+)/);
  return match ? decodeURIComponent(match[1]) : value;
}

/** Exchange the pasted redirect URL (or code) for tokens. */
export async function completeAuth(id: string, pasted: string): Promise<void> {
  const connector = loadConnectors().find((entry) => entry.id === id);
  if (!connector) throw new Error("Connector not found.");
  const code = extractCode(pasted);
  if (!code) throw new Error("Paste the redirect URL (or the code) first.");
  if (isTauri()) {
    // Token exchange runs in Rust (src-tauri/src/connectors.rs).
    const result = await invoke<{
      accessToken: string;
      refreshToken?: string | null;
      expiresAt?: number | null;
    }>("connector_exchange", {
      id,
      code,
      verifier: localStorage.getItem(verifierKey(id)) ?? "",
    });
    const tokens: ConnectorTokens = {
      accessToken: result.accessToken,
      refreshToken: result.refreshToken ?? undefined,
      expiresAt: result.expiresAt ?? undefined,
    };
    save(loadConnectors().map((entry) => (entry.id === id ? { ...entry, tokens } : entry)));
    localStorage.removeItem(verifierKey(id));
    return;
  }
  const response = await fetch(connector.tokenUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: connector.clientId,
      redirect_uri: connector.redirectUri,
      code_verifier: localStorage.getItem(verifierKey(id)) ?? "",
    }),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Token exchange failed (${response.status}): ${text.slice(0, 300)}`);
  }
  let data: {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error_description?: string;
  };
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("The token endpoint did not return JSON.");
  }
  if (!data.access_token) {
    throw new Error(data.error_description || "The token response had no access_token.");
  }
  const tokens: ConnectorTokens = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: data.expires_in ? Date.now() + data.expires_in * 1000 : undefined,
  };
  save(
    loadConnectors().map((entry) =>
      entry.id === id ? { ...entry, tokens } : entry,
    ),
  );
  localStorage.removeItem(verifierKey(id));
}

/** Store a token the user already has (e.g. from a developer console). */
export function setConnectorToken(
  id: string,
  accessToken: string,
  refreshToken?: string,
  expiresAt?: number,
): void {
  const token = accessToken.trim();
  if (!token) throw new Error("Paste an access token first.");
  save(
    loadConnectors().map((connector) =>
      connector.id === id
        ? {
            ...connector,
            tokens: {
              accessToken: token,
              refreshToken: refreshToken?.trim() || undefined,
              expiresAt,
            },
          }
        : connector,
    ),
  );
}

/** Call the connected service's API with its bearer token. */
export async function connectorRequest(
  idOrName: string,
  path: string,
  options: { method?: string; body?: string; headers?: Record<string, string> } = {},
): Promise<string> {
  const connector = loadConnectors().find(
    (entry) => entry.id === idOrName || entry.name.toLowerCase() === idOrName.toLowerCase(),
  );
  if (!connector) throw new Error(`Unknown connector: ${idOrName}`);
  if (!connector.tokens?.accessToken) throw new Error(`Connector "${connector.name}" is not connected.`);
  if (connector.tokens.expiresAt && connector.tokens.expiresAt < Date.now()) {
    throw new Error(`Connector "${connector.name}" expired. Reconnect it in Settings → Plugins.`);
  }
  if (isTauri()) {
    return invoke<string>("connector_http", {
      id: connector.id,
      path,
      method: options.method ?? null,
      body: options.body ?? null,
      headers: options.headers ?? null,
    });
  }
  const base = connector.baseUrl.replace(/\/+$/, "");
  const url = /^https?:\/\//i.test(path)
    ? path
    : `${base}${path.startsWith("/") ? path : `/${path}`}`;
  const response = await fetch(url, {
    method: options.method ?? "GET",
    headers: {
      Authorization: `Bearer ${connector.tokens.accessToken}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers ?? {}),
    },
    body: options.body,
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Connector API error (${response.status}): ${text.slice(0, 400)}`);
  return text.slice(0, 8000);
}
