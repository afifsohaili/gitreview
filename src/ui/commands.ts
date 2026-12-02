import type { Command } from "./palette-model"

export type CommandArgs = "none" | "text" | "path" | "number"

export type CommandSpec = {
  id: string
  label: string
  args?: CommandArgs
  run?: string
}

export type ParseErrorCode =
  | "empty"
  | "unknown"
  | "unclosed-quote"
  | "unexpected-args"
  | "missing-args"
  | "invalid-args"
  | "too-many"

export type ParseError = {
  code: ParseErrorCode
  message: string
  suggestion?: string
}

export type ParsedCommand = {
  name: string
  args: string[]
  value: string
  argumentMode: boolean
  trailingSpace: boolean
  spec: CommandSpec | null
  error: ParseError | null
}

export type Completion = {
  id: string
  label: string
  args: CommandArgs
  completed: string
}

export type CommandHistory = {
  entries: string[]
  cursor: number
  draft: string
}

export type SequenceResult = {
  parts: string[]
  truncated: boolean
  error: ParseError | null
}

export const HISTORY_LIMIT = 100

export const SEQUENCE_LIMIT = 10

export const PALETTE_COMMANDS: readonly Command[] = [
  { id: "budget", label: "toggle review budget", keys: "t" },
  { id: "checklist", label: "toggle review checklist", keys: "ctrl+x" },
  { id: "filter", label: "filter files by path", keys: "/" },
  { id: "search", label: "search inside the diff", keys: "F" },
  { id: "syntax", label: "toggle syntax highlighting", keys: "H" },
  { id: "whitespace", label: "draw whitespace marks", keys: "" },
  { id: "split", label: "toggle side-by-side diff", keys: "ctrl+s" },
  { id: "wrap", label: "toggle line wrap", keys: "W" },
  { id: "reviewed", label: "mark file reviewed", keys: "r" },
  { id: "hide-reviewed", label: "hide reviewed files", keys: "v" },
  { id: "noise", label: "hide lockfiles and docs", keys: "f" },
  { id: "reload", label: "re-read the diff", keys: "R" },
  { id: "watch", label: "watch the repository", keys: "w" },
  { id: "export", label: "export review as markdown", keys: "E" },
  { id: "export-json", label: "export review as JSON", keys: "E" },
  { id: "help", label: "show every key", keys: "?" },
  { id: "github", label: "submit review to GitHub", keys: "ctrl+g" },
  { id: "playlist-next", label: "next file in the review playlist", keys: "]g" },
  { id: "playlist-prev", label: "previous file in the review playlist", keys: "[g" },
  { id: "focus", label: "focus on one hunk at a time", keys: "Z" },
  { id: "focus-next", label: "next hunk in focus mode", keys: "]h" },
  { id: "focus-prev", label: "previous hunk in focus mode", keys: "[h" },
  { id: "risk-sort", label: "sort the tree by risk", keys: "" },
  { id: "test-gaps", label: "list changed files without a test change", keys: "X" },
  { id: "comment-merge", label: "merge duplicate comments", keys: "" },
  { id: "comment-apply", label: "apply this comment to every occurrence", keys: "" },
  { id: "memory", label: "show the memory budget", keys: "" },
  { id: "outline", label: "toggle the file outline", keys: "O" },
  { id: "commits", label: "review commit by commit", keys: "" },
  { id: "history", label: "file history", keys: "g h" },
  { id: "blame", label: "toggle blame", keys: "B" },
  { id: "quickfix", label: "list every open item", keys: "ctrl+q" },
  { id: "quit", label: "save and quit", keys: "q" },
]

const PALETTE_ARGUMENTS: Readonly<Record<string, CommandArgs>> = {
  filter: "text",
  search: "text",
  export: "text",
  whitespace: "text",
}

export const DEFAULT_COMMANDS: readonly CommandSpec[] = [
  ...PALETTE_COMMANDS.map((command) => ({
    id: command.id,
    label: command.label,
    args: PALETTE_ARGUMENTS[command.id] ?? "none",
  })),
  { id: "send", label: "send queued comments", args: "none" },
  { id: "theme", label: "set the colour theme dark or light", args: "text" },
  { id: "mark", label: "set a mark a-z", args: "text" },
  { id: "jump", label: "jump to a mark a-z", args: "text" },
  { id: "open", label: "open a changed file by path", args: "path" },
  { id: "line", label: "jump to a line in the current file", args: "number" },
]

const NUMBER_PATTERN = /^\d+$/

const QUOTES = new Set(['"', "'"])

const isSpace = (char: string | undefined): boolean => char === " " || char === "\t"

export function actionFor(spec: CommandSpec): string {
  return spec.run ?? spec.id
}

