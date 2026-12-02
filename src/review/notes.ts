import fs from "node:fs"

export const NOTE_PATH = ".gitreview/notes.md"
export const NOTES_PROMPT_LIMIT = 4000

export type Note = {
  /** A repo-relative file or directory, or null for the overview. */
  path: string | null
  text: string
}

export type NotesWarning = {
  line: number
  text: string
  reason: string
}

export type NotesParseOptions = {
  onWarning?: (warning: NotesWarning) => void
}

export type LoadedNotes = {
  notes: Note[]
  warnings: string[]
}

export type NotesPromptOptions = {
  /** The diff's paths. A file note is kept when it matches or contains one of these. */
  paths?: readonly string[]
  limit?: number
}

const HEADING_LIKE = /^\s{0,3}#{1,6}(?:\s|$)/
const HEADING = /^\s{0,3}#{1,6}\s+(.*?)\s*$/
const BULLET = /^\s*[-*+]\s+(.+?)\s*$/
const BULLET_SEPARATOR = /^(.*?):\s+(.+)$/
const TRUNCATION = "\n\n(notes truncated)"

/**
 * A heading is a path when it has a slash, or a dotted root file such as
 * README.md. A bare word stays prose so `## Background` cannot become a file.
 */
function normalisePath(raw: string): string | null {
  const trimmed = raw.trim()
  if (trimmed.length === 0) return null
  if (trimmed.startsWith("/") || trimmed.startsWith("~")) return null
  if (trimmed.includes("\\") || trimmed.includes("\0")) return null

  const directory = trimmed.endsWith("/")
  const segments = trimmed
    .replace(/^(\.\/)+/, "")
    .split("/")
    .filter((segment) => segment.length > 0)
  if (segments.length === 0) return null
  if (segments.some((segment) => segment === "." || segment === "..")) return null

  const joined = segments.join("/")
  if (segments.length === 1) {
    if (!directory && !/\.[A-Za-z0-9]+$/.test(joined)) return null
    if (!directory && /\s/.test(joined)) return null
  }
  return joined
}

function splitHeading(text: string): { candidate: string; rest: string } {
  const match = /^(.*?)(?::\s+|\s+[—–]\s+)(.*)$/.exec(text)
  if (!match) return { candidate: text, rest: "" }
  return { candidate: match[1].trim(), rest: match[2].trim() }
}

function looksLikePathAttempt(text: string): boolean {
  return text.includes("/") || text.includes("\\") || text.startsWith(".") || text.startsWith("~")
}

function pushNote(notes: Note[], path: string | null, text: string): void {
  const cleaned = text.trim()
  if (cleaned.length === 0) return
  const existing = notes.find((entry) => entry.path === path)
  if (!existing) {
    notes.push({ path, text: cleaned })
    return
  }
  existing.text = existing.text.length === 0 ? cleaned : `${existing.text}\n${cleaned}`
}

function cleanLines(lines: readonly string[]): string {
  const output: string[] = []
  for (const raw of lines) {
    const line = raw.trim()
    if (line.length === 0) {
      if (output.length === 0 || output[output.length - 1] === "") continue
      output.push("")
      continue
    }
    output.push(line)
  }
  while (output.length > 0 && output[output.length - 1] === "") output.pop()
  return output.join("\n")
}

/**
 * Read `# Overview`, `## path/to/file.ts` sections and `- path: note` bullets.
 * Unknown prose is ignored, a repeated path appends in file order, and a
 * heading that looks like a path but escapes the repo is reported and skipped.
 */
