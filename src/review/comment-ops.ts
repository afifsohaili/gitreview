import { categoryOf, severityOf, severityRank, type Comment, type Severity } from "../comments"
import type { DiffFile, DiffLine, Side } from "../types"

const TRAILING_PUNCTUATION = /[.,;:!?…。，、；：！？]+$/u

/** A note reduced to the words it says, for deciding whether two notes repeat. */
export function normalizeNote(note: string): string {
  return note
    .toLowerCase()
    .replace(/\s+/gu, " ")
    .trim()
    .replace(TRAILING_PUNCTUATION, "")
    .trim()
}

export type DuplicateGroup = {
  path: string
  note: string
  ids: string[]
}

type Group = {
  path: string
  note: string
  members: Comment[]
}

function duplicateGroups(comments: Comment[]): Group[] {
  const byKey = new Map<string, Group>()
  for (const comment of comments) {
    if (comment.status === "sent") continue
    const note = normalizeNote(comment.note)
    if (!note) continue
    const key = `${comment.path}\u0000${note}`
    const group = byKey.get(key)
    if (group) group.members.push(comment)
    else byKey.set(key, { path: comment.path, note, members: [comment] })
  }
  return [...byKey.values()].filter((group) => group.members.length > 1)
}

/** Groups of queued or detached comments that say the same thing about the same file. */
export function findDuplicates(comments: Comment[]): DuplicateGroup[] {
  return duplicateGroups(comments).map((group) => ({
    path: group.path,
    note: group.note,
    ids: group.members.map((comment) => comment.id),
  }))
}

export type MergeGroup = {
  kept: string
  removed: string[]
}

export type MergeResult = {
  comments: Comment[]
  merged: MergeGroup[]
}

function oldest(members: Comment[]): Comment {
  return members.reduce((kept, member) => (member.id < kept.id ? member : kept))
}

function mergedNote(survivor: Comment, members: Comment[]): string {
  const seen = new Set<string>()
  const notes: string[] = []
  for (const member of [survivor, ...members.filter((item) => item.id !== survivor.id)]) {
    const note = normalizeNote(member.note)
    if (!note || seen.has(note)) continue
    seen.add(note)
    notes.push(member.note.trim())
  }
  return notes.join("\n")
}

function mergedSeverity(members: Comment[]): Severity | undefined {
  let found: Severity | undefined
  for (const member of members) {
    if (member.severity === undefined) continue
    if (found === undefined || severityRank(member.severity) < severityRank(found)) found = member.severity
  }
  return found
}

function mergeGroup(survivor: Comment, members: Comment[]): Comment {
  const line = Math.min(...members.map((member) => member.line))
  const last = Math.max(...members.map((member) => member.endLine ?? member.line))
  const severity = mergedSeverity(members)
  const category = survivor.category ?? members.find((member) => member.category !== undefined)?.category
  const suggestion = survivor.suggestion ?? members.find((member) => member.suggestion !== undefined)?.suggestion

  const merged: Comment = {
    id: survivor.id,
    path: survivor.path,
    side: survivor.side,
    line,
    quote: survivor.quote,
    note: mergedNote(survivor, members),
    status: survivor.status,
  }
  if (severity !== undefined) merged.severity = severity
  if (category !== undefined) merged.category = category
  if (last > line) merged.endLine = last
  if (suggestion !== undefined) merged.suggestion = suggestion
  return merged
}

/** One survivor per duplicate group, oldest id kept, ranges widened, notes joined once. */
export function mergeDuplicates(comments: Comment[]): MergeResult {
  const groups = duplicateGroups(comments)
  if (groups.length === 0) return { comments: [...comments], merged: [] }

  const replacements = new Map<string, Comment>()
  const removed = new Set<string>()
  const merged: MergeGroup[] = []
  for (const group of groups) {
    const survivor = oldest(group.members)
    replacements.set(survivor.id, mergeGroup(survivor, group.members))
    const gone = group.members.filter((member) => member.id !== survivor.id).map((member) => member.id)
    for (const id of gone) removed.add(id)
    merged.push({ kept: survivor.id, removed: gone })
  }

  const next: Comment[] = []
  for (const comment of comments) {
    if (removed.has(comment.id)) continue
    next.push(replacements.get(comment.id) ?? comment)
  }
  return { comments: next, merged }
}

export type Occurrence = {
  path: string
  line: number
  side: Side
}