export function findCommand(
  id: string,
  registry: readonly CommandSpec[] = DEFAULT_COMMANDS,
): CommandSpec | null {
  const wanted = id.trim().toLowerCase()
  return registry.find((spec) => spec.id.toLowerCase() === wanted) ?? null
}

export function editDistance(left: string, right: string): number {
  const a = [...left.toLowerCase()]
  const b = [...right.toLowerCase()]
  const row: number[] = Array.from({ length: b.length + 1 }, (_value, index) => index)
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0]
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const saved = row[j]
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + cost)
      previous = saved
    }
  }
  return row[b.length] ?? 0
}

export function nearestCommand(
  name: string,
  registry: readonly CommandSpec[] = DEFAULT_COMMANDS,
): string | null {
  let best: string | null = null
  let bestDistance = Number.POSITIVE_INFINITY
  for (const spec of registry) {
    const distance = editDistance(name.trim(), spec.id)
    if (distance < bestDistance) {
      best = spec.id
      bestDistance = distance
    }
  }
  return bestDistance <= 2 ? best : null
}

type TokenizeOutcome = {
  tokens: string[]
  firstEnd: number
  error: ParseError | null
}

function tokenize(body: string): TokenizeOutcome {
  const tokens: string[] = []
  let current = ""
  let started = false
  let firstEnd = -1
  let quote: string | null = null
  let quoteAt = -1

  for (let at = 0; at < body.length; at++) {
    const char = body[at]
    if (quote) {
      if (char === "\\" && at + 1 < body.length && (body[at + 1] === quote || body[at + 1] === "\\")) {
        current += body[at + 1]
        at++
        continue
      }
      if (char === quote) {
        quote = null
        if (firstEnd < 0 && tokens.length === 0) firstEnd = at + 1
        continue
      }
      current += char
      continue
    }
    if (QUOTES.has(char)) {
      quote = char
      quoteAt = at
      started = true
      continue
    }
    if (isSpace(char)) {
      if (started) {
        tokens.push(current)
        current = ""
        started = false
        if (firstEnd < 0) firstEnd = at
      }
      continue
    }
    current += char
    started = true
  }

  if (quote) {
    return {
      tokens,
      firstEnd,
      error: {
        code: "unclosed-quote",
        message: `parseCommandLine: unterminated ${quote === '"' ? "double" : "single"} quote at column ${quoteAt + 1} in ${JSON.stringify(body)}; close it and press enter`,
      },
    }
  }
  if (started) {
    tokens.push(current)
    if (firstEnd < 0) firstEnd = body.length
  }
  return { tokens, firstEnd, error: null }
}

function stripPrefix(input: string): string {
  const trimmed = input.replace(/^\s+/, "")
  const withoutColon = trimmed.startsWith(":") ? trimmed.slice(1) : trimmed
  return withoutColon.replace(/^\s+/, "")
}

function argumentError(spec: CommandSpec, args: string[]): ParseError | null {
  const kind = spec.args ?? "none"
  if (kind === "none") {
    if (args.length === 0) return null
    return {
      code: "unexpected-args",
      message: `parseCommandLine: "${spec.id}" takes no arguments, got ${JSON.stringify(args.join(" "))}; remove them and press enter`,
    }
  }
  if (kind === "number") {
    if (args.length === 0) {
      return {
        code: "missing-args",
        message: `parseCommandLine: "${spec.id}" needs a number; type :${spec.id} 42 and press enter`,
      }
    }
    if (args.length > 1 || !NUMBER_PATTERN.test(args[0])) {
      return {
        code: "invalid-args",
        message: `parseCommandLine: "${spec.id}" expects one whole number, got ${JSON.stringify(args.join(" "))}; type :${spec.id} 42 and press enter`,
      }
    }
  }
  return null
}

