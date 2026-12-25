export type ConnectorPreset = {
  id: "google" | "slack" | "notion" | "linear" | "github";
  name: string;
  authUrl: string;
  tokenUrl: string;
  scopes: string;
  baseUrl: string;
  flow: "PKCE" | "OAuth (backend/client secret)";
  notes: string;
};

export const CONNECTOR_PRESETS: ConnectorPreset[] = [
  {
    id: "google",
    name: "Google Workspace",
    authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    scopes:
      "openid email https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/drive.readonly",
    baseUrl: "https://www.googleapis.com",
    flow: "PKCE",
    notes: "Configure an Android/Web OAuth client and register the displayed redirect URI.",
  },
  {
    id: "slack",
    name: "Slack",
    authUrl: "https://slack.com/oauth/v2/authorize",
    tokenUrl: "https://slack.com/api/oauth.v2.access",
    scopes: "channels:history chat:write search:read",
    baseUrl: "https://slack.com/api",
    flow: "OAuth (backend/client secret)",
    notes: "Slack OAuth commonly requires a backend/client secret; use only a provider flow verified for this app.",
  },
  {
    id: "notion",
    name: "Notion",
    authUrl: "https://api.notion.com/v1/oauth/authorize",
    tokenUrl: "https://api.notion.com/v1/oauth/token",
    scopes: "",
    baseUrl: "https://api.notion.com/v1",
    flow: "OAuth (backend/client secret)",
    notes: "Notion's public OAuth flow generally requires confidential integration credentials and a backend.",
  },
  {
    id: "linear",
    name: "Linear",
    authUrl: "https://linear.app/oauth/authorize",
    tokenUrl: "https://api.linear.app/oauth/token",
    scopes: "read write",
    baseUrl: "https://api.linear.app",
    flow: "OAuth (backend/client secret)",
    notes: "Verify the app's OAuth policy and whether a backend is required before connecting.",
  },
  {
    id: "github",
    name: "GitHub",
    authUrl: "https://github.com/login/oauth/authorize",
    tokenUrl: "https://github.com/login/oauth/access_token",
    scopes: "repo read:user",
    baseUrl: "https://api.github.com",
    flow: "OAuth (backend/client secret)",
    notes: "Use the dedicated GitHub plugin/PAT. GitHub OAuth apps generally need a backend exchange.",
  },
];
