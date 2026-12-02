import { describe, expect, it } from "bun:test"
import type { DiffFile, DiffLine, Hunk, LineKind } from "../src/types"
import {
  expandTabs,
  ignoreWhitespaceFilter,
  lineWhitespaceText,
  normalizeEol,
  parseWhitespaceMode,
  renderWidth,
  sameIgnoringWhitespace,
  stripTrailing,
  visibleWhitespace,
  whitespaceOnlyChange,
} from "../src/whitespace"

function line(kind: LineKind, text: string, oldNo: number | null, newNo: number | null): DiffLine {
  return { kind, text, oldNo, newNo }
}

function hunk(lines: DiffLine[], header = "@@ -1,3 +1,3 @@"): Hunk {
  return { header, oldStart: 1, newStart: 1, lines }
}

function file(path: string, lines: DiffLine[], extra: Partial<DiffFile> = {}): DiffFile {
  return {
    path,
    oldPath: path,
    status: "modified",
    additions: 1,
    deletions: 1,
    hunks: [hunk(lines)],
    binary: false,
    ...extra,
  }
}

describe("expandTabs", () => {
  it("expands a tab at column zero to a full tab stop", () => {
    expect(expandTabs("\tx", 4)).toBe("    x")
  })

  it("expands to the next stop after text", () => {
    expect(expandTabs("a\tb", 4)).toBe("a   b")
  })

  it("starts at the given column", () => {
    expect(expandTabs("\tx", 4, 1)).toBe("   x")
    expect(expandTabs("\tx", 4, 4)).toBe("    x")
    expect(expandTabs("\tx", 4, 8)).toBe("    x")
  })

  it("aligns every tab at every start column", () => {
    for (let start = 0; start <= 8; start++) {
      const spaces = 4 - (start % 4)
      expect(expandTabs("\tx", 4, start)).toBe(`${" ".repeat(spaces)}x`)
    }
  })

  it("advances past text before the start column", () => {
    expect(expandTabs("a\tb", 4, 3)).toBe("a    b")
  })

  it("honours every tab width from 1 to 8", () => {
    for (let width = 1; width <= 8; width++) {
      expect(expandTabs("\tx", width)).toBe(`${" ".repeat(width)}x`)
    }
  })

  it("falls back to four for an invalid tab width", () => {
    expect(expandTabs("\tx", 0)).toBe("    x")
    expect(expandTabs("\tx", 9)).toBe("    x")
    expect(expandTabs("\tx", Number.NaN)).toBe("    x")
    expect(expandTabs("\tx", 0.5)).toBe("    x")
  })

  it("floors a fractional tab width inside the range", () => {
    expect(expandTabs("\tx", 4.9)).toBe("    x")
  })

  it("treats a negative start column as zero", () => {
    expect(expandTabs("\tx", 4, -3)).toBe("    x")
  })

  it("counts a wide character as two columns", () => {
    expect(expandTabs("日\t.", 4)).toBe("日  .")
  })

  it("leaves text without tabs untouched", () => {
    expect(expandTabs("const a = 1", 4)).toBe("const a = 1")
    expect(expandTabs("", 4)).toBe("")
  })
})

describe("renderWidth", () => {
  it("counts one column per plain character", () => {
    expect(renderWidth("abc", 4)).toBe(3)
  })

  it("counts an expanded tab", () => {
    expect(renderWidth("\tx", 4)).toBe(5)
    expect(renderWidth("a\tb", 4)).toBe(5)
  })

  it("clamps an invalid tab width like expandTabs", () => {
    expect(renderWidth("\tx", 0)).toBe(5)
    expect(renderWidth("\tx", 9)).toBe(5)
  })

  it("counts wide characters twice", () => {
    expect(renderWidth("日本語", 4)).toBe(6)
  })

  it("is zero for an empty line", () => {
    expect(renderWidth("", 4)).toBe(0)
  })
})

