import type { ToolResult, ToolSpec } from "./types";
import { invoke, isTauri } from "@tauri-apps/api/core";

/**
 * Connected-service plugins for the mobile agent. GitHub is fully portable
 * (plain REST); desktop-only bridges stay in the Struct desktop app.
 */

const GITHUB_KEY = "struct-mobile.github.v1";

interface GitHubAuth {
  token: string;
  login: string;
}

export function githubAuth(): GitHubAuth | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(GITHUB_KEY) ?? "null") as GitHubAuth | null;
    return parsed && typeof parsed.token === "string" && parsed.token ? parsed : null;
  } catch {
    return null;
  }
}

async function github(path: string, init: RequestInit = {}): Promise<unknown> {
  const auth = githubAuth();
  if (!auth) throw new Error("GitHub is not connected. Add a token in Settings → Plugins.");
  const response = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${auth.token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers ?? {}),
    },
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`GitHub API error (${response.status}): ${detail.slice(0, 300)}`);
  }
  return response.json();
}

/** Validate the token and remember it locally. Returns the GitHub login. */
export async function connectGitHub(token: string): Promise<string> {
  const trimmed = token.trim();
  if (!trimmed) throw new Error("Paste a GitHub token first.");
  if (isTauri()) {
    const login = await invoke<string>("github_connect", { token: trimmed });
    localStorage.setItem(GITHUB_KEY, JSON.stringify({ token: trimmed, login }));
    return login;
  }
  const response = await fetch("https://api.github.com/user", {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${trimmed}`,
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`GitHub rejected the token (${response.status}): ${detail.slice(0, 200)}`);
  }
  const user = (await response.json()) as { login?: string };
  const login = user.login ?? "github";
  localStorage.setItem(GITHUB_KEY, JSON.stringify({ token: trimmed, login }));
  return login;
}

export function disconnectGitHub(): void {
  localStorage.removeItem(GITHUB_KEY);
  if (isTauri()) void invoke("github_disconnect").catch(() => undefined);
}

/** Load the Rust-stored GitHub auth into the local cache. */
export async function hydrateGitHubAuth(): Promise<string | null> {
  if (!isTauri()) return githubAuth()?.login ?? null;
  try {
    const auth = await invoke<GitHubAuth | null>("github_auth");
    if (auth && auth.token) {
      localStorage.setItem(GITHUB_KEY, JSON.stringify(auth));
      return auth.login ?? null;
    }
  } catch {
    /* fall back to the cache */
  }
  return githubAuth()?.login ?? null;
}

export const GITHUB_TOOL_SPECS: ToolSpec[] = [
  {
    name: "github_repos",
    category: "network",
    description: "List the signed-in user's GitHub repositories, most recently updated first.",
    parameters: { type: "object", properties: {}, required: [] },
  },
  {
    name: "github_issues",
    category: "network",
    description: "List open issues for a GitHub repository (owner/name).",
    parameters: {
      type: "object",
      properties: {
        repo: { type: "string", description: "Repository as owner/name." },
        state: { type: "string", enum: ["open", "closed", "all"], description: "Issue state (default open)." },
      },
      required: ["repo"],
    },
  },
  {
    name: "github_create_issue",
    category: "network",
    description: "Create an issue in a GitHub repository. Ask the user before using it.",
    parameters: {
      type: "object",
      properties: {
        repo: { type: "string", description: "Repository as owner/name." },
        title: { type: "string", description: "Issue title." },
        body: { type: "string", description: "Issue body (Markdown)." },
      },
      required: ["repo", "title"],
    },
  },
];

export function isGitHubTool(name: string): boolean {
  return GITHUB_TOOL_SPECS.some((tool) => tool.name === name);
}

export async function executeGitHubTool(
  name: string,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  try {
    if (isTauri()) {
      const output = await invoke<string>("github_tool", { name, args });
      return { ok: true, output };
    }
    if (name === "github_repos") {
      const repos = (await github("/user/repos?per_page=10&sort=updated")) as Array<{
        full_name?: string;
        description?: string | null;
        private?: boolean;
      }>;
      return {
        ok: true,
        output:
          repos
            .map(
              (repo) =>
                `- ${repo.full_name}${repo.private ? " (private)" : ""}${
                  repo.description ? ` — ${repo.description}` : ""
                }`,
            )
            .join("\n") || "No repositories.",
      };
    }
    const repo = String(args.repo ?? "").trim();
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
      return { ok: false, output: "repo must look like owner/name." };
    }
    if (name === "github_issues") {
      const state = ["open", "closed", "all"].includes(String(args.state))
        ? String(args.state)
        : "open";
      const issues = (await github(`/repos/${repo}/issues?per_page=10&state=${state}`)) as Array<{
        number?: number;
        title?: string;
        state?: string;
        user?: { login?: string };
        pull_request?: unknown;
      }>;
      const real = issues.filter((issue) => !issue.pull_request);
      return {
        ok: true,
        output:
          real
            .map((issue) => `#${issue.number} [${issue.state}] ${issue.title} — @${issue.user?.login ?? "?"}`)
            .join("\n") || `No ${state} issues in ${repo}.`,
      };
    }
    if (name === "github_create_issue") {
      const title = String(args.title ?? "").trim();
      if (!title) return { ok: false, output: "title is required." };
      const created = (await github(`/repos/${repo}/issues`, {
        method: "POST",
        body: JSON.stringify({ title, body: String(args.body ?? "") }),
      })) as { html_url?: string; number?: number };
      return { ok: true, output: `Created issue #${created.number}: ${created.html_url}` };
    }
    return { ok: false, output: `Unknown GitHub tool: ${name}` };
  } catch (error) {
    return { ok: false, output: error instanceof Error ? error.message : String(error) };
  }
}
