import { KEYMAP, type ActionId } from "./keymap"

export const HELP_GROUPS = ["move", "file", "comment", "review", "view", "system"] as const

export type HelpGroup = (typeof HELP_GROUPS)[number]

export type HelpEntry = {
  id: string
  keys: string[]
  label: string
  group: HelpGroup
  hint: boolean
}

export type ExtraAction = {
  id: string
  keys: string[]
  label: string
  group: HelpGroup
}

/**
 * Actions the app dispatches but `KEYMAP` does not carry yet. They join the same
 * help table, so a footer hint can name a key that has no `ActionId` entry.
 * `ctrl+y` is already `scroll-up` in `KEYMAP`; its row merges instead of
 * repeating the key.
 */
export const EXTRA_ACTIONS: ExtraAction[] = [
  { id: "select-range", keys: ["V"], label: "select a line range", group: "move" },
  { id: "search", keys: ["F"], label: "search inside the diff", group: "view" },
  { id: "budget", keys: ["t"], label: "review budget", group: "review" },
  { id: "syntax", keys: ["H"], label: "toggle syntax highlighting", group: "view" },
  { id: "checklist-toggle", keys: ["x"], label: "tick checklist item", group: "review" },
  { id: "checklist", keys: ["ctrl+x"], label: "open review checklist", group: "review" },
  { id: "next-match", keys: ["n"], label: "next search match", group: "view" },
  { id: "prev-match", keys: ["N"], label: "previous search match", group: "view" },
  { id: "cycle-severity", keys: ["a"], label: "cycle severity", group: "comment" },
  { id: "cycle-category", keys: ["A", "shift+tab"], label: "cycle category", group: "comment" },
  { id: "cycle-field", keys: ["tab"], label: "next severity field", group: "comment" },
  { id: "scroll-up", keys: ["ctrl+y"], label: "scroll one row back", group: "move" },
  { id: "help", keys: ["?"], label: "show every key", group: "system" },
  { id: "palette", keys: [":"], label: "run a command", group: "system" },
  { id: "confirm", keys: ["return"], label: "run the highlighted item", group: "system" },
  { id: "dismiss", keys: ["escape"], label: "close without running", group: "system" },
  { id: "clear-input", keys: ["ctrl+u"], label: "clear the input", group: "system" },
  { id: "split", keys: ["ctrl+s"], label: "toggle side-by-side", group: "view" },
  { id: "wrap", keys: ["W"], label: "toggle line wrapping", group: "view" },
  { id: "export", keys: ["E"], label: "export review as markdown", group: "review" },
  { id: "github", keys: ["ctrl+g"], label: "submit review to GitHub", group: "review" },
  { id: "yank", keys: ["y"], label: "yank path:line", group: "move" },
  { id: "yank-file", keys: ["Y"], label: "yank the file path", group: "move" },
  { id: "playlist-next", keys: ["]g"], label: "next playlist file", group: "file" },
  { id: "playlist-prev", keys: ["[g"], label: "previous playlist file", group: "file" },
  { id: "risk-sort", keys: [], label: "sort the tree by risk", group: "view" },
  { id: "test-gaps", keys: ["X"], label: "files without a test change", group: "review" },
  { id: "set-mark", keys: ["m"], label: "set a mark", group: "move" },
  { id: "jump-mark", keys: ["'"], label: "jump to a mark", group: "move" },
  { id: "jump-back", keys: ["[o"], label: "jump back", group: "move" },
  { id: "jump-forward", keys: ["]o", "ctrl+i"], label: "jump forward", group: "move" },
  { id: "focus", keys: ["Z"], label: "focus one hunk", group: "view" },
  { id: "outline", keys: ["O"], label: "toggle the file outline", group: "view" },
  { id: "commits", keys: [":commits"], label: "review commit by commit", group: "review" },
  { id: "history", keys: ["g h"], label: "file history", group: "file" },
  { id: "blame", keys: ["B"], label: "toggle blame", group: "view" },
  { id: "quickfix", keys: ["ctrl+q"], label: "list every open item", group: "review" },
  { id: "bulk", keys: ["space"], label: "select a file for bulk actions", group: "file" },
  { id: "next-hunk", keys: ["]h"], label: "next hunk", group: "move" },
  { id: "prev-hunk", keys: ["[h"], label: "previous hunk", group: "move" },
]