export const OCCURRENCE_LIMIT = 50

function anchorIn(line: DiffLine, preferred: Side): Occurrence | null {
  if (preferred === "old" && line.oldNo !== null) {
    return { path: "", line: line.oldNo, side: "old" }
  }
  if (preferred === "new" && line.newNo !== null) {
    return { path: "", line: line.newNo, side: "new" }
  }
  if (line.newNo !== null) return { path: "", line: line.newNo, side: "new" }
  if (line.oldNo !== null) return { path: "", line: line.oldNo, side: "old" }
  return null
}

/**
 * Every line carrying the comment's exact text, in file and render order. The
 * comments set is accepted so the live review passes straight through; reporting
 * every match is this function's job, and skipping commented lines is
 * `applyToAll`'s.
 */
export function occurrences(_comments: Comment[], comment: Comment, files: DiffFile[]): Occurrence[] {
  const quote = comment.quote
  if (!quote) return []

  const found: Occurrence[] = []
  const seen = new Set<string>()
  for (const file of files) {
    for (const hunk of file.hunks) {
      for (const line of hunk.lines) {
        if (line.text.trim() !== quote) continue
        const anchor = anchorIn(line, comment.side)
        if (!anchor) continue
        const key = `${file.path}\u0000${anchor.side}\u0000${anchor.line}`
        if (seen.has(key)) continue
        seen.add(key)
        found.push({ path: file.path, line: anchor.line, side: anchor.side })
        if (found.length >= OCCURRENCE_LIMIT) return found
      }
    }
  }
  return found
}

function locationKey(path: string, side: Side, line: number): string {
  return `${path}\u0000${side}\u0000${line}`
}

function physicalKeys(files: DiffFile[]): Map<string, string> {
  const keys = new Map<string, string>()
  for (const file of files) {
    file.hunks.forEach((hunk, hunkIndex) => {
      hunk.lines.forEach((line, lineIndex) => {
        const physical = `${file.path}\u0000${hunkIndex}\u0000${lineIndex}`
        if (line.oldNo !== null) keys.set(locationKey(file.path, "old", line.oldNo), physical)
        if (line.newNo !== null) keys.set(locationKey(file.path, "new", line.newNo), physical)
      })
    })
  }
  return keys
}

/** New queued comments for every uncommented occurrence of the same text. */
export function applyToAll(
  comments: Comment[],
  comment: Comment,
  files: DiffFile[],
  makeId: () => string,
): Comment[] {
  const physical = physicalKeys(files)
  const commented = new Set<string>()
  const commentedLines = new Set<string>()
  for (const item of [...comments, comment]) {
    commented.add(locationKey(item.path, item.side, item.line))
    const physicalKey = physical.get(locationKey(item.path, item.side, item.line))
    if (physicalKey) commentedLines.add(physicalKey)
  }

  const created: Comment[] = []
  for (const occurrence of occurrences(comments, comment, files)) {
    const exact = locationKey(occurrence.path, occurrence.side, occurrence.line)
    if (commented.has(exact)) continue
    const physicalKey = physical.get(exact)
    if (physicalKey && commentedLines.has(physicalKey)) continue

    created.push({
      id: makeId(),
      path: occurrence.path,
      side: occurrence.side,
      line: occurrence.line,
      quote: comment.quote,
      note: comment.note,
      status: "queued",
      severity: severityOf(comment),
      category: categoryOf(comment),
    })
    commented.add(exact)
    if (physicalKey) commentedLines.add(physicalKey)
  }
  return created
}

export type MoveTarget = {
  path: string
  side: Side
  line: number
  quote: string
}

/** Re-anchor a comment by hand; a moved comment goes back in the queue. */
export function moveComment(comment: Comment, target: MoveTarget): Comment {
  const moved: Comment = {
    ...comment,
    path: target.path,
    side: target.side,
    line: target.line,
    quote: target.quote,
    status: "queued",
  }
  delete moved.endLine
  return moved
}

/** One status line for the result of a duplicate merge. */
export function summarizeOps(result: MergeResult): string {
  if (result.merged.length === 0) return "No duplicate comments."
  const removed = result.merged.reduce((count, group) => count + group.removed.length, 0)
  const groups = `${result.merged.length} duplicate group${result.merged.length === 1 ? "" : "s"}`
  return `Merged ${groups}, removed ${removed} comment${removed === 1 ? "" : "s"}.`
}