describe("stripTrailing", () => {
  it("removes trailing spaces", () => {
    expect(stripTrailing("let x = 1  ")).toBe("let x = 1")
  })

  it("removes trailing tabs and mixed runs", () => {
    expect(stripTrailing("let x = 1 \t \t")).toBe("let x = 1")
  })

  it("keeps interior whitespace", () => {
    expect(stripTrailing("let  x = 1")).toBe("let  x = 1")
  })

  it("turns a whitespace-only line into an empty line", () => {
    expect(stripTrailing("   ")).toBe("")
    expect(stripTrailing("")).toBe("")
  })
})

describe("normalizeEol", () => {
  it("rewrites CRLF and lone CR to LF", () => {
    expect(normalizeEol("a\r\nb\rc\nd")).toBe("a\nb\nc\nd")
  })

  it("leaves LF alone", () => {
    expect(normalizeEol("a\nb")).toBe("a\nb")
  })

  it("is empty for empty input", () => {
    expect(normalizeEol("")).toBe("")
  })
})

describe("sameIgnoringWhitespace", () => {
  it("treats a reindent as equal", () => {
    expect(sameIgnoringWhitespace("  return 1", "\treturn 1")).toBe(true)
  })

  it("treats collapsed runs as equal", () => {
    expect(sameIgnoringWhitespace("const  x = 1", "const x = 1")).toBe(true)
    expect(sameIgnoringWhitespace("a\tb", "a b")).toBe(true)
  })

  it("treats a trailing-only difference as equal", () => {
    expect(sameIgnoringWhitespace("let x = 1  ", "let x = 1")).toBe(true)
  })

  it("treats CRLF as a line ending, not content", () => {
    expect(sameIgnoringWhitespace("let x = 1 \r\n", "let x = 1")).toBe(true)
  })

  it("treats whitespace-only and empty lines as equal", () => {
    expect(sameIgnoringWhitespace("   ", "")).toBe(true)
  })

  it("keeps a removed interior space as a difference", () => {
    expect(sameIgnoringWhitespace("a b", "ab")).toBe(false)
  })

  it("keeps a changed word as a difference", () => {
    expect(sameIgnoringWhitespace("const a = 1", "const a = 2")).toBe(false)
  })

  it("collapses a non-breaking space run", () => {
    expect(sameIgnoringWhitespace("a\u00a0b", "a  b")).toBe(true)
  })

  it("keeps unicode text exact", () => {
    expect(sameIgnoringWhitespace("日本語", "日本語")).toBe(true)
    expect(sameIgnoringWhitespace("日本語", "日本")).toBe(false)
  })
})

describe("whitespaceOnlyChange", () => {
  it("is true for a reindent", () => {
    expect(whitespaceOnlyChange("  a", "\ta")).toBe(true)
  })

  it("is false for identical lines", () => {
    expect(whitespaceOnlyChange("a", "a")).toBe(false)
  })

  it("is false for a real change", () => {
    expect(whitespaceOnlyChange("a = 1", "a = 2")).toBe(false)
  })
})

describe("parseWhitespaceMode", () => {
  it("defaults an empty argument to all", () => {
    expect(parseWhitespaceMode("")).toEqual({ ok: true, mode: "all" })
    expect(parseWhitespaceMode("   ")).toEqual({ ok: true, mode: "all" })
  })

  it("accepts every mode case-insensitively", () => {
    expect(parseWhitespaceMode("off")).toEqual({ ok: true, mode: "off" })
    expect(parseWhitespaceMode("TRAILING")).toEqual({ ok: true, mode: "trailing" })
    expect(parseWhitespaceMode("All")).toEqual({ ok: true, mode: "all" })
  })

  it("trims surrounding whitespace", () => {
    expect(parseWhitespaceMode("  off ")).toEqual({ ok: true, mode: "off" })
    expect(parseWhitespaceMode("\ttrailing\n")).toEqual({ ok: true, mode: "trailing" })
  })

  it("returns a typed error for anything else", () => {
    const parsed = parseWhitespaceMode("tabs")
    expect(parsed.ok).toBe(false)
    if (parsed.ok) return
    expect(parsed.code).toBe("invalid-mode")
    expect(parsed.error).toContain("expected all, trailing or off")
    expect(parsed.error).toContain('"tabs"')
    expect(parsed.error).toContain(":whitespace all")
  })
})

