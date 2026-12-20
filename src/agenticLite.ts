/*
 * Types and labels adapted from the Struct desktop agent (src/agentic.ts).
 * Kept local so the mobile app does not pull the whole desktop tool runtime.
 */

export interface AgenticActivity {
  id: string;
  /** Index of the assistant message this tool activity belongs to. */
  messageIndex?: number;
  /** Known tool name or a dynamic `mcp_<server>_<tool>` name. */
  tool: string;
  args: Record<string, unknown>;
  status: "pending" | "running" | "approved" | "denied" | "done" | "error";
  startedAt?: number;
  durationMs?: number;
  output?: string;
  error?: string;
  /** Structured tool payload (e.g. FsEntry[] from list_dir) for rich UI. */
  data?: unknown;
  /** Line diff (old → new) attached after a successful file mutation. */
  diff?: Array<{ type: "add" | "del" | "ctx"; text: string }>;
}

export interface FsEntry {
  name: string;
  path: string;
  is_dir: boolean;
  size: number | null;
  modified: number | null;
}

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
}

export const TOOL_LABELS: Record<string, string> = {
  get_open_files: "List open tabs",
  read_active_file: "Read active file",
  ask_user: "Ask user",
  open_browser_preview: "Open browser preview",
  read_file: "Read file",
  read_file_range: "Read file range",
  write_file: "Write file",
  append_file: "Append to file",
  replace_in_file: "Replace in file",
  edit_file_lines: "Edit line range",
  delete_file: "Delete file",
  delete_dir: "Delete folder",
  create_dir: "Create folder",
  list_dir: "List folder",
  search_files: "Search files",
  rename: "Rename / move",
  copy_file: "Copy file",
  file_info: "File info",
  run_command: "Run command",
  computer_info: "Describe desktop",
  computer_screenshot: "Capture screen",
  computer_move: "Move pointer",
  computer_click: "Click",
  computer_scroll: "Scroll",
  computer_type: "Type text",
  computer_key: "Press key",
  computer_open_app: "Open app",
  spawn_agents: "Run agent swarm",
  git_status: "Git status",
  git_diff: "Git diff",
  git_commit: "Git commit",
  web_search: "Web search",
  web_fetch: "Web fetch",
  http_request: "HTTP request",
  env_info: "Environment info",
  analyze_project_structure: "Analyze project",
  gmail_search: "Search Gmail",
  gmail_read: "Read Gmail message",
  gmail_send: "Send Gmail",
  spotify_search: "Search Spotify",
  spotify_now_playing: "Spotify now playing",
  spotify_playback: "Control Spotify playback",
  spotify_queue: "Queue Spotify track",
  github_repos: "List GitHub repositories",
  github_issues: "List GitHub issues",
  github_create_issue: "Create GitHub issue",
  higgsfield_generate_image: "Generate image (Higgsfield)",
  higgsfield_generate_video: "Generate video (Higgsfield)",
  higgsfield_job_status: "Higgsfield job status",
  media_probe: "Inspect media file",
  media_frame: "Extract video frame",
  media_trim: "Trim media",
  media_convert: "Convert media",
  media_editor_open: "Open in media editor",
  media_editor_snapshot: "Media editor snapshot",
  media_editor_apply: "Edit in media editor",
  media_ai_edit: "AI edit image",
  media_generate: "Generate media",
  desktop_show_viewer: "Show desktop viewer",
};
