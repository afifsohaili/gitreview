import { describe, expect, it } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {
  CHECKLIST_PATH,
  DEFAULT_CHECKLIST,
  checklistProgress,
  checklistPrompt,
  parseChecklist,
  readChecklistFile,
  renderChecklist,
  toggleItem,
  type ChecklistItem,
  type ChecklistWarning,
} from "../src/review/checklist"
import { KEYMAP } from "../src/ui/keymap"

const item = (over: Partial<ChecklistItem> = {}): ChecklistItem => ({
  group: "correctness",
  text: "errors are surfaced",
  checked: false,
  ...over,
})

const repoChecklist = path.join(import.meta.dir, "..", CHECKLIST_PATH)

describe("parseChecklist", () => {
  it("parses unchecked and checked items under their group heading", () => {
    const items = parseChecklist(`## Correctness
- [ ] errors are surfaced
- [x] branches are reachable

## Security
- [X] untrusted input is validated
`)
    expect(items).toEqual([
      { group: "correctness", text: "errors are surfaced", checked: false },
      { group: "correctness", text: "branches are reachable", checked: true },
      { group: "security", text: "untrusted input is validated", checked: true },
    ])
  })

  it("reads CRLF, blank lines and prose without complaint", () => {
    const warnings: ChecklistWarning[] = []
    const items = parseChecklist(
      "Some notes about this repo\r\n\r\n## Tests\r\n\r\n- [ ] the sad path has a case\r\n\r\nThat is all.\r\n",
      { onWarning: (warning) => warnings.push(warning) },
    )
    expect(items).toEqual([{ group: "tests", text: "the sad path has a case", checked: false }])
    expect(warnings).toEqual([])
  })

  it("skips a malformed checkbox and reports the line", () => {
    const warnings: ChecklistWarning[] = []
    const items = parseChecklist(
      ["## Correctness", "- [y] not a checkbox", "- [ ] real item", "- [ ]"].join("\n"),
      { onWarning: (warning) => warnings.push(warning) },
    )
    expect(items).toEqual([{ group: "correctness", text: "real item", checked: false }])
    expect(warnings.map((warning) => warning.line)).toEqual([2, 4])
    expect(warnings[0].reason).toContain("- [ ]")
  })

  it("puts text before the first heading in the general group", () => {
    expect(parseChecklist("- [ ] no heading yet")).toEqual([
      { group: "general", text: "no heading yet", checked: false },
    ])
  })

  it("ignores an h1 title and empty headings", () => {
    expect(parseChecklist("# Review checklist\n##\n- [ ] kept")).toEqual([
      { group: "general", text: "kept", checked: false },
    ])
  })

  it("normalises heading case and spacing", () => {
    expect(parseChecklist("##   Test   Coverage  \n- [ ] covered")).toEqual([
      { group: "test coverage", text: "covered", checked: false },
    ])
  })

  it("returns no items for empty input", () => {
    expect(parseChecklist("")).toEqual([])
  })
})

describe("renderChecklist", () => {
  it("round-trips through parse and render", () => {
    const items = DEFAULT_CHECKLIST
    expect(parseChecklist(renderChecklist(items))).toEqual(items)
  })

  it("round-trips a mix of groups and states", () => {
    const items = [
      item({ group: "security", checked: true }),
      item({ group: "security", text: "two" }),
      item({ group: "readability", text: "three" }),
    ]
    expect(parseChecklist(renderChecklist(items))).toEqual(items)
  })

  it("emits one heading per run of items", () => {
    const rendered = renderChecklist([item(), item({ text: "second" }), item({ group: "tests", text: "third" })])
    expect(rendered).toBe(`## Correctness
- [ ] errors are surfaced
- [ ] second

## Tests
- [ ] third
`)
  })

  it("renders an empty checklist as an empty string", () => {
    expect(renderChecklist([])).toBe("")
  })
})

describe("toggleItem", () => {
  it("flips one item and leaves the input untouched", () => {
    const items = [item(), item({ text: "second" })]
    const toggled = toggleItem(items, 1)
    expect(toggled.map((entry) => entry.checked)).toEqual([false, true])
    expect(items.map((entry) => entry.checked)).toEqual([false, false])
  })

  it("ignores an out-of-range index instead of throwing", () => {
    const items = [item()]
    expect(toggleItem(items, 9)).toEqual(items)
    expect(toggleItem(items, -1)).toEqual(items)
    expect(toggleItem(items, 0.5)).toEqual(items)
  })
})