describe("lineWhitespaceText", () => {
  const text = "\tvalue  "

  it("marks tabs and trailing spaces in all mode", () => {
    expect(lineWhitespaceText(text, 0, 40, "all", false)).toBe("→   value··")
  })

  it("marks trailing spaces only in trailing mode", () => {
    expect(lineWhitespaceText(text, 0, 40, "trailing", false)).toBe("\tvalue··")
  })

  it("returns the raw slice in off mode", () => {
    expect(lineWhitespaceText(text, 0, 40, "off", false)).toBe(text)
  })

  it("applies the scroll window before marking", () => {
    expect(lineWhitespaceText("xx\tvalue  ", 2, 20, "all", false)).toBe("→   value··")
    expect(lineWhitespaceText(text, 0, 6, "all", false)).toBe("→   value")
  })

  it("uses ascii marks on request", () => {
    expect(lineWhitespaceText(text, 0, 40, "all", true)).toBe(">   value..")
  })
})

describe("visibleWhitespace", () => {
  const input = "a\tb  "

  it("leaves the line alone with no marks on", () => {
    expect(visibleWhitespace(input, {})).toBe(input)
    expect(visibleWhitespace("a\tb", { trailing: false, tabs: false, eol: false })).toBe("a\tb")
  })

  it("marks every combination of trailing, tabs and eol", () => {
    const cases: [Parameters<typeof visibleWhitespace>[1], string][] = [
      [{ trailing: true }, "a\tb··"],
      [{ tabs: true }, "a→  b  "],
      [{ eol: true }, "a\tb  ¶"],
      [{ trailing: true, tabs: true }, "a→  b··"],
      [{ trailing: true, eol: true }, "a\tb··¶"],
      [{ tabs: true, eol: true }, "a→  b  ¶"],
      [{ trailing: true, tabs: true, eol: true }, "a→  b··¶"],
    ]
    for (const [marks, expected] of cases) expect(visibleWhitespace(input, marks)).toBe(expected)
  })

  it("marks trailing spaces only, never interior ones", () => {
    expect(visibleWhitespace("a b  ", { trailing: true })).toBe("a b··")
    expect(visibleWhitespace("a b", { trailing: true })).toBe("a b")
  })

  it("marks a whitespace-only line", () => {
    expect(visibleWhitespace("   ", { trailing: true })).toBe("···")
  })

  it("uses ASCII marks on request", () => {
    expect(visibleWhitespace("a\tb  ", { trailing: true, tabs: true, eol: true, ascii: true })).toBe(
      "a>  b..$",
    )
  })

  it("never alters non-whitespace characters", () => {
    expect(visibleWhitespace("const x = 1", { trailing: true, tabs: true, eol: true })).toBe(
      "const x = 1¶",
    )
  })

  it("aligns a tab after a wide character", () => {
    expect(visibleWhitespace("日\t語", { tabs: true })).toBe("日→ 語")
  })

  it("marks trailing whitespace before a CRLF ending", () => {
    expect(visibleWhitespace("a \r", { trailing: true, eol: true })).toBe("a·¶")
    expect(visibleWhitespace("a\r", { eol: true })).toBe("a¶")
  })

  it("keeps a tab when tabs are off but still aligns later tabs", () => {
    expect(visibleWhitespace("a\tb", { eol: true })).toBe("a\tb¶")
  })

  it("honours a custom tab width", () => {
    expect(visibleWhitespace("a\tb", { tabs: true, tabWidth: 8 })).toBe("a→      b")
  })

  it("appends the eol mark to an empty line", () => {
    expect(visibleWhitespace("", { eol: true })).toBe("¶")
  })
})

