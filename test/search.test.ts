import { describe, expect, it } from "bun:test"
import { findMatches, highlightMatches, nextMatch, type SearchMatch } from "../src/search"
import type { DiffFile, DiffLine } from "../src/types"

function file(path: string, rows: string[], over: Partial<DiffFile> = {}): DiffFile {
  let oldNo = 0
  let newNo = 0
  const lines: DiffLine[] = rows.map((row) => {
    const sign = row[0]
    const text = row.slice(1)
    if (sign === "+") {
      newNo += 1
      return { kind: "add", text, oldNo: null, newNo }
    }
    if (sign === "-") {
      oldNo += 1
      return { kind: "del", text, oldNo, newNo: null }
    }
    oldNo += 1
    newNo += 1
    return { kind: "context", text, oldNo, newNo }
  })
  return {
    path,
    oldPath: path,
    status: "modified",
    additions: 0,
    deletions: 0,
    binary: false,
    hunks: [{ header: "@@ -1 +1 @@", oldStart: 1, newStart: 1, lines }],
    ...over,
  }
}

function matchesOf(outcome: ReturnType<typeof findMatches>): SearchMatch[] {
  if (!outcome.ok) throw new Error(`expected matches, got ${outcome.kind}: ${outcome.message}`)
  return outcome.matches
}

function fileBytesOf(diff: DiffFile): number {
  let bytes = 0
  for (const hunk of diff.hunks) for (const line of hunk.lines) bytes += line.text.length
  return bytes
}

describe("findMatches", () => {
  it("finds literal text and reports where it sits", () => {
    const files = [file("src/a.ts", ["+const total = foo(1)", " const other = 2"])]
    expect(matchesOf(findMatches(files, "foo"))).toEqual([
      { path: "src/a.ts", side: "new", line: 1, text: "const total = foo(1)", start: 14, end: 17 },
    ])
  })

  it("treats regex metacharacters as literal text by default", () => {
    const files = [file("src/a.ts", ["+const value = arr[0].map((x) => x)"])]
    expect(matchesOf(findMatches(files, "arr[0]"))).toHaveLength(1)
  })

  it("runs a regex when asked", () => {
    const files = [file("src/a.ts", ["+// TODO: fix", "+const todo = 1"])]
    expect(matchesOf(findMatches(files, "\\bTODO\\b", { regex: true }))).toHaveLength(1)
  })

  it("ignores case for a lowercase query and honours an uppercase one", () => {
    const files = [file("src/a.ts", ["+const Foo = 1", "+const foo = 2"])]
    expect(matchesOf(findMatches(files, "foo"))).toHaveLength(2)
    expect(matchesOf(findMatches(files, "Foo"))).toHaveLength(1)
    expect(matchesOf(findMatches(files, "FOO"))).toHaveLength(0)
  })

  it("lets an explicit caseSensitive option override smart case", () => {
    const files = [file("src/a.ts", ["+const Foo = 1"])]
    expect(matchesOf(findMatches(files, "foo", { caseSensitive: true }))).toHaveLength(0)
    expect(matchesOf(findMatches(files, "Foo", { caseSensitive: false }))).toHaveLength(1)
  })

  it("matches unicode and slices it back out", () => {
    const files = [file("src/a.ts", ['+const café = "crème brûlée"', '+const emoji = "🔥"'])]
    const accented = matchesOf(findMatches(files, "crème"))
    expect(accented).toHaveLength(1)
    expect(accented[0].text.slice(accented[0].start, accented[0].end)).toBe("crème")

    const emoji = matchesOf(findMatches(files, "🔥"))
    expect(emoji).toHaveLength(1)
    expect(emoji[0].text.slice(emoji[0].start, emoji[0].end)).toBe("🔥")
  })

  it("reports one match per line, in file order then line order", () => {
    const files = [file("src/b.ts", ["+const one = 1", "+const two = 2"]), file("src/a.ts", ["+const three = 3"])]
    const matches = matchesOf(findMatches(files, "const"))
    expect(matches.map((match) => `${match.path}:${match.line}`)).toEqual([
      "src/b.ts:1",
      "src/b.ts:2",
      "src/a.ts:1",
    ])
  })

  it("does not match across a line break", () => {
    const files = [file("src/a.ts", ["+const one = 1", "+const two = 2"])]
    expect(matchesOf(findMatches(files, "one = 1\nconst two"))).toEqual([])
  })

  it("reports deleted lines on the old side and added lines on the new side", () => {
    const files = [file("src/a.ts", [" keep value", "-removed value", "+added value"])]
    const matches = matchesOf(findMatches(files, "value"))
    expect(matches.map((match) => `${match.side}:${match.line}`)).toEqual(["new:1", "old:2", "new:2"])
  })

  it("returns a typed error for a broken regex instead of throwing", () => {
    const files = [file("src/a.ts", ["+const foo = 1"])]
    let outcome: ReturnType<typeof findMatches> | undefined
    expect(() => {
      outcome = findMatches(files, "(", { regex: true })
    }).not.toThrow()
    expect(outcome).toEqual({
      ok: false,
      kind: "invalid-regex",
      query: "(",
      message: expect.stringContaining("("),
    })
  })

  it("returns nothing for a blank query", () => {
    expect(matchesOf(findMatches([file("src/a.ts", ["+const foo = 1"])], ""))).toEqual([])
    expect(matchesOf(findMatches([file("src/a.ts", ["+const foo = 1"])], "   "))).toEqual([])
  })

  it("caps the match list and says it truncated", () => {
    const rows = Array.from({ length: 10_005 }, () => "+match here")
    const outcome = findMatches([file("src/big.ts", rows)], "match", { maxMatches: 10_000 })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.matches).toHaveLength(10_000)
    expect(outcome.truncated).toBe(true)
    expect(outcome.matches.at(-1)?.line).toBe(10_000)
  })

  it("skips a file larger than the byte threshold and counts it", () => {
    const rows = Array.from({ length: 50 }, () => `+${"x".repeat(100)} match`)
    const outcome = findMatches([file("src/huge.min.js", rows)], "match", { maxFileBytes: 100 })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.matches).toEqual([])
    expect(outcome.skippedFiles).toBe(1)
  })

  it("skips binary files", () => {
    const files = [file("src/logo.png", ["+match"], { binary: true })]
    expect(matchesOf(findMatches(files, "match"))).toEqual([])
  })

  it("searches a 3.6 MB file set within the budget", () => {
    const files = Array.from({ length: 48 }, (_file, fileIndex) =>
      file(
        `src/module${fileIndex}.ts`,
        Array.from({ length: 1000 }, (_v, index) =>
          `+const value${index} = compute(${index}, "realistic source line text that pads the diff") // needle`,
        ),
      ),
    )
    const bytes = files.reduce((total, diff) => total + fileBytesOf(diff), 0)
    expect(bytes).toBeGreaterThan(3_500_000)

    const started = performance.now()
    const matches = matchesOf(findMatches(files, "needle", { maxMatches: 50_000 }))
    const elapsed = performance.now() - started

    expect(matches).toHaveLength(48_000)
    expect(elapsed).toBeLessThan(400)
  })
})

