export type Macro = { keys: string[] }

export type MacroBook = Record<string, Macro>

export type RecordingState = {
  book: MacroBook
  key: string
  keys: string[]
}

export type StopResult = { book: MacroBook; macro: Macro }

export type PlayOptions = {
  maxKeys?: number
  key?: string
  active?: readonly string[]
}

export type KeyStroke = {
  name: string
  sequence: string
  ctrl: boolean
  meta: boolean
  shift: boolean
}

export type KeyLike = {
  name: string
  sequence?: string
  ctrl?: boolean
  meta?: boolean
  shift?: boolean
}

export class MacroError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "MacroError"
  }
}

export const DEFAULT_MAX_KEYS = 500

export const STOP_KEY = "Q"

export const REPLAY_KEY = "at"

const KEY_PATTERN = /^[a-z]$/

const PREVIEW_KEYS = 6

const NAMED_KEYS: ReadonlySet<string> = new Set<string>([
  "return",
  "enter",
  "escape",
  "tab",
  "backspace",
  "delete",
  "insert",
  "home",
  "end",
  "down",
  "up",
  "left",
  "right",
  "pagedown",
  "pageup",
  "space",
])

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const cloneBook = (book: MacroBook): MacroBook => {
  const copy: MacroBook = {}
  for (const [key, macro] of Object.entries(book)) copy[key] = { keys: [...macro.keys] }
  return copy
}

const requireKey = (call: string, key: string): void => {
  if (KEY_PATTERN.test(key)) return
  throw new MacroError(
    `${call}: invalid key ${JSON.stringify(key)}; use one letter a-z, then try again`,
  )
}

export function isMacroKey(key: string): boolean {
  return KEY_PATTERN.test(key)
}

export function startRecording(book: MacroBook, key: string): RecordingState {
  requireKey("startRecording", key)
  return { book: cloneBook(book), key, keys: [] }
}

/** Digits are ordinary keys here: a recorded `5j` replays as `5` then `j`. */
export function recordKey(state: RecordingState, key: string): RecordingState {
  if (key.length === 0 || key === STOP_KEY) return state
  return { ...state, keys: [...state.keys, key] }
}

export function stopRecording(state: RecordingState): StopResult {
  const macro: Macro = { keys: [...state.keys] }
  const book = cloneBook(state.book)
  book[state.key] = macro
  return { book, macro }
}

const replaysSelf = (macro: Macro, key: string): boolean => {
  for (let index = 0; index < macro.keys.length - 1; index++) {
    const prefix = macro.keys[index]
    if ((prefix === REPLAY_KEY || prefix === "@") && macro.keys[index + 1] === key) return true
  }
  return false
}

export function playKeys(macro: Macro, options: PlayOptions = {}): string[] {
  const cap =
    options.maxKeys === undefined || !Number.isFinite(options.maxKeys)
      ? DEFAULT_MAX_KEYS
      : Math.max(1, Math.floor(options.maxKeys))
  const key = options.key
  if (key !== undefined) {
    if ((options.active ?? []).includes(key)) {
      throw new MacroError(
        `playKeys: macro @${key} is already playing; a replay cannot call itself, so stop it or drop the @${key} inside it`,
      )
    }
    if (replaysSelf(macro, key)) {
      throw new MacroError(
        `playKeys: macro @${key} replays itself; drop the @${key} inside it and record again`,
      )
    }
  }
  return macro.keys.slice(0, cap)
}

export function canPlay(book: MacroBook, key: string): boolean {
  if (!isMacroKey(key)) return false
  const macro = book[key]
  return macro !== undefined && macro.keys.length > 0
}

export function describeMacro(key: string, macro: Macro): string {
  const tag = `@${key}`
  const count = macro.keys.length
  if (count === 0) return `${tag} (empty)`
  const preview = macro.keys.slice(0, PREVIEW_KEYS).join(" ")
  const tail = count > PREVIEW_KEYS ? " …" : ""
  return `${tag} (${count} key${count === 1 ? "" : "s"}: ${preview}${tail})`
}

export function serializeMacros(book: MacroBook): string {
  const kept: MacroBook = {}
  for (const [key, macro] of Object.entries(book)) {
    if (!isMacroKey(key)) continue
    if (!isRecord(macro) || !Array.isArray(macro.keys)) continue
    const keys = macro.keys.filter((entry): entry is string => typeof entry === "string" && entry.length > 0)
    kept[key] = { keys }
  }
  return JSON.stringify({ version: 1, macros: kept })
}

const readKeys = (value: unknown): string[] | null => {
  const source = Array.isArray(value) ? value : isRecord(value) && Array.isArray(value.keys) ? value.keys : null
  if (source === null) return null
  return source.filter((entry): entry is string => typeof entry === "string" && entry.length > 0)
}

/** Junk is skipped, never thrown: a stale or hand-edited state file keeps the reviewer in the diff. */
export function parseMacros(json: string): MacroBook {
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    return {}
  }
  if (!isRecord(parsed)) return {}
  const source = isRecord(parsed.macros) ? parsed.macros : parsed

  const book: MacroBook = {}
  for (const [key, value] of Object.entries(source)) {
    if (!isMacroKey(key)) continue
    const keys = readKeys(value)
    if (keys === null) continue
    book[key] = { keys: keys.slice(0, DEFAULT_MAX_KEYS) }
  }
  return book
}

export function keyToken(event: KeyLike): string {
  const name = event.name
  const sequence = typeof event.sequence === "string" ? event.sequence : ""
  if (event.ctrl === true) return `ctrl+${name}`
  if (event.meta === true) return `meta+${name}`
  if (/^[A-Z]$/.test(sequence) && name.toLowerCase() === sequence.toLowerCase()) return sequence
  if (name === "@" || name === "at" || sequence === "@") return REPLAY_KEY
  if (name === "'" || name === "quote") return "quote"
  if (name === "space" || sequence === " ") return "space"
  if (NAMED_KEYS.has(name)) return name
  if (name.length === 1) return name
  if (sequence.length === 1) return sequence
  return name
}

export function keyEvent(token: string): KeyStroke {
  const parts = token.split("+").filter((part) => part.length > 0)
  const base = parts[parts.length - 1] ?? ""
  const modifiers = new Set(parts.slice(0, -1))
  const letter = /^[A-Z]$/.test(base)
  const modified = modifiers.has("ctrl") || modifiers.has("meta")
  const name = letter ? base.toLowerCase() : base
  const sequence = modified
    ? ""
    : token === REPLAY_KEY
      ? "@"
      : token === "quote"
        ? "'"
        : token === "space"
          ? " "
          : base.length === 1
            ? base
            : ""
  return {
    name,
    sequence,
    ctrl: modifiers.has("ctrl"),
    meta: modifiers.has("meta"),
    shift: modifiers.has("shift") || letter,
  }
}