describe("checklistProgress", () => {
  it("counts none done", () => {
    expect(checklistProgress([item(), item()])).toEqual({ done: 0, total: 2, percent: 0 })
  })

  it("counts some done and rounds the percent", () => {
    expect(checklistProgress([item(), item({ checked: true }), item()])).toEqual({
      done: 1,
      total: 3,
      percent: 33,
    })
  })

  it("counts all done", () => {
    expect(checklistProgress([item({ checked: true }), item({ checked: true })])).toEqual({
      done: 2,
      total: 2,
      percent: 100,
    })
  })

  it("gives an empty checklist zero progress", () => {
    expect(checklistProgress([])).toEqual({ done: 0, total: 0, percent: 0 })
  })
})

describe("readChecklistFile", () => {
  it("returns the default when the file is missing", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gitreview-checklist-"))
    const loaded = readChecklistFile(path.join(dir, "nope.md"))
    expect(loaded.items).toEqual(DEFAULT_CHECKLIST)
    expect(loaded.source).toBe("default")
    expect(loaded.warnings).toEqual([])
  })

  it("returns an editable copy of the default, not the constant", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gitreview-checklist-"))
    const loaded = readChecklistFile(path.join(dir, "nope.md"))
    loaded.items[0].checked = true
    expect(DEFAULT_CHECKLIST[0].checked).toBe(false)
  })

  it("falls back to the default with a warning when the file cannot be read", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gitreview-checklist-"))
    const loaded = readChecklistFile(dir)
    expect(loaded.items).toEqual(DEFAULT_CHECKLIST)
    expect(loaded.source).toBe("default")
    expect(loaded.warnings.length).toBe(1)
    expect(loaded.warnings[0]).toContain(dir)
  })

  it("keeps a file's good lines when one line is malformed", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gitreview-checklist-"))
    const file = path.join(dir, "checklist.md")
    fs.writeFileSync(file, "## Security\n- [y] broken\n- [x] kept\n")
    const loaded = readChecklistFile(file)
    expect(loaded.items).toEqual([{ group: "security", text: "kept", checked: true }])
    expect(loaded.source).toBe("file")
    expect(loaded.warnings.length).toBe(1)
    expect(loaded.warnings[0]).toContain(":2:")
  })

  it("reads the committed repo checklist as the default", () => {
    const loaded = readChecklistFile(repoChecklist)
    expect(loaded.source).toBe("file")
    expect(loaded.warnings).toEqual([])
    expect(loaded.items).toEqual(DEFAULT_CHECKLIST)
  })
})

describe("checklistPrompt", () => {
  it("lists only open items, with their group", () => {
    const prompt = checklistPrompt([
      item({ text: "open one" }),
      item({ text: "done one", checked: true }),
      item({ group: "security", text: "open two" }),
    ])
    expect(prompt).toBe(`Review checklist (2 open):
- [ ] Correctness: open one
- [ ] Security: open two`)
  })

  it("returns an empty prompt when every item is done", () => {
    expect(checklistPrompt([item({ checked: true })])).toBe("")
    expect(checklistPrompt([])).toBe("")
  })

  it("is deterministic for repeated calls", () => {
    const items = [item(), item({ group: "tests", text: "two" })]
    expect(checklistPrompt(items)).toBe(checklistPrompt(items))
  })
})

describe("the default checklist", () => {
  it("holds 8 to 12 items across the five groups", () => {
    expect(DEFAULT_CHECKLIST.length).toBeGreaterThanOrEqual(8)
    expect(DEFAULT_CHECKLIST.length).toBeLessThanOrEqual(12)
    expect([...new Set(DEFAULT_CHECKLIST.map((entry) => entry.group))]).toEqual([
      "correctness",
      "security",
      "performance",
      "tests",
      "readability",
    ])
  })

  it("starts with every item unchecked", () => {
    expect(DEFAULT_CHECKLIST.every((entry) => entry.checked === false)).toBe(true)
  })

  it("gives every item a non-empty text", () => {
    for (const entry of DEFAULT_CHECKLIST) expect(entry.text.trim().length).toBeGreaterThan(0)
  })
})

describe("keymap", () => {
  it("leaves x and ctrl+x free for the checklist", () => {
    const keys = KEYMAP.flatMap((entry) => entry.keys)
    expect(keys).not.toContain("x")
    expect(keys).not.toContain("ctrl+x")
  })
})