const GROUP_OF: Record<ActionId, HelpGroup> = {
  "quit": "system",
  "move-down": "move",
  "move-up": "move",
  "move-file-down": "file",
  "move-file-up": "file",
  "half-page-down": "move",
  "half-page-up": "move",
  "page-down": "move",
  "page-up": "move",
  "scroll-down": "move",
  "scroll-up": "move",
  "top": "move",
  "bottom": "move",
  "scroll-left": "move",
  "scroll-right": "move",
  "scroll-start": "move",
  "go-to-file": "file",
  "filter": "file",
  "comment": "comment",
  "delete-comment": "comment",
  "send-all": "comment",
  "send-one": "comment",
  "pick-session": "system",
  "reviewed": "review",
  "reload": "system",
  "hide-reviewed": "file",
  "toggle-noise": "view",
  "watch": "system",
  "fold-open": "file",
  "fold-close": "file",
  "fold-toggle": "file",
}

/** Every action once, `KEYMAP` order first, then extras. Extra keys merge by id. */
export function helpEntries(): HelpEntry[] {
  const merged = new Map<string, HelpEntry>()
  for (const entry of KEYMAP) {
    merged.set(entry.action, {
      id: entry.action,
      keys: [...entry.keys],
      label: entry.label,
      group: GROUP_OF[entry.action],
      hint: entry.hint,
    })
  }
  for (const extra of EXTRA_ACTIONS) {
    const existing = merged.get(extra.id)
    if (existing) {
      for (const key of extra.keys) if (!existing.keys.includes(key)) existing.keys.push(key)
      continue
    }
    merged.set(extra.id, {
      id: extra.id,
      keys: [...extra.keys],
      label: extra.label,
      group: extra.group,
      hint: true,
    })
  }
  return [...merged.values()]
}

export type HelpRow = { kind: "group"; group: HelpGroup } | { kind: "entry"; entry: HelpEntry }

export function helpRows(entries: readonly HelpEntry[]): HelpRow[] {
  const rows: HelpRow[] = []
  for (const group of HELP_GROUPS) {
    const members = entries.filter((entry) => entry.group === group)
    if (members.length === 0) continue
    rows.push({ kind: "group", group })
    for (const entry of members) rows.push({ kind: "entry", entry })
  }
  return rows
}

/** Case-insensitive text or key search. Empty query keeps every entry. */
export function filterHelp(entries: readonly HelpEntry[], query: string): HelpEntry[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return [...entries]
  return entries.filter(
    (entry) =>
      entry.label.toLowerCase().includes(needle) ||
      entry.id.toLowerCase().includes(needle) ||
      entry.keys.some((key) => key.toLowerCase().includes(needle)),
  )
}

/** Continuations for a pending prefix (`g`, `z`, `]`, `[`, `d`). Empty prefix shows nothing. */
export function prefixHelp(entries: readonly HelpEntry[], prefix: string): HelpEntry[] {
  if (!prefix) return []
  return entries.filter((entry) => entry.keys.some((key) => key.startsWith(prefix) && key !== prefix))
}

/** Rows left for entries after two borders, the search line and the hint line. */
export function helpVisibleRows(height: number): number {
  return Math.max(1, Math.trunc(height) - 4)
}

export function helpWindow(
  rows: readonly HelpRow[],
  cursor: number,
  height: number,
): { start: number; rows: HelpRow[] } {
  if (rows.length === 0) return { start: 0, rows: [] }
  const visible = helpVisibleRows(height)
  const safe = Math.min(Math.max(0, Math.trunc(cursor) || 0), rows.length - 1)
  const start = Math.min(Math.max(0, safe - visible + 1), Math.max(0, rows.length - visible))
  return { start, rows: rows.slice(start, start + visible) }
}
