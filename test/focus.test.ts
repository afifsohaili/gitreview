import { describe, expect, test } from "bun:test"
import type { Row } from "../src/review/model"
import {
  blockAt,
  focusBounds,
  focusKey,
  focusLeave,
  focusProgress,
  focusQueue,
  focusWindow,
  hunkBlocks,
  nextFocus,
  previousFocus,
} from "../src/review/focus"

const hunk = (header: string): Row => ({ kind: "hunk", header })

const ctx = (no: number): Row => ({
  kind: "line",
  line: { kind: "context", text: ` context ${no}`, oldNo: no, newNo: no },
  runs: null,
  comments: [],
})

const add = (no: number): Row => ({
  kind: "line",
  line: { kind: "add", text: `+added ${no}`, oldNo: null, newNo: no },
  runs: null,
  comments: [],
})

const del = (no: number): Row => ({
  kind: "line",
  line: { kind: "del", text: `-removed ${no}`, oldNo: no, newNo: null },
  runs: null,
  comments: [],
})

const note = (id: string): Row => ({
  kind: "comment",
  comment: { id, path: "src/a.ts", side: "new", line: 1, quote: "x", note: "n", status: "queued" },
})

describe("hunkBlocks", () => {
  test("empty rows give no blocks", () => {
    expect(hunkBlocks([])).toEqual([])
  })

  test("splits at every hunk row and keeps file order", () => {
    const rows = [hunk("@@ -1,2 +1,2 @@ first"), add(1), ctx(1), hunk("@@ -9,1 +9,1 @@ second"), del(9)]
    expect(hunkBlocks(rows)).toEqual([
      { start: 0, end: 2, header: "@@ -1,2 +1,2 @@ first", added: 1, removed: 0 },
      { start: 3, end: 4, header: "@@ -9,1 +9,1 @@ second", added: 0, removed: 1 },
    ])
  })

  test("a block with only context counts no additions or removals", () => {
    const blocks = hunkBlocks([hunk("@@ -1,2 +1,2 @@"), ctx(1), ctx(2)])
    expect(blocks).toEqual([{ start: 0, end: 2, header: "@@ -1,2 +1,2 @@", added: 0, removed: 0 }])
  })

  test("comment rows stay inside the span but are not counted as lines", () => {
    const blocks = hunkBlocks([hunk("@@ -1,1 +1,1 @@"), add(1), note("c1")])
    expect(blocks).toEqual([{ start: 0, end: 2, header: "@@ -1,1 +1,1 @@", added: 1, removed: 0 }])
  })

  test("rows before the first hunk form a headerless block", () => {
    const blocks = hunkBlocks([ctx(1), hunk("@@ -2,1 +2,1 @@"), add(2)])
    expect(blocks).toEqual([
      { start: 0, end: 0, header: "", added: 0, removed: 0 },
      { start: 1, end: 2, header: "@@ -2,1 +2,1 @@", added: 1, removed: 0 },
    ])
  })

  test("a hunk row with no lines is its own block", () => {
    const blocks = hunkBlocks([hunk("@@ -1,0 +1,0 @@"), hunk("@@ -5,1 +5,1 @@")])
    expect(blocks).toEqual([
      { start: 0, end: 0, header: "@@ -1,0 +1,0 @@", added: 0, removed: 0 },
      { start: 1, end: 1, header: "@@ -5,1 +5,1 @@", added: 0, removed: 0 },
    ])
  })
})

describe("focusQueue", () => {
  const rows = [hunk("@@ a @@"), add(1), hunk("@@ b @@"), add(2), hunk("@@ c @@"), del(3)]

  test("with nothing seen every block is queued in order", () => {
    expect(focusQueue(rows, new Set<number>())).toEqual([0, 1, 2])
  })

  test("skips a seen block and keeps the remaining order", () => {
    expect(focusQueue(rows, new Set([1]))).toEqual([0, 2])
  })

  test("a fully seen file has an empty queue", () => {
    expect(focusQueue(rows, new Set([0, 1, 2]))).toEqual([])
  })

  test("an empty file has an empty queue", () => {
    expect(focusQueue([], new Set([0]))).toEqual([])
  })
})

describe("focusProgress", () => {
  const blocks = hunkBlocks([hunk("@@ a @@"), add(1), hunk("@@ b @@"), add(2), hunk("@@ c @@"), del(3)])

  test("counts a seen block and rounds the percent", () => {
    expect(focusProgress(blocks, new Set([0]))).toEqual({ done: 1, total: 3, percent: 33 })
  })

  test("a fully seen file is one hundred percent", () => {
    expect(focusProgress(blocks, new Set([0, 1, 2]))).toEqual({ done: 3, total: 3, percent: 100 })
  })

  test("no blocks is zero done, zero percent", () => {
    expect(focusProgress([], new Set([0]))).toEqual({ done: 0, total: 0, percent: 0 })
  })
})

