import { describe, expect, it } from "bun:test"
import { changeRuns, charRuns, hunkContext, movedLines } from "../src/highlight"
import { parsePatch } from "../src/patch"
import type { DiffLine, LineKind } from "../src/types"

const text = (runs: { text: string; changed: boolean }[]) => runs.map((run) => run.text).join("")
const changed = (runs: { text: string; changed: boolean }[]) =>
  runs.filter((run) => run.changed).map((run) => run.text).join("")

describe("changeRuns", () => {
  it("marks the differing middle and keeps the shared head and tail plain", () => {
    const [before, after] = changeRuns("const a = 1", "const a = 2")
    expect(text(before)).toBe("const a = 1")
    expect(text(after)).toBe("const a = 2")
    expect(before.filter((run) => run.changed).map((run) => run.text).join("")).toBe("1")
    expect(after.filter((run) => run.changed).map((run) => run.text).join("")).toBe("2")
  })

  it("marks an insertion on one side only", () => {
    const [before, after] = changeRuns("a b c", "a x b c")
    expect(before.some((run) => run.changed)).toBe(false)
    expect(after.filter((run) => run.changed).map((run) => run.text).join("")).toBe("x ")
  })

  it("marks everything when nothing is shared", () => {
    const [before, after] = changeRuns("one", "two")
    expect(before.every((run) => run.changed)).toBe(true)
    expect(after.every((run) => run.changed)).toBe(true)
  })

  it("handles empty sides", () => {
    expect(changeRuns("", "")).toEqual([[], []])
    const [before, after] = changeRuns("", "added")
    expect(before).toEqual([])
    expect(text(after)).toBe("added")
  })
})

describe("charRuns", () => {
  it("marks an inserted character on the after side only", () => {
    const [before, after] = charRuns("abc", "abXc")
    expect(text(before)).toBe("abc")
    expect(text(after)).toBe("abXc")
    expect(changed(before)).toBe("")
    expect(changed(after)).toBe("X")
  })

  it("marks a deleted character on the before side only", () => {
    const [before, after] = charRuns("abXc", "abc")
    expect(changed(before)).toBe("X")
    expect(changed(after)).toBe("")
  })

  it("marks a one-character replacement", () => {
    const [before, after] = charRuns("const a = 1", "const b = 1")
    expect(changed(before)).toBe("a")
    expect(changed(after)).toBe("b")
    expect(text(before)).toBe("const a = 1")
    expect(text(after)).toBe("const b = 1")
  })

  it("diffs the middle instead of marking all of it changed", () => {
    const [before, after] = charRuns("kitten", "sitting")
    expect(changed(before)).toBe("ke")
    expect(changed(after)).toBe("sig")
    expect(text(before)).toBe("kitten")
    expect(text(after)).toBe("sitting")
  })

  it("keeps a unicode character whole", () => {
    const [before, after] = charRuns("naïve", "naive")
    expect(changed(before)).toBe("ï")
    expect(changed(after)).toBe("i")
    expect(text(before)).toBe("naïve")
  })

  it("keeps an astral emoji code point whole", () => {
    const [before, after] = charRuns("a😀b", "a😎b")
    const removed = changed(before)
    const added = changed(after)
    expect(removed).toBe("😀")
    expect(added).toBe("😎")
    expect(removed.length).toBe(2)
    expect(text(before)).toBe("a😀b")
    expect(text(after)).toBe("a😎b")
  })

  it("returns empty runs for two empty sides", () => {
    expect(charRuns("", "")).toEqual([[], []])
  })

  it("puts a one-sided whole insertion in a single changed run", () => {
    const [before, after] = charRuns("", "added")
    expect(before).toEqual([])
    expect(after).toEqual([{ text: "added", changed: true }])
  })

  it("returns one plain run for identical input", () => {
    const [before, after] = charRuns("same", "same")
    expect(before).toEqual([{ text: "same", changed: false }])
    expect(after).toEqual([{ text: "same", changed: false }])
  })

  it("falls back to whole-change runs past the cap", () => {
    const beforeText = "x".repeat(3000)
    const afterText = "y".repeat(3000)
    const [before, after] = charRuns(beforeText, afterText)
    expect(text(before)).toBe(beforeText)
    expect(text(after)).toBe(afterText)
    expect(before).toEqual([{ text: beforeText, changed: true }])
    expect(after).toEqual([{ text: afterText, changed: true }])
  })

  it("always concatenates back to the inputs", () => {
    const pairs: [string, string][] = [
      ["", ""],
      ["a", ""],
      ["", "b"],
      ["hello world", "hello there world"],
      ["héllo 😀", "hello 😎"],
      ["repeat repeat", "repeat"],
    ]
    for (const [before, after] of pairs) {
      const [beforeRuns, afterRuns] = charRuns(before, after)
      expect(text(beforeRuns)).toBe(before)
      expect(text(afterRuns)).toBe(after)
    }
  })
})

