export type ActionId =
  | "quit"
  | "move-down"
  | "move-up"
  | "move-file-down"
  | "move-file-up"
  | "half-page-down"
  | "half-page-up"
  | "page-down"
  | "page-up"
  | "scroll-down"
  | "scroll-up"
  | "top"
  | "bottom"
  | "scroll-left"
  | "scroll-right"
  | "scroll-start"
  | "go-to-file"
  | "filter"
  | "comment"
  | "delete-comment"
  | "send-all"
  | "send-one"
  | "pick-session"
  | "reviewed"
  | "reload"
  | "hide-reviewed"
  | "toggle-noise"
  | "watch"
  | "fold-open"
  | "fold-close"
  | "fold-toggle"

export type KeyEntry = {
  action: ActionId
  keys: string[]
  label: string
  hint: boolean
}

/**
 * One table for dispatch, footer hints and help. Keep it pure data: keys.ts
 * resolves a key to an action id, the app owns what the action does.
 */
export const KEYMAP: KeyEntry[] = [
  { action: "move-down", keys: ["j", "down"], label: "one row down", hint: true },
  { action: "move-up", keys: ["k", "up"], label: "one row up", hint: true },
  { action: "move-file-down", keys: ["ctrl+j", "ctrl+n", "]f", "J"], label: "next file", hint: true },
  { action: "move-file-up", keys: ["ctrl+p", "ctrl+k", "[f", "K"], label: "previous file", hint: true },
  { action: "half-page-down", keys: ["ctrl+d", "ctrl+f"], label: "half page down", hint: true },
  { action: "half-page-up", keys: ["ctrl+u", "ctrl+b"], label: "half page up", hint: true },
  { action: "page-down", keys: ["pagedown"], label: "full page down", hint: false },
  { action: "page-up", keys: ["pageup"], label: "full page up", hint: false },
  { action: "scroll-down", keys: ["ctrl+e"], label: "scroll one row", hint: false },
  { action: "scroll-up", keys: ["ctrl+y"], label: "scroll one row back", hint: false },
  { action: "top", keys: ["gg"], label: "first row", hint: true },
  { action: "bottom", keys: ["G"], label: "last row", hint: true },
  { action: "scroll-left", keys: ["h", "left"], label: "scroll code left", hint: true },
  { action: "scroll-right", keys: ["l", "right"], label: "scroll code right", hint: true },
  { action: "scroll-start", keys: ["0"], label: "back to column 1", hint: false },
  { action: "go-to-file", keys: ["ctrl+o"], label: "go to file", hint: true },
  { action: "filter", keys: ["/"], label: "filter files by path", hint: true },
  { action: "comment", keys: ["c", "enter"], label: "comment on line", hint: true },
  { action: "delete-comment", keys: ["dd"], label: "delete comment", hint: false },
  { action: "send-all", keys: ["s"], label: "send queued", hint: true },
  { action: "send-one", keys: ["S"], label: "send this comment", hint: false },
  { action: "pick-session", keys: ["o"], label: "pick opencode session", hint: true },
  { action: "reviewed", keys: ["r"], label: "mark reviewed", hint: true },
  { action: "reload", keys: ["R"], label: "re-read the diff", hint: false },
  { action: "hide-reviewed", keys: ["v"], label: "hide reviewed files", hint: false },
  { action: "toggle-noise", keys: ["f"], label: "hide noise", hint: true },
  { action: "watch", keys: ["w"], label: "watch the repo", hint: false },
  { action: "fold-open", keys: ["zo"], label: "open directory", hint: false },
  { action: "fold-close", keys: ["zc"], label: "close directory", hint: false },
  { action: "fold-toggle", keys: ["za"], label: "toggle directory", hint: false },
  { action: "quit", keys: ["q", "ctrl+c"], label: "save and quit", hint: true },
]

const byKey = new Map<string, ActionId>()
for (const entry of KEYMAP) for (const key of entry.keys) byKey.set(key, entry.action)

export function actionFor(key: string): ActionId | undefined {
  return byKey.get(key)
}

export function hintLine(): string {
  const priority: ActionId[] = [
    "move-down",
    "move-file-down",
    "go-to-file",
    "filter",
    "comment",
    "send-all",
    "reviewed",
    "pick-session",
    "toggle-noise",
    "quit",
  ]
  return priority
    .map((action) => {
      const entry = KEYMAP.find((item) => item.action === action)
      return entry ? `${entry.keys[0]} ${entry.label.split(" ").slice(0, 2).join(" ")}` : ""
    })
    .filter(Boolean)
    .join(" · ")
}
