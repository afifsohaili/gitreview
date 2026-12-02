import fs from "node:fs"
import { KEYMAP, type ActionId } from "./keymap"

/** Action id to every key that runs it. Replaces `KEYMAP` at dispatch time. */
export type Keymap = Record<ActionId, string[]>

export class KeymapError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "KeymapError"
  }
}

const ACTIONS: ReadonlySet<string> = new Set(KEYMAP.map((entry) => entry.action))

const MODIFIERS: Record<string, string> = {
  c: "ctrl",
  ctrl: "ctrl",
  control: "ctrl",
  s: "shift",
  shift: "shift",
  alt: "alt",
  opt: "alt",
  option: "alt",
  meta: "meta",
  cmd: "meta",
  command: "meta",
  super: "meta",
}

const NAMED: Record<string, string> = {
  down: "down",
  up: "up",
  left: "left",
  right: "right",
  pagedown: "pagedown",
  pgdn: "pagedown",
  pageup: "pageup",
  pgup: "pageup",
  space: "space",
  " ": "space",
  escape: "escape",
  esc: "escape",
  return: "enter",
  enter: "enter",
  tab: "tab",
  backspace: "backspace",
  delete: "delete",
  del: "delete",
  insert: "insert",
  ins: "insert",
  home: "home",
  end: "end",
}

const DISPLAY: Record<string, string> = {
  down: "↓",
  up: "↑",
  left: "←",
  right: "→",
  pagedown: "pgdn",
  pageup: "pgup",
  escape: "esc",
  backspace: "bksp",
  delete: "del",
  insert: "ins",
}

/** The move actions whose step size a typed count multiplies. */
export const COUNTED_ACTIONS: ReadonlySet<ActionId> = new Set<ActionId>([
  "move-down",
  "move-file-down",
  "page-down",
])

export function defaultKeymap(): Keymap {
  const keymap = {} as Keymap
  for (const entry of KEYMAP) keymap[entry.action] = [...entry.keys]
  return keymap
}

/** A key token to the one action that runs it. */
export type BindingTable = Map<string, ActionId>

const NAMED_TOKENS: ReadonlySet<string> = new Set(Object.values(NAMED))

function normaliseKey(raw: string): string | null {
  if (raw === " ") return "space"
  const trimmed = raw.trim()
  if (trimmed.length === 0 || /\s/.test(trimmed)) return null
  const parts = trimmed.split("+")
  if (parts.some((part) => part.length === 0)) return null
  const base = parts[parts.length - 1]
  const named = NAMED[base.toLowerCase()]
  if (parts.length === 1) return named ?? base
  const modifiers = parts.slice(0, -1).map((part) => MODIFIERS[part.toLowerCase()] ?? part.toLowerCase())
  return [...modifiers, named ?? base.toLowerCase()].join("+")
}

/** Flattens a keymap into one lookup table. A repeated key keeps its last action. */
export function bindingTable(keymap: Keymap): BindingTable {
  const table: BindingTable = new Map()
  for (const [action, keys] of Object.entries(keymap) as [ActionId, string[]][]) {
    for (const raw of keys) {
      const key = normaliseKey(raw)
      if (key !== null) table.set(key, action)
    }
  }
  return table
}

function isSequenceKey(key: string): boolean {
  return key.length > 1 && !key.includes("+") && !NAMED_TOKENS.has(key)
}

/** The first key of every multi-key binding, such as `g` for `gg`. */
export function prefixStarts(table: BindingTable): Set<string> {
  const starts = new Set<string>()
  for (const key of table.keys()) {
    if (!isSequenceKey(key)) continue
    for (let index = 1; index < key.length; index++) starts.add(key.slice(0, index))
  }
  return starts
}

/**
 * The action for one pressed key. A key in `table` wins, then an untouched
 * default in `defaults`; an unbound key returns null so the caller can fall
 * through to its fixed handling.
 */
export function actionForKey(
  keyToken: string,
  table: BindingTable,
  defaults: BindingTable,
): ActionId | null {
  const key = normaliseKey(keyToken)
  if (key === null) return null
  return table.get(key) ?? defaults.get(key) ?? null
}