const line = (kind: LineKind, body: string, oldNo: number | null, newNo: number | null): DiffLine => ({
  kind,
  text: body,
  oldNo,
  newNo,
})

describe("movedLines", () => {
  it("finds a line deleted in one hunk and added in another of the same file", () => {
    const [file] = parsePatch(`diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -2,3 +2,3 @@
 context
-movedCall()
+replacement
@@ -20,3 +20,3 @@
 context
+movedCall()
 another
`)
    expect(movedLines([file])).toEqual([
      { path: "src/a.ts", line: 21, otherPath: "src/a.ts", otherLine: 3 },
    ])
  })

  it("ignores a match in another file by default", () => {
    const files = parsePatch(`diff --git a/one.ts b/one.ts
--- a/one.ts
+++ b/one.ts
@@ -1,1 +1,1 @@
-sharedCall()
+local
diff --git a/two.ts b/two.ts
--- a/two.ts
+++ b/two.ts
@@ -5,1 +5,2 @@
 base
+sharedCall()
`)
    expect(movedLines(files)).toEqual([])
  })

  it("matches across files when asked", () => {
    const files = parsePatch(`diff --git a/one.ts b/one.ts
--- a/one.ts
+++ b/one.ts
@@ -1,1 +1,1 @@
-sharedCall()
+local
diff --git a/two.ts b/two.ts
--- a/two.ts
+++ b/two.ts
@@ -5,1 +5,2 @@
 base
+sharedCall()
`)
    expect(movedLines(files, { crossFile: true })).toEqual([
      { path: "two.ts", line: 6, otherPath: "one.ts", otherLine: 1 },
    ])
  })

  it("does not report repeated blank lines as moves", () => {
    const [file] = parsePatch(`diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -2,3 +2,3 @@
 context
-
+
 more
@@ -20,2 +20,2 @@
 context
+
`)
    expect(movedLines([file])).toEqual([])
  })

  it("ignores whitespace-only lines that match exactly", () => {
    const [file] = parsePatch(`diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,1 +1,1 @@
-   	 
+   	 
`)
    expect(movedLines([file])).toEqual([])
  })

  it("reports nothing when the changed text differs", () => {
    const [file] = parsePatch(`diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,1 +1,1 @@
-oldName
+newName
`)
    expect(movedLines([file])).toEqual([])
  })

  it("pairs repeated identical moves one to one", () => {
    const [file] = parsePatch(`diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,2 +1,2 @@
-dup
-dup
+one
+two
@@ -10,2 +10,2 @@
+dup
+dup
`)
    expect(movedLines([file])).toEqual([
      { path: "src/a.ts", line: 10, otherPath: "src/a.ts", otherLine: 1 },
      { path: "src/a.ts", line: 11, otherPath: "src/a.ts", otherLine: 2 },
    ])
  })
})

describe("hunkContext", () => {
  const lines: DiffLine[] = [
    line("context", "alpha", 9, 9),
    line("context", "beta", 10, 10),
    line("del", "old", 11, null),
    line("add", "new", null, 11),
    line("context", "gamma", 12, 12),
  ]

  it("reads the function name and the context on both sides of a change", () => {
    expect(hunkContext("@@ -9,5 +9,5 @@ export function run() {", lines)).toEqual({
      functionName: "export function run() {",
      contextBefore: ["alpha", "beta"],
      contextAfter: ["gamma"],
    })
  })

  it("returns a null name when the header has none", () => {
    expect(hunkContext("@@ -9,5 +9,5 @@", lines).functionName).toBeNull()
  })

  it("does not reach before a hunk that starts with a change", () => {
    const starting = [line("del", "old", 1, null), line("add", "new", null, 1), line("context", "after", 2, 2)]
    expect(hunkContext("@@ -1,2 +1,2 @@", starting).contextBefore).toEqual([])
    expect(hunkContext("@@ -1,2 +1,2 @@", starting).contextAfter).toEqual(["after"])
  })

  it("does not reach after a hunk that ends with a change", () => {
    const ending = [line("context", "before", 1, 1), line("del", "old", 2, null), line("add", "new", null, 2)]
    expect(hunkContext("@@ -1,2 +1,2 @@", ending).contextBefore).toEqual(["before"])
    expect(hunkContext("@@ -1,2 +1,2 @@", ending).contextAfter).toEqual([])
  })

  it("returns empty context for a hunk with no change", () => {
    const contextOnly = [line("context", "only", 1, 1)]
    expect(hunkContext("@@ -1,1 +1,1 @@", contextOnly)).toEqual({
      functionName: null,
      contextBefore: [],
      contextAfter: [],
    })
  })
})