export function parseCommandLine(
  input: string,
  registry: readonly CommandSpec[] = DEFAULT_COMMANDS,
): ParsedCommand {
  const body = stripPrefix(input)
  const trailingSpace = body.length > 0 && /\s$/.test(body)
  const scanned = tokenize(body)
  const empty: ParsedCommand = {
    name: "",
    args: [],
    value: "",
    argumentMode: false,
    trailingSpace,
    spec: null,
    error: {
      code: "empty",
      message: `parseCommandLine: empty command in ${JSON.stringify(input)}; type a name such as :budget and press enter`,
    },
  }
  if (scanned.error) {
    return {
      ...empty,
      name: scanned.tokens[0]?.toLowerCase() ?? "",
      args: scanned.tokens.slice(1),
      value: scanned.tokens.slice(1).join(" "),
      argumentMode: scanned.tokens.length > 1,
      error: scanned.error,
    }
  }
  if (scanned.tokens.length === 0) return empty

  const name = scanned.tokens[0].toLowerCase()
  const args = scanned.tokens.slice(1)
  const value = args.join(" ")
  const argumentMode =
    args.length > 0 || (scanned.firstEnd >= 0 && /\s/.test(body.slice(scanned.firstEnd)))
  const spec = registry.find((entry) => entry.id.toLowerCase() === name) ?? null

  if (!spec) {
    const suggestion = nearestCommand(name, registry)
    return {
      name,
      args,
      value,
      argumentMode,
      trailingSpace,
      spec: null,
      error: {
        code: "unknown",
        message: suggestion
          ? `parseCommandLine: unknown command ${JSON.stringify(name)}; did you mean "${suggestion}"? press tab to complete`
          : `parseCommandLine: unknown command ${JSON.stringify(name)}; press tab to list the commands`,
        suggestion: suggestion ?? undefined,
      },
    }
  }

  const error = argumentError(spec, args)
  return { name, args, value, argumentMode, trailingSpace, spec, error }
}

export function completeCommand(
  input: string,
  registry: readonly CommandSpec[] = DEFAULT_COMMANDS,
): Completion[] {
  const body = stripPrefix(input)
  if (/\s/.test(body)) return []
  const prefix = body.toLowerCase()
  return registry
    .filter((spec) => spec.id.toLowerCase().startsWith(prefix))
    .map((spec) => {
      const kind = spec.args ?? "none"
      return {
        id: spec.id,
        label: spec.label,
        args: kind,
        completed: kind === "none" ? spec.id : `${spec.id} `,
      }
    })
}

export function commandHistory(): CommandHistory {
  return { entries: [], cursor: -1, draft: "" }
}

export function historyPush(history: CommandHistory, input: string): CommandHistory {
  const entry = input.trim()
  if (entry.length === 0) return history
  const last = history.entries[history.entries.length - 1]
  if (last === entry) return { entries: history.entries, cursor: -1, draft: "" }
  const entries = [...history.entries, entry]
  const trimmed = entries.length > HISTORY_LIMIT ? entries.slice(entries.length - HISTORY_LIMIT) : entries
  return { entries: trimmed, cursor: -1, draft: "" }
}

export function historyUp(history: CommandHistory, draft = ""): CommandHistory {
  if (history.entries.length === 0) return { entries: [], cursor: -1, draft }
  if (history.cursor < 0) {
    return { entries: history.entries, cursor: history.entries.length - 1, draft }
  }
  return { ...history, cursor: Math.max(0, history.cursor - 1) }
}

export function historyDown(history: CommandHistory): CommandHistory {
  if (history.cursor < 0) return history
  const next = history.cursor + 1
  if (next >= history.entries.length) {
    return { entries: history.entries, cursor: -1, draft: history.draft }
  }
  return { ...history, cursor: next }
}

export function historyValue(history: CommandHistory): string {
  if (history.cursor < 0) return history.draft
  return history.entries[history.cursor] ?? history.draft
}

export function historyReset(history: CommandHistory): CommandHistory {
  if (history.cursor < 0 && history.draft === "") return history
  return { entries: history.entries, cursor: -1, draft: "" }
}

export function expandSequence(input: string): SequenceResult {
  const parts: string[] = []
  let current = ""
  let quote: string | null = null
  let quoteAt = -1

  const push = () => {
    const part = current.trim()
    if (part.length > 0) parts.push(part)
    current = ""
  }

  for (let at = 0; at < input.length; at++) {
    const char = input[at]
    if (quote) {
      current += char
      if (char === "\\" && at + 1 < input.length) {
        current += input[at + 1]
        at++
        continue
      }
      if (char === quote) quote = null
      continue
    }
    if (QUOTES.has(char)) {
      quote = char
      quoteAt = at
      current += char
      continue
    }
    if (char === ";") {
      push()
      continue
    }
    current += char
  }
  push()

  if (quote) {
    return {
      parts,
      truncated: false,
      error: {
        code: "unclosed-quote",
        message: `expandSequence: unterminated quote at column ${quoteAt + 1} in ${JSON.stringify(input)}; close it and press enter`,
      },
    }
  }
  if (parts.length > SEQUENCE_LIMIT) {
    return {
      parts: parts.slice(0, SEQUENCE_LIMIT),
      truncated: true,
      error: {
        code: "too-many",
        message: `expandSequence: ${parts.length} commands in one sequence; the cap is ${SEQUENCE_LIMIT}, so ${parts.length - SEQUENCE_LIMIT} were dropped; split it and try again`,
      },
    }
  }
  return { parts, truncated: false, error: null }
}
