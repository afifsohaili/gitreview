import { describe, expect, test } from "bun:test"
import { KEYMAP } from "../src/ui/keymap"
import {
  EXTRA_ACTIONS,
  HELP_GROUPS,
  filterHelp,
  helpEntries,
  helpRows,
  helpWindow,
  prefixHelp,
} from "../src/ui/help-model"
import { FOOTER_CONTEXTS, footerHints, footerText } from "../src/ui/footer-model"
import {
  clampPaletteCursor,
  movePaletteCursor,
  paletteStart,
  rankCommands,
  type Command,
} from "../src/ui/palette-model"

const commands: Command[] = [
  { id: "help", label: "help", keys: "?" },
  { id: "help-panel", label: "help panel", keys: "H" },
  { id: "palette", label: "run a command", keys: ":" },
  { id: "goto", label: "go to file", keys: "ctrl+p" },
  { id: "filter", label: "filter files", keys: "/" },
  { id: "quiet", label: "quiet the watch", keys: "w" },
  { id: "comment", label: "comment on line", keys: "c" },
  { id: "budget", label: "review budget", keys: "t" },
]

describe("help", () => {
  test("every keymap action appears exactly once in help", () => {
    const entries = helpEntries()
    for (const entry of KEYMAP) {
      const matches = entries.filter((item) => item.id === entry.action)
      expect({ action: entry.action, count: matches.length }).toEqual({ action: entry.action, count: 1 })
      expect(matches[0].keys).toEqual(entry.keys)
    }
  })

  test("every extra action appears in help with its key", () => {
    const entries = helpEntries()
    for (const extra of EXTRA_ACTIONS) {
      const entry = entries.find((item) => item.id === extra.id)
      expect({ id: extra.id, found: Boolean(entry) }).toEqual({ id: extra.id, found: true })
      for (const key of extra.keys) expect(entry!.keys).toContain(key)
    }
  })

  test("help covers the actions the footer and palette advertise", () => {
    const ids = new Set(helpEntries().map((entry) => entry.id))
    for (const id of ["help", "palette", "confirm", "dismiss", "search", "budget", "checklist"]) {
      expect({ id, found: ids.has(id) }).toEqual({ id, found: true })
    }
  })

  test("groups are stable and ordered", () => {
    const rows = helpRows(helpEntries())
    const groups = rows.filter((row) => row.kind === "group").map((row) => (row.kind === "group" ? row.group : ""))
    expect(groups).toEqual([...HELP_GROUPS])
  })

  test("help search matches a label and a key", () => {
    const entries = helpEntries()
    expect(filterHelp(entries, "budget").map((entry) => entry.id)).toContain("budget")
    expect(filterHelp(entries, "ctrl+o").map((entry) => entry.id)).toContain("go-to-file")
  })

  test("help search is case-insensitive and trims", () => {
    const entries = helpEntries()
    expect(filterHelp(entries, "  BUDGET  ").map((entry) => entry.id)).toContain("budget")
  })

  test("an empty help query returns every entry and a miss returns none", () => {
    const entries = helpEntries()
    expect(filterHelp(entries, "").length).toBe(entries.length)
    expect(filterHelp(entries, "zzqx")).toEqual([])
  })

  test("the help window keeps the cursor visible and clamps to the end", () => {
    const rows = helpRows(helpEntries())
    const top = helpWindow(rows, 0, 10)
    expect(top.start).toBe(0)
    const bottom = helpWindow(rows, rows.length - 1, 10)
    expect(bottom.start).toBe(Math.max(0, rows.length - 6))
    expect(bottom.start + bottom.rows.length).toBe(rows.length)
    expect(helpWindow([], 0, 10)).toEqual({ start: 0, rows: [] })
  })

  test("prefix help lists only the matching continuations", () => {
    const entries = helpEntries()
    expect(prefixHelp(entries, "z").map((entry) => entry.id)).toEqual([
      "fold-open",
      "fold-close",
      "fold-toggle",
    ])
    expect(prefixHelp(entries, "g").map((entry) => entry.id)).toEqual(["top", "history"])
    expect(prefixHelp(entries, "")).toEqual([])
  })
})