describe("focusWindow", () => {
  const rows = [
    hunk("@@ a @@"),
    ctx(1),
    ctx(2),
    hunk("@@ b @@"),
    add(3),
    del(3),
    ctx(3),
    hunk("@@ c @@"),
    add(4),
  ]

  test("context 0 returns exactly the block rows", () => {
    const block = hunkBlocks(rows)[1]
    const window = focusWindow(rows, block, 0)
    expect(window).toHaveLength(block.end - block.start + 1)
    expect(window[0]).toBe(rows[3])
    expect(window[window.length - 1]).toBe(rows[6])
  })

  test("context 3 reaches into the neighbouring rows", () => {
    const block = hunkBlocks(rows)[1]
    const window = focusWindow(rows, block, 3)
    expect(window[0]).toBe(rows[0])
    expect(window[window.length - 1]).toBe(rows[8])
  })

  test("context never spills past the first row", () => {
    const block = hunkBlocks(rows)[0]
    expect(focusWindow(rows, block, 3)[0]).toBe(rows[0])
  })

  test("context never spills past the last row", () => {
    const block = hunkBlocks(rows)[2]
    const last = rows[rows.length - 1]
    const window = focusWindow(rows, block, 3)
    const wide = focusWindow(rows, block, 99)
    expect(window[window.length - 1]).toBe(last)
    expect(wide[wide.length - 1]).toBe(last)
  })

  test("a negative context is treated as zero", () => {
    const block = hunkBlocks(rows)[1]
    expect(focusWindow(rows, block, -4)).toEqual(focusWindow(rows, block, 0))
  })

  test("the block is never truncated by the context", () => {
    for (const context of [0, 1, 3]) {
      for (const block of hunkBlocks(rows)) {
        const window = focusWindow(rows, block, context)
        for (let row = block.start; row <= block.end; row++) {
          expect(window).toContain(rows[row])
        }
      }
    }
  })

  test("no rows give an empty window", () => {
    expect(focusWindow([], { start: 0, end: 0, header: "", added: 0, removed: 0 }, 3)).toEqual([])
  })
})

describe("focusBounds", () => {
  test("clamps to the row range and keeps the block whole", () => {
    expect(focusBounds({ start: 4, end: 6, header: "", added: 0, removed: 0 }, 2, 10)).toEqual({
      from: 2,
      to: 8,
    })
  })

  test("a block at the edge clamps to zero", () => {
    expect(focusBounds({ start: 1, end: 2, header: "", added: 0, removed: 0 }, 3, 10)).toEqual({
      from: 0,
      to: 5,
    })
  })
})

describe("nextFocus and previousFocus", () => {
  test("next steps forward", () => {
    expect(nextFocus([0, 2, 5], 2)).toBe(5)
  })

  test("next wraps from the last block to the first", () => {
    expect(nextFocus([0, 2, 5], 5)).toBe(0)
  })

  test("next from a block that is not queued picks the next higher one", () => {
    expect(nextFocus([0, 2, 5], 3)).toBe(5)
  })

  test("next from a block past the queue wraps to the first", () => {
    expect(nextFocus([0, 2, 5], 9)).toBe(0)
  })

  test("previous steps back", () => {
    expect(previousFocus([0, 2, 5], 5)).toBe(2)
  })

  test("previous wraps from the first block to the last", () => {
    expect(previousFocus([0, 2, 5], 0)).toBe(5)
  })

  test("previous from a block that is not queued picks the next lower one", () => {
    expect(previousFocus([0, 2, 5], 3)).toBe(2)
  })

  test("previous from below the queue wraps to the last", () => {
    expect(previousFocus([0, 2, 5], -1)).toBe(5)
  })

  test("an empty queue has no next or previous", () => {
    expect(nextFocus([], 0)).toBeNull()
    expect(previousFocus([], 0)).toBeNull()
  })
})

describe("focusKey", () => {
  const rows = [hunk("@@ -1,1 +1,1 @@"), add(1), hunk("@@ -8,1 +8,1 @@"), del(8)]

  test("is stable across two builds of the same rows", () => {
    const first = hunkBlocks(rows)[0]
    const second = hunkBlocks([...rows])[0]
    expect(focusKey(first)).toBe(focusKey(second))
  })

  test("differs when the header differs", () => {
    const first = hunkBlocks(rows)[0]
    const second = hunkBlocks(rows)[1]
    expect(focusKey(first)).not.toBe(focusKey(second))
  })

  test("differs when the block moves to another start", () => {
    const block = hunkBlocks(rows)[0]
    expect(focusKey(block)).toBe(focusKey({ ...block }))
    expect(focusKey(block)).not.toBe(focusKey({ ...block, start: block.start + 4 }))
  })
})

describe("focusLeave", () => {
  const blocks = hunkBlocks([hunk("@@ a @@"), add(1), add(2), hunk("@@ b @@"), del(3)])

  test("a row inside the block leaves the seen set untouched", () => {
    const seen = new Set([0])
    expect(focusLeave(blocks, seen, 0, 2)).toBe(seen)
  })

  test("a row before the block marks it seen", () => {
    const seen = focusLeave(blocks, new Set<number>(), 1, 0)
    expect([...seen]).toEqual([1])
  })

  test("a row after the block marks it seen", () => {
    const seen = focusLeave(blocks, new Set<number>(), 0, 4)
    expect([...seen]).toEqual([0])
  })

  test("marking a block twice keeps one entry", () => {
    const once = focusLeave(blocks, new Set<number>(), 0, 4)
    const twice = focusLeave(blocks, once, 0, 4)
    expect(twice).toBe(once)
    expect([...twice]).toEqual([0])
  })

  test("an unknown block index changes nothing", () => {
    const seen = new Set([0])
    expect(focusLeave(blocks, seen, 7, 1)).toBe(seen)
  })
})

describe("blockAt", () => {
  const rows = [hunk("@@ a @@"), add(1), note("c1"), hunk("@@ b @@"), del(2)]
  const blocks = hunkBlocks(rows)

  test("finds the block that owns a hunk row", () => {
    expect(blockAt(blocks, 0)).toBe(0)
    expect(blockAt(blocks, 3)).toBe(1)
  })

  test("finds the block that owns a line or comment row", () => {
    expect(blockAt(blocks, 1)).toBe(0)
    expect(blockAt(blocks, 2)).toBe(0)
    expect(blockAt(blocks, 4)).toBe(1)
  })

  test("returns minus one outside every block", () => {
    expect(blockAt(blocks, 9)).toBe(-1)
    expect(blockAt([], 0)).toBe(-1)
  })
})