/** A typed digit that starts or extends a count, or null when counts are off. */
export function countDigit(keyToken: string, enabled: boolean): number | null {
  if (!enabled) return null
  return /^[1-9]$/.test(keyToken) ? Number(keyToken) : null
}

function cloneKeymap(keys: Keymap): Keymap {
  const copy = {} as Keymap
  for (const action of Object.keys(keys) as ActionId[]) copy[action] = [...keys[action]]
  return copy
}

function describeValue(value: unknown): string {
  if (value === null) return "null"
  if (Array.isArray(value)) return "an array"
  if (typeof value === "string") return JSON.stringify(value)
  if (typeof value === "object") return "an object"
  return String(value)
}

function canonicalKey(action: string, raw: unknown): string {
  if (typeof raw !== "string") {
    throw new KeymapError(
      `keymap: "${action}" has a non-string key ${describeValue(raw)}; write keys as strings like "j"`,
    )
  }
  if (raw === " ") return "space"
  const trimmed = raw.trim()
  if (trimmed.length === 0) {
    throw new KeymapError(`keymap: "${action}" has an empty key; write a key like "j" or remove it`)
  }
  if (/\s/.test(trimmed)) {
    throw new KeymapError(
      `keymap: "${action}" has an invalid key ${JSON.stringify(raw)}; write one key with no spaces, like "ctrl+p"`,
    )
  }
  const parts = trimmed.split("+")
  if (parts.some((part) => part.length === 0)) {
    throw new KeymapError(
      `keymap: "${action}" has an invalid key ${JSON.stringify(raw)}; write one key, like "ctrl+p"`,
    )
  }
  const base = parts[parts.length - 1]
  const named = NAMED[base.toLowerCase()]
  if (parts.length === 1) return named ?? base
  const modifiers = parts.slice(0, -1).map((part) => MODIFIERS[part.toLowerCase()] ?? part.toLowerCase())
  return [...modifiers, named ?? base.toLowerCase()].join("+")
}

function detectDuplicates(keys: Keymap): void {
  const owner = new Map<string, ActionId>()
  for (const action of Object.keys(keys) as ActionId[]) {
    for (const key of keys[action]) {
      const previous = owner.get(key)
      if (previous !== undefined && previous !== action) {
        throw new KeymapError(
          `keymap: key "${key}" is bound to both "${previous}" and "${action}"; unbind one of them`,
        )
      }
      owner.set(key, action)
    }
  }
}

export type LoadedKeymap = { keymap: Keymap; warnings: string[] }

/**
 * Validates a user keymap over `base`. Unknown actions warn and stay out;
 * a bad key, a repeated key or a key shared by two actions is a `KeymapError`.
 */
export function loadKeymap(input: unknown, base: Keymap = defaultKeymap()): LoadedKeymap {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new KeymapError(
      `keymap must be an object of action id to key list, got ${describeValue(input)}; write { "move-down": [ "j" ] }`,
    )
  }
  const keymap = cloneKeymap(base)
  const warnings: string[] = []
  for (const [action, value] of Object.entries(input as Record<string, unknown>)) {
    if (!ACTIONS.has(action)) {
      warnings.push(`keymap: unknown action "${action}" was ignored; remove it or check the action id`)
      continue
    }
    if (!Array.isArray(value)) {
      throw new KeymapError(
        `keymap: "${action}" must be a list of keys, got ${describeValue(value)}; write [ "j", "down" ]`,
      )
    }
    if (value.length === 0) {
      throw new KeymapError(`keymap: "${action}" has no keys; remove the action to keep its default`)
    }
    const keys: string[] = []
    for (const entry of value) {
      const key = canonicalKey(action, entry)
      if (keys.includes(key)) {
        throw new KeymapError(`keymap: "${action}" lists "${key}" twice; keep one`)
      }
      keys.push(key)
    }
    keymap[action as ActionId] = keys
  }
  detectDuplicates(keymap)
  return { keymap, warnings }
}

export type KeymapFile = {
  path: string
  keymap: Keymap
  warnings: string[]
  error: string | null
}