describe("nextMatch", () => {
  const matchAt = (line: number): SearchMatch => ({
    path: "src/a.ts",
    side: "new",
    line,
    text: "x",
    start: 0,
    end: 1,
  })
  const matches = [matchAt(1), matchAt(5), matchAt(9)]

  it("advances and wraps forwards", () => {
    expect(nextMatch(matches, matches[0], 1)?.line).toBe(5)
    expect(nextMatch(matches, matches[2], 1)?.line).toBe(1)
  })

  it("advances and wraps backwards", () => {
    expect(nextMatch(matches, matches[1], -1)?.line).toBe(1)
    expect(nextMatch(matches, matches[0], -1)?.line).toBe(9)
  })

  it("starts at the first match forwards and the last match backwards", () => {
    expect(nextMatch(matches, null, 1)?.line).toBe(1)
    expect(nextMatch(matches, null, -1)?.line).toBe(9)
  })

  it("wraps a single match onto itself", () => {
    expect(nextMatch([matchAt(3)], matchAt(3), 1)?.line).toBe(3)
  })

  it("returns null for no matches", () => {
    expect(nextMatch([], null, 1)).toBeNull()
  })

  it("starts at the first match when the current one is not in the list", () => {
    expect(nextMatch(matches, matchAt(4), 1)?.line).toBe(1)
  })
})

describe("highlightMatches", () => {
  it("splits a line into before, match and after runs", () => {
    expect(highlightMatches("foo bar foo", { start: 8, end: 11 })).toEqual([
      { text: "foo bar ", match: false },
      { text: "foo", match: true },
    ])
  })

  it("keeps the whole line when the range is out of bounds", () => {
    expect(highlightMatches("short", { start: 10, end: 99 })).toEqual([{ text: "short", match: false }])
  })

  it("keeps the whole line for a null match", () => {
    expect(highlightMatches("short", null)).toEqual([{ text: "short", match: false }])
  })

  it("keeps unicode boundaries intact", () => {
    const text = 'x "🔥" y'
    const start = text.indexOf("🔥")
    expect(highlightMatches(text, { start, end: start + 2 })).toEqual([
      { text: 'x "', match: false },
      { text: "🔥", match: true },
      { text: '" y', match: false },
    ])
  })
})
