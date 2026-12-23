// Shared by the host and the workspace MCP server, without pulling the MCP SDK into the host.
// "workspace" is reserved by Claude Code and silently dropped, so it is not used.
export const workspaceServerName = "project_files";
export const workspaceToolNames = ["list_directory", "glob", "grep", "read_file", "view_image"] as const;
// Offered only in chats with "Task updates" on.
export const recentWorkToolName = "recent_work";
// Only when the quoted Teams message has images.
export const quotedImageToolName = "view_quoted_image";
