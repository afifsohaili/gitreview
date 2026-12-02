import type { Side } from "../types"

export type Mark = {
  path: string
  line: number
  side: Side
}

export type Marks = Record<string, Mark>

export type MarkFailure = { ok: false; error: string }

export type MarksOutcome = { ok: true; marks: Marks } | MarkFailure

export type MarkOutcome = { ok: true; mark: Mark | null } | MarkFailure

export type MarkEntry = { key: string; mark: Mark }

export type JumpList = {
  entries: Mark[]
  index: number
}

export type PushOptions = {
  dedupe?: boolean
  limit?: number
}

export const DEFAULT_JUMP_LIMIT = 100

const KEY_PATTERN = /^[a-z]$/

const SIDES: Side[] = ["new", "old"]

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

export function isMarkKey(key: string): boolean {
  return KEY_PATTERN.test(key)
}

const invalidKey = (call: string, key: string): MarkFailure => ({
  ok: false,
  error: `${call}: invalid key ${JSON.stringify(key)}; use one letter a-z, then try again`,
})

const cloneMark = (mark: Mark): Mark => ({ path: mark.path, line: mark.line, side: mark.side })

const sameMark = (left: Mark, right: Mark): boolean =>
  left.path === right.path && left.line === right.line && left.side === right.side

export function setMark(marks: Marks, key: string, mark: Mark): MarksOutcome {
  if (!isMarkKey(key)) return invalidKey("setMark", key)
  return { ok: true, marks: { ...marks, [key]: cloneMark(mark) } }
}

export function getMark(marks: Marks, key: string): MarkOutcome {
  if (!isMarkKey(key)) return invalidKey("getMark", key)
  const mark = marks[key]
  return { ok: true, mark: mark ? cloneMark(mark) : null }
}

export function clearMark(marks: Marks, key: string): MarksOutcome {
  if (!isMarkKey(key)) return invalidKey("clearMark", key)
  const next: Marks = {}
  for (const [existing, mark] of Object.entries(marks)) {
    if (existing !== key) next[existing] = cloneMark(mark)
  }
  return { ok: true, marks: next }
}

export function listMarks(marks: Marks): MarkEntry[] {
  return Object.entries(marks)
    .map(([key, mark]) => ({ key, mark: cloneMark(mark) }))
    .sort((left, right) => left.key.localeCompare(right.key))
}

/**
 * Append a jump. Going back and then jumping drops the abandoned forward tail,
 * the way vim's jumplist does. `dedupe` collapses a run of identical marks;
 * it is off by default because a repeat visit is still a visit.
 */
export function push(list: JumpList, mark: Mark, options: PushOptions = {}): JumpList {
  const limit = Math.max(1, options.limit ?? DEFAULT_JUMP_LIMIT)
  const head = list.entries.slice(0, list.index + 1)
  const last = head[head.length - 1]

  if (options.dedupe === true && last && sameMark(last, mark)) {
    return { entries: head, index: head.length - 1 }
  }

  const entries = [...head, cloneMark(mark)]
  const overflow = Math.max(0, entries.length - limit)
  const trimmed = overflow > 0 ? entries.slice(overflow) : entries
  return { entries: trimmed, index: trimmed.length - 1 }
}

export function back(list: JumpList): JumpList {
  if (!canBack(list)) return list
  return { entries: list.entries, index: list.index - 1 }
}

export function forward(list: JumpList): JumpList {
  if (!canForward(list)) return list
  return { entries: list.entries, index: list.index + 1 }
}

export function canBack(list: JumpList): boolean {
  return list.index > 0 && list.index < list.entries.length
}

export function canForward(list: JumpList): boolean {
  return list.index >= 0 && list.index < list.entries.length - 1
}

export function jumpTarget(list: JumpList): Mark | null {
  const mark = list.entries[list.index]
  return mark ? cloneMark(mark) : null
}

export function serializeMarks(marks: Marks): string {
  const kept: Marks = {}
  for (const [key, mark] of Object.entries(marks)) {
    if (!isMarkKey(key)) continue
    kept[key] = cloneMark(mark)
  }
  return JSON.stringify({ version: 1, marks: kept })
}

/**
 * Read back a serialized mark set. Junk is skipped, never thrown: a stale or
 * hand-edited state file must not keep the reviewer out of the diff.
 */
export function parseMarks(json: string): Marks {
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    return {}
  }
  if (!isRecord(parsed)) return {}
  const source = isRecord(parsed.marks) ? parsed.marks : parsed

  const marks: Marks = {}
  for (const [key, value] of Object.entries(source)) {
    if (!isMarkKey(key)) continue
    if (!isRecord(value)) continue
    if (typeof value.path !== "string" || value.path.length === 0) continue
    if (typeof value.line !== "number" || !Number.isInteger(value.line) || value.line < 1) continue
    if (value.side !== undefined && !SIDES.includes(value.side as Side)) continue
    const side: Side = value.side === "old" ? "old" : "new"
    marks[key] = { path: value.path, line: value.line, side }
  }
  return marks
}

export function describeMark(mark: Mark): string {
  return mark.side === "old" ? `${mark.path}:${mark.line} (old)` : `${mark.path}:${mark.line}`
}