describe("footer", () => {
  test("every context resolves three to six hints at 120 columns", () => {
    for (const context of FOOTER_CONTEXTS) {
      const hints = footerHints(context, 120)
      expect({ context, enough: hints.length >= 3, few: hints.length <= 6 }).toEqual({
        context,
        enough: true,
        few: true,
      })
    }
  })

  test("footer hints differ per context", () => {
    const rendered = FOOTER_CONTEXTS.map((context) => footerHints(context, 120).join(" · "))
    expect(new Set(rendered).size).toBeGreaterThan(4)
    expect(footerHints("browse", 120)).not.toEqual(footerHints("comment", 120))
    expect(footerHints("browse", 120)).not.toEqual(footerHints("palette", 120))
  })

  test("footer hints never exceed the width budget", () => {
    for (const width of [10, 24, 40, 60, 80, 100, 120, 140]) {
      for (const context of FOOTER_CONTEXTS) {
        const line = footerHints(context, width).join(" · ")
        expect({ width, context, fits: line.length <= width }).toEqual({ width, context, fits: true })
      }
    }
  })

  test("the position readout shares the width budget", () => {
    const position = "12/340 · 4 queued"
    for (const width of [40, 60, 80, 120]) {
      for (const context of FOOTER_CONTEXTS) {
        const line = footerText(context, width, position)
        expect({ width, context, fits: line.length <= width }).toEqual({ width, context, fits: true })
        expect(line).toContain(position)
      }
    }
  })
})

describe("palette ranking", () => {
  test("an exact label ranks first", () => {
    const ranked = rankCommands("help", commands)
    expect(ranked[0].command.id).toBe("help")
  })

  test("a prefix beats a substring", () => {
    const ranked = rankCommands("help", commands).map((item) => item.command.id)
    expect(ranked.indexOf("help")).toBeLessThan(ranked.indexOf("help-panel"))
  })

  test("a substring or key still matches", () => {
    expect(rankCommands("budget", commands).map((item) => item.command.id)).toEqual(["budget"])
    expect(rankCommands("ctrl+p", commands).map((item) => item.command.id)).toEqual(["goto"])
  })

  test("an empty query keeps the given order and caps the list", () => {
    expect(rankCommands("", commands).map((item) => item.command.id)).toEqual(commands.map((item) => item.id))
    expect(rankCommands("", commands, 3).map((item) => item.command.id)).toEqual(["help", "help-panel", "palette"])
  })

  test("a miss returns nothing", () => {
    expect(rankCommands("zzqx", commands)).toEqual([])
  })

  test("ranking is deterministic and capped", () => {
    const first = rankCommands("e", commands, 3).map((item) => item.command.id)
    const second = rankCommands("e", commands, 3).map((item) => item.command.id)
    expect(first).toEqual(second)
    expect(first.length).toBeLessThanOrEqual(3)
  })
})

describe("palette cursor", () => {
  test("clamps negative and overflowing cursors", () => {
    expect(clampPaletteCursor(-4, 10)).toBe(0)
    expect(clampPaletteCursor(99, 10)).toBe(9)
    expect(clampPaletteCursor(0, 0)).toBe(0)
    expect(clampPaletteCursor(Number.NaN, 10)).toBe(0)
  })

  test("moves by a delta inside the bounds", () => {
    expect(movePaletteCursor(0, 1, 5)).toBe(1)
    expect(movePaletteCursor(4, 1, 5)).toBe(4)
    expect(movePaletteCursor(0, -1, 5)).toBe(0)
    expect(movePaletteCursor(2, 10, 5)).toBe(4)
  })

  test("scrolls the window so the cursor stays visible", () => {
    expect(paletteStart(0, 3, 10)).toBe(0)
    expect(paletteStart(9, 3, 10)).toBe(7)
    expect(paletteStart(4, 3, 10)).toBe(2)
    expect(paletteStart(0, 3, 0)).toBe(0)
  })
})