/** Reads a keymap file. Never throws: a missing or broken file keeps `base`. */
export function parseKeymapFile(path: string, base: Keymap = defaultKeymap()): KeymapFile {
  let raw: string
  try {
    raw = fs.readFileSync(path, "utf8")
  } catch (error) {
    return {
      path,
      keymap: cloneKeymap(base),
      warnings: [],
      error: `cannot read keymap ${path}; check the path (${(error as Error).message})`,
    }
  }
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch (error) {
    return {
      path,
      keymap: cloneKeymap(base),
      warnings: [],
      error: `keymap ${path} is not valid JSON; fix the file (${(error as Error).message})`,
    }
  }
  try {
    const { keymap, warnings } = loadKeymap(data, base)
    return { path, keymap, warnings, error: null }
  } catch (error) {
    const message = error instanceof KeymapError ? error.message : String(error)
    return { path, keymap: cloneKeymap(base), warnings: [], error: `${path}: ${message}` }
  }
}

export type SequenceState = {
  key: string
  pending?: string
  count?: number
}

export type SequenceResult = {
  action: ActionId | null
  /** The multiplier so far. 0 means no count was typed. */
  count: number
  pending: string
  consumed: boolean
}

function exactAction(keys: Keymap, candidate: string): ActionId | null {
  for (const action of Object.keys(keys) as ActionId[]) {
    if (keys[action].includes(candidate)) return action
  }
  return null
}

function isPrefix(keys: Keymap, candidate: string): boolean {
  for (const action of Object.keys(keys) as ActionId[]) {
    for (const key of keys[action]) {
      if (key.length > candidate.length && key.startsWith(candidate)) return true
    }
  }
  return false
}

/**
 * One keystroke through the pending-prefix machine. Feed `pending` and `count`
 * back from the previous result. Counts are vim-style: `2j`, `10j`, `2gg`.
 */
export function resolveSequence(keys: Keymap, state: SequenceState): SequenceResult {
  const key = state.key
  const pending = state.pending ?? ""
  const typed = Number.isInteger(state.count) ? Math.max(0, Math.min(state.count as number, 9999)) : 0

  if (key.length === 0) return { action: null, count: 0, pending: "", consumed: false }

  if (/^[0-9]$/.test(key) && (typed > 0 || key !== "0")) {
    return { action: null, count: Math.min(typed * 10 + Number(key), 9999), pending: "", consumed: true }
  }

  const candidate = pending + key
  const action = exactAction(keys, candidate)
  if (action !== null) {
    return { action, count: typed > 0 ? typed : 1, pending: "", consumed: true }
  }
  if (isPrefix(keys, candidate)) {
    return { action: null, count: typed, pending: candidate, consumed: true }
  }
  return { action: null, count: 0, pending: "", consumed: false }
}

/** Multiplies a base step by a count, never below one step. */
export function applyCount(base: number, count: number): number {
  const step = Number.isFinite(base) ? Math.trunc(base) : 0
  const times = Number.isFinite(count) ? Math.max(1, Math.trunc(count)) : 1
  return step * times
}

export type EscapeAction =
  | "cancel-search"
  | "close-overlay"
  | "clear-filter"
  | "cancel-selection"
  | "close-panel"
  | "none"

export type EscapeContext = {
  searching: boolean
  overlay: boolean
  filtering: boolean
  selecting: boolean
  panel: boolean
}

/** The quit ladder. One layer per press; `esc` never quits. */
export function escapeAction(context: EscapeContext): EscapeAction {
  if (context.searching) return "cancel-search"
  if (context.overlay) return "close-overlay"
  if (context.filtering) return "clear-filter"
  if (context.selecting) return "cancel-selection"
  if (context.panel) return "close-panel"
  return "none"
}

/** Human label for the help table and footer hints. */
export function formatKey(key: string): string {
  if (key === " ") return "space"
  const trimmed = key.trim()
  if (trimmed.length === 0) return ""
  const parts = trimmed.split("+").filter((part) => part.length > 0)
  if (parts.length === 0) return ""
  const base = parts[parts.length - 1]
  const named = NAMED[base.toLowerCase()] ?? (parts.length > 1 ? base.toLowerCase() : base)
  const label = DISPLAY[named] ?? named
  if (parts.length === 1) return label
  const modifiers = parts.slice(0, -1).map((part) => MODIFIERS[part.toLowerCase()] ?? part.toLowerCase())
  return [...modifiers, label].join("+")
}
