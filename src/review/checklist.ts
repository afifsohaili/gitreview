import fs from "node:fs"

export const CHECKLIST_PATH = ".gitreview/checklist.md"

export type ChecklistItem = {
  group: string
  text: string
  checked: boolean
}

export type ChecklistWarning = {
  line: number
  text: string
  reason: string
}

export type ChecklistParseOptions = {
  onWarning?: (warning: ChecklistWarning) => void
}

export type ChecklistProgress = {
  done: number
  total: number
  percent: number
}

export type ChecklistSource = "file" | "default"

export type LoadedChecklist = {
  items: ChecklistItem[]
  source: ChecklistSource
  warnings: string[]
}

/** The checklist a review starts with when the repo has none of its own. */
export const DEFAULT_CHECKLIST: ChecklistItem[] = [
  { group: "correctness", text: "New branches handle null, empty and off-by-one input", checked: false },
  { group: "correctness", text: "Errors are surfaced, never swallowed", checked: false },
  { group: "security", text: "Untrusted input is validated at the boundary", checked: false },
  { group: "security", text: "No secret, token or credential is logged or committed", checked: false },
  { group: "performance", text: "No work over all files or lines runs per keystroke", checked: false },
  { group: "performance", text: "Large input is bounded by a budget or a cap", checked: false },
  { group: "tests", text: "Each new behaviour has a test that fails without it", checked: false },
  { group: "tests", text: "The sad path has a case: empty, missing or malformed", checked: false },
  { group: "readability", text: "Names use the glossary, not a new synonym", checked: false },
  { group: "readability", text: "The change is removable without touching call sites", checked: false },
]

const CHECKBOX = /^\s*[-*+]\s+\[([ xX])\]\s+(.+?)\s*$/
const CHECKBOX_LIKE = /^\s*[-*+]\s*\[/
const HEADING = /^\s{0,3}#{2,6}\s+(.*\S)\s*$/
const GENERAL = "general"

function normaliseGroup(heading: string | undefined): string {
  if (heading === undefined) return GENERAL
  const name = heading.trim().replace(/\s+/g, " ").toLowerCase()
  return name.length === 0 ? GENERAL : name
}

export function groupLabel(group: string): string {
  const name = normaliseGroup(group)
  return name.charAt(0).toUpperCase() + name.slice(1)
}

/**
 * Read `- [ ] text` and `- [x] text` under `## Group` headings. Prose, titles,
 * blank lines and CRLF are ignored; a checkbox-shaped line that does not parse
 * is skipped and reported so one typo cannot hide the rest of the file.
 */
export function parseChecklist(markdown: string, options: ChecklistParseOptions = {}): ChecklistItem[] {
  const items: ChecklistItem[] = []
  let group = GENERAL

  const lines = markdown.split(/\r?\n/)
  for (let index = 0; index < lines.length; index++) {
    const raw = lines[index]
    const heading = HEADING.exec(raw)
    if (heading) {
      group = normaliseGroup(heading[1])
      continue
    }
    if (!CHECKBOX_LIKE.test(raw)) continue

    const match = CHECKBOX.exec(raw)
    if (!match) {
      options.onWarning?.({
        line: index + 1,
        text: raw,
        reason: "expected - [ ] or - [x] followed by text",
      })
      continue
    }
    items.push({ group, text: match[2].trim(), checked: match[1].toLowerCase() === "x" })
  }

  return items
}

export function renderChecklist(items: ChecklistItem[]): string {
  const lines: string[] = []
  let group: string | null = null
  for (const item of items) {
    const name = normaliseGroup(item.group)
    if (name !== group) {
      if (lines.length > 0) lines.push("")
      lines.push(`## ${groupLabel(name)}`)
      group = name
    }
    lines.push(`- [${item.checked ? "x" : " "}] ${item.text}`)
  }
  return lines.length === 0 ? "" : `${lines.join("\n")}\n`
}

export function toggleItem(items: ChecklistItem[], index: number): ChecklistItem[] {
  if (!Number.isInteger(index) || index < 0 || index >= items.length) return items.slice()
  return items.map((item, at) => (at === index ? { ...item, checked: !item.checked } : item))
}

export function checklistProgress(items: ChecklistItem[]): ChecklistProgress {
  const total = items.length
  const done = items.reduce((sum, item) => sum + (item.checked ? 1 : 0), 0)
  return { done, total, percent: total === 0 ? 0 : Math.round((done / total) * 100) }
}

function defaultItems(): ChecklistItem[] {
  return DEFAULT_CHECKLIST.map((item) => ({ ...item }))
}

/**
 * A repo's checklist, or the default when the file is missing. A read error
 * never throws: the review proceeds with the default and says why.
 */
export function readChecklistFile(file: string): LoadedChecklist {
  let raw: string
  try {
    raw = fs.readFileSync(file, "utf8")
  } catch (error) {
    const code = (error as { code?: string }).code
    if (code === "ENOENT") return { items: defaultItems(), source: "default", warnings: [] }
    return {
      items: defaultItems(),
      source: "default",
      warnings: [
        `checklist ${file}: cannot read the file (${(error as Error).message}); using the default checklist`,
      ],
    }
  }

  const warnings: string[] = []
  try {
    const items = parseChecklist(raw, {
      onWarning: (warning) =>
        warnings.push(`checklist ${file}:${warning.line}: ${warning.reason}; line skipped`),
    })
    return { items, source: "file", warnings }
  } catch (error) {
    return {
      items: defaultItems(),
      source: "default",
      warnings: [
        `checklist ${file}: cannot parse the file (${(error as Error).message}); using the default checklist`,
      ],
    }
  }
}

/** The open items as a short block for the review prompt, or "" when all are done. */
export function checklistPrompt(items: ChecklistItem[]): string {
  const open = items.filter((item) => !item.checked)
  if (open.length === 0) return ""
  const lines = [`Review checklist (${open.length} open):`]
  for (const item of open) lines.push(`- [ ] ${groupLabel(item.group)}: ${item.text}`)
  return lines.join("\n")
}