export function parseNotes(markdown: string, options: NotesParseOptions = {}): Note[] {
  const notes: Note[] = []
  let current: { path: string | null; lines: string[] } | null = null

  const flush = (): void => {
    if (!current) return
    pushNote(notes, current.path, cleanLines(current.lines))
    current.lines = []
  }

  const lines = markdown.split(/\r?\n/)
  for (let index = 0; index < lines.length; index++) {
    const raw = lines[index]
    if (HEADING_LIKE.test(raw)) {
      flush()
      const heading = HEADING.exec(raw)
      if (!heading) {
        current = null
        options.onWarning?.({
          line: index + 1,
          text: raw,
          reason: "expected a heading with a file path such as src/a.ts",
        })
        continue
      }
      const title = heading[1].trim().replace(/\s+#+\s*$/, "")
      if (title.length === 0) {
        current = null
        options.onWarning?.({
          line: index + 1,
          text: raw,
          reason: "expected a heading with a file path such as src/a.ts",
        })
        continue
      }
      if (/^overview$/i.test(title)) {
        current = { path: null, lines: [] }
        continue
      }

      const { candidate, rest } = splitHeading(title)
      const normalised = normalisePath(candidate)
      if (normalised) {
        current = { path: normalised, lines: rest.length > 0 ? [rest] : [] }
        continue
      }
      current = null
      if (looksLikePathAttempt(title)) {
        options.onWarning?.({
          line: index + 1,
          text: raw,
          reason: "expected a repo-relative path such as src/a.ts",
        })
      }
      continue
    }

    const bullet = BULLET.exec(raw)
    if (bullet) {
      const separator = BULLET_SEPARATOR.exec(bullet[1])
      if (separator) {
        const bulletPath = normalisePath(separator[1])
        if (bulletPath) {
          flush()
          pushNote(notes, bulletPath, separator[2])
          continue
        }
      }
    }

    if (current) current.lines.push(raw)
  }

  flush()
  return notes
}

function compareNotes(left: Note, right: Note): number {
  const a = left.path ?? ""
  const b = right.path ?? ""
  return a < b ? -1 : a > b ? 1 : 0
}

function scopesFor(notes: readonly Note[], target: string): Note[] {
  const normalised = normalisePath(target) ?? target.trim()
  const exact = notes.filter((entry) => entry.path !== null && entry.path === normalised)
  const prefixes = notes
    .filter(
      (entry) =>
        entry.path !== null && entry.path !== normalised && normalised.startsWith(`${entry.path}/`),
    )
    .sort((left, right) => {
      const a = left.path ?? ""
      const b = right.path ?? ""
      return b.length - a.length || (a < b ? -1 : a > b ? 1 : 0)
    })
  const general = notes.filter((entry) => entry.path === null)
  return [...exact, ...prefixes, ...general]
}

/** The note a reviewer sees for one file: exact, then nearest directory, then overview. */
export function notesFor(notes: readonly Note[], path: string): string {
  return scopesFor(notes, path)
    .map((entry) => entry.text.trim())
    .filter((text) => text.length > 0)
    .join("\n\n")
}

function touches(note: Note, paths: readonly string[] | undefined): boolean {
  if (note.path === null) return true
  if (!paths) return true
  const scope = note.path
  return paths.some((candidate) => {
    const normalised = normalisePath(candidate) ?? candidate.trim()
    return normalised === scope || normalised.startsWith(`${scope}/`)
  })
}

function capNotes(text: string, limit: number): string {
  const max = Math.max(0, Math.floor(limit))
  if (text.length <= max) return text
  if (max <= TRUNCATION.length) return text.slice(0, max)

  let cut = text.slice(0, max - TRUNCATION.length)
  const lastBreak = cut.lastIndexOf("\n")
  if (lastBreak >= cut.length - 200) cut = cut.slice(0, lastBreak)
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1)
  return `${cut.trimEnd()}${TRUNCATION}`
}

/** A deterministic block for the review prompt: overview first, then paths sorted. */
export function notesPrompt(notes: readonly Note[], opts: NotesPromptOptions = {}): string {
  const general = notes
    .filter((entry) => entry.path === null)
    .map((entry) => entry.text.trim())
    .filter((text) => text.length > 0)
    .join("\n\n")
  const files = notes
    .filter((entry) => entry.path !== null && entry.text.trim().length > 0 && touches(entry, opts.paths))
    .sort(compareNotes)

  const blocks: string[] = []
  if (general.length > 0) blocks.push(`### Overview\n\n${general}`)
  for (const entry of files) blocks.push(`### ${entry.path}\n\n${entry.text.trim()}`)
  if (blocks.length === 0) return ""

  return capNotes(`## Author notes\n\n${blocks.join("\n\n")}`, opts.limit ?? NOTES_PROMPT_LIMIT)
}

/** Repo notes plus a PR body: the second list wins on the same path. */
export function mergeNotes(a: readonly Note[], b: readonly Note[]): Note[] {
  const merged = a.map((entry) => ({ ...entry }))
  for (const entry of b) {
    const text = entry.text.trim()
    if (text.length === 0) continue
    const existing = merged.find((candidate) => candidate.path === entry.path)
    if (existing) existing.text = text
    else merged.push({ path: entry.path, text })
  }
  return merged
}

/** Read the repo's notes file. Missing is fine; unreadable is a warning, never a throw. */
export function readNotesFile(file: string): LoadedNotes {
  let raw: string
  try {
    raw = fs.readFileSync(file, "utf8")
  } catch (error) {
    const code = (error as { code?: string }).code
    if (code === "ENOENT") return { notes: [], warnings: [] }
    return {
      notes: [],
      warnings: [`notes ${file}: cannot read the file (${(error as Error).message}); no author notes`],
    }
  }

  const warnings: string[] = []
  const notes = parseNotes(raw, {
    onWarning: (warning) =>
      warnings.push(`notes ${file}:${warning.line}: ${warning.reason}; line skipped`),
  })
  return { notes, warnings }
}
