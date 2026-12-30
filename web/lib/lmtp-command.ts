export type LmtpPanelTab =
  | "board"
  | "agents"
  | "tasks"
  | "questions"
  | "loops"
  | "memory"
  | "git"
  | "settings"

export type LmtpPanelRequest = {
  seq: number
  tab: LmtpPanelTab
  group?: string
}

/** Bare management commands open their workbench panel; arguments keep native semantics. */
export function lmtpCommandTarget(
  commandName: string,
  args: string,
): { tab: LmtpPanelTab; group?: string } | null {
  if (args) return null
  switch (commandName) {
    case "memory":
      return { tab: "memory" }
    case "lmtp-settings":
      return { tab: "settings", group: "plugins" }
    case "subagents":
      return { tab: "agents" }
    case "tasks":
      return { tab: "tasks" }
    case "questions":
      return { tab: "questions" }
    case "loop":
      return { tab: "loops" }
    case "worktrees":
      return { tab: "git" }
    case "poteto-kanban":
      return { tab: "board" }
    case "context":
      return { tab: "settings", group: "context" }
    default:
      return null
  }
}