describe("ignoreWhitespaceFilter", () => {
  const reindent = file("src/reindent.ts", [
    line("context", "function run() {", 1, 1),
    line("del", "  return 1", 2, null),
    line("add", "\treturn 1", null, 2),
    line("context", "}", 3, 3),
  ])
  const trailing = file("src/trailing.ts", [
    line("del", "let x = 1  ", 4, null),
    line("add", "let x = 1", null, 4),
  ])
  const real = file("src/real.ts", [
    line("context", "const a = 0", 1, 1),
    line("del", "const a = 1", 2, null),
    line("add", "const a = 2", null, 2),
  ])

  it("collapses a reindent pair to context and keeps line numbers", () => {
    const [out] = ignoreWhitespaceFilter([reindent])
    expect(out.hunks[0].lines).toEqual([
      line("context", "function run() {", 1, 1),
      line("context", "\treturn 1", 2, 2),
      line("context", "}", 3, 3),
    ])
  })

  it("collapses a trailing-space pair to context", () => {
    const [out] = ignoreWhitespaceFilter([trailing])
    expect(out.hunks[0].lines).toEqual([line("context", "let x = 1", 4, 4)])
  })

  it("keeps a real change as a del/add pair", () => {
    const [out] = ignoreWhitespaceFilter([real])
    expect(out.hunks[0].lines).toEqual(real.hunks[0].lines)
  })

  it("keeps the hunk header, counts and file counts", () => {
    const [out] = ignoreWhitespaceFilter([reindent])
    expect(out.hunks).toHaveLength(1)
    expect(out.hunks[0].header).toBe(reindent.hunks[0].header)
    expect(out.hunks[0].oldStart).toBe(1)
    expect(out.hunks[0].newStart).toBe(1)
    expect(out.hunks[0].lines).toHaveLength(3)
    expect(out.additions).toBe(1)
    expect(out.deletions).toBe(1)
    expect(out.path).toBe("src/reindent.ts")
  })

  it("collapses each whitespace-only pair inside a block and keeps the real one", () => {
    const mixed = file("src/mixed.ts", [
      line("del", "  a", 5, null),
      line("del", "  c", 6, null),
      line("add", "\ta", null, 5),
      line("add", "d", null, 6),
    ])
    const [out] = ignoreWhitespaceFilter([mixed])
    expect(out.hunks[0].lines).toEqual([
      line("context", "\ta", 5, 5),
      line("del", "  c", 6, null),
      line("add", "d", null, 6),
    ])
  })

  it("keeps an unpaired deletion", () => {
    const unpaired = file("src/unpaired.ts", [
      line("del", "  a", 5, null),
      line("del", "  b", 6, null),
      line("add", "\ta", null, 5),
    ])
    const [out] = ignoreWhitespaceFilter([unpaired])
    expect(out.hunks[0].lines).toEqual([
      line("context", "\ta", 5, 5),
      line("del", "  b", 6, null),
    ])
  })

  it("keeps an addition without a deletion", () => {
    const added = file("src/added.ts", [line("add", "  new line  ", null, 1)])
    const [out] = ignoreWhitespaceFilter([added])
    expect(out.hunks[0].lines).toEqual([line("add", "  new line  ", null, 1)])
  })

  it("does not mutate the input", () => {
    const files = [reindent, trailing, real]
    const snapshot = structuredClone(files)
    const out = ignoreWhitespaceFilter(files)
    expect(files).toEqual(snapshot)
    expect(out).not.toBe(files)
    expect(out[0]).not.toBe(files[0])
    expect(out[0].hunks[0]).not.toBe(files[0].hunks[0])
    expect(out[0].hunks[0].lines[0]).not.toBe(files[0].hunks[0].lines[0])
  })

  it("returns an empty list for an empty diff", () => {
    expect(ignoreWhitespaceFilter([])).toEqual([])
  })

  it("passes a binary file through unchanged", () => {
    const binary = file("assets/logo.png", [], { binary: true, status: "binary", additions: 0, deletions: 0 })
    const [out] = ignoreWhitespaceFilter([binary])
    expect(out).toEqual(binary)
    expect(out).not.toBe(binary)
  })

  it("keeps every file when nothing is whitespace-only", () => {
    const [out] = ignoreWhitespaceFilter([real])
    expect(out).toEqual(real)
  })
})
