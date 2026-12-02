import { describe, expect, it } from "bun:test"
import {
  DEFAULT_JUMP_LIMIT,
  back,
  canBack,
  canForward,
  clearMark,
  describeMark,
  forward,
  getMark,
  jumpTarget,
  listMarks,
  parseMarks,
  push,
  serializeMarks,
  setMark,
  type JumpList,
  type Mark,
  type Marks,
} from "../src/ui/jumps"

const mark = (path: string, line: number, side: Mark["side"] = "new"): Mark => ({ path, line, side })

const listOf = (...entries: Mark[]): JumpList => ({
  entries,
  index: Math.max(0, entries.length - 1),
})

describe("marks", () => {
  it("stores a mark under its key and reads it back", () => {
    const marks: Marks = {}
    const set = setMark(marks, "a", mark("src/a.ts", 12))
    expect(set.ok).toBe(true)
    if (!set.ok) return
    expect(set.marks).toEqual({ a: mark("src/a.ts", 12) })

    const got = getMark(set.marks, "a")
    expect(got.ok).toBe(true)
    if (!got.ok) return
    expect(got.mark).toEqual(mark("src/a.ts", 12))
  })

  it("reads a missing key as an empty mark, not a failure", () => {
    const got = getMark({}, "b")
    expect(got.ok).toBe(true)
    if (!got.ok) return
    expect(got.mark).toBeNull()
  })

  it("clears a mark and leaves the others", () => {
    const marks: Marks = { a: mark("a.ts", 1), b: mark("b.ts", 2) }
    const cleared = clearMark(marks, "a")
    expect(cleared.ok).toBe(true)
    if (!cleared.ok) return
    expect(Object.keys(cleared.marks)).toEqual(["b"])
  })

  it("clears an absent key without failing", () => {
    const cleared = clearMark({ a: mark("a.ts", 1) }, "z")
    expect(cleared.ok).toBe(true)
    if (!cleared.ok) return
    expect(Object.keys(cleared.marks)).toEqual(["a"])
  })

  it("lists marks sorted by key, not insertion order", () => {
    const marks: Marks = { c: mark("c.ts", 3), a: mark("a.ts", 1), b: mark("b.ts", 2) }
    expect(listMarks(marks)).toEqual([
      { key: "a", mark: mark("a.ts", 1) },
      { key: "b", mark: mark("b.ts", 2) },
      { key: "c", mark: mark("c.ts", 3) },
    ])
  })

  it("lists an empty set as an empty array", () => {
    expect(listMarks({})).toEqual([])
  })

  it("refuses a key that is not one letter a-z", () => {
    for (const key of ["A", "ab", "", "1", "-"]) {
      const set = setMark({}, key, mark("a.ts", 1))
      expect(set.ok).toBe(false)
      if (set.ok) continue
      expect(set.error).toContain("setMark")
      expect(set.error).toContain(JSON.stringify(key))

      const got = getMark({}, key)
      expect(got.ok).toBe(false)

      const cleared = clearMark({}, key)
      expect(cleared.ok).toBe(false)
    }
  })

  it("never mutates the marks it was given", () => {
    const original: Marks = { a: mark("a.ts", 1) }
    const set = setMark(original, "b", mark("b.ts", 2))
    expect(set.ok).toBe(true)
    expect(Object.keys(original)).toEqual(["a"])

    const cleared = clearMark(original, "a")
    expect(cleared.ok).toBe(true)
    expect(Object.keys(original)).toEqual(["a"])
  })

  it("stores a copy, so later edits to the caller's mark do not leak in", () => {
    const draft = mark("a.ts", 1)
    const set = setMark({}, "a", draft)
    expect(set.ok).toBe(true)
    if (!set.ok) return
    draft.line = 99
    expect(set.marks.a.line).toBe(1)
  })
})

describe("jump list push", () => {
  it("appends a mark and moves the index to it", () => {
    const list = push(listOf(mark("a.ts", 1)), mark("b.ts", 2))
    expect(list.entries.map((entry) => entry.path)).toEqual(["a.ts", "b.ts"])
    expect(list.index).toBe(1)
  })

  it("starts an empty list at the pushed mark", () => {
    const list = push({ entries: [], index: -1 }, mark("a.ts", 1))
    expect(list.entries).toHaveLength(1)
    expect(list.index).toBe(0)
    expect(jumpTarget(list)).toEqual(mark("a.ts", 1))
  })

  it("truncates the forward tail when pushing after going back", () => {
    const list = push(listOf(mark("a.ts", 1), mark("b.ts", 2), mark("c.ts", 3)), mark("d.ts", 4))
    const walked = back(back(list))
    expect(jumpTarget(walked)).toEqual(mark("b.ts", 2))

    const next = push(walked, mark("e.ts", 5))
    expect(next.entries.map((entry) => entry.path)).toEqual(["a.ts", "b.ts", "e.ts"])
    expect(next.index).toBe(2)
  })

  it("collapses consecutive identical marks when dedupe is on", () => {
    const list = push(listOf(mark("a.ts", 1)), mark("a.ts", 1), { dedupe: true })
    expect(list.entries).toHaveLength(1)
    expect(list.index).toBe(0)
  })

  it("keeps a repeated mark when dedupe is off", () => {
    const list = push(listOf(mark("a.ts", 1)), mark("a.ts", 1))
    expect(list.entries).toHaveLength(2)
    expect(list.index).toBe(1)
  })

  it("treats a different side or line as a different mark", () => {
    const list = push(listOf(mark("a.ts", 1, "new")), mark("a.ts", 1, "old"), { dedupe: true })
    expect(list.entries).toHaveLength(2)
  })

  it("treats a different line or path as a different mark", () => {
    const line = push(listOf(mark("a.ts", 1)), mark("a.ts", 2), { dedupe: true })
    expect(line.entries).toHaveLength(2)
    const path = push(listOf(mark("a.ts", 1)), mark("b.ts", 1), { dedupe: true })
    expect(path.entries).toHaveLength(2)
  })

  it("drops the oldest entries past the limit and keeps the index on the newest", () => {
    const list = push(listOf(mark("a.ts", 1), mark("b.ts", 2), mark("c.ts", 3)), mark("d.ts", 4), {
      limit: 2,
    })
    expect(list.entries.map((entry) => entry.path)).toEqual(["c.ts", "d.ts"])
    expect(list.index).toBe(1)
  })

  it("defaults the limit to 100", () => {
    expect(DEFAULT_JUMP_LIMIT).toBe(100)
    let list: JumpList = { entries: [], index: -1 }
    for (let line = 1; line <= 105; line++) list = push(list, mark("a.ts", line))
    expect(list.entries).toHaveLength(100)
    expect(list.entries[0].line).toBe(6)
    expect(list.entries[99].line).toBe(105)
    expect(list.index).toBe(99)
  })

  it("never mutates the list it was given", () => {
    const original = listOf(mark("a.ts", 1), mark("b.ts", 2), mark("c.ts", 3))
    const walked = back(original)
    const pushed = push(walked, mark("d.ts", 4))
    expect(original.entries.map((entry) => entry.path)).toEqual(["a.ts", "b.ts", "c.ts"])
    expect(original.index).toBe(2)
    expect(walked.index).toBe(1)
    expect(pushed.index).toBe(2)
  })
})

describe("jump list walk", () => {
  it("stops at the start going back", () => {
    const list = back(back(listOf(mark("a.ts", 1))))
    expect(list.index).toBe(0)
    expect(back(list)).toEqual(list)
    expect(canBack(list)).toBe(false)
  })

  it("stops at the end going forward", () => {
    const list = forward(listOf(mark("a.ts", 1)))
    expect(list.index).toBe(0)
    expect(forward(list)).toEqual(list)
    expect(canForward(list)).toBe(false)
  })

  it("moves one step back and forward again", () => {
    const list = listOf(mark("a.ts", 1), mark("b.ts", 2), mark("c.ts", 3))
    expect(canBack(list)).toBe(true)
    expect(canForward(list)).toBe(false)

    const oneBack = back(list)
    expect(jumpTarget(oneBack)).toEqual(mark("b.ts", 2))
    expect(canForward(oneBack)).toBe(true)

    const backAgain = back(oneBack)
    expect(jumpTarget(backAgain)).toEqual(mark("a.ts", 1))
    expect(canBack(backAgain)).toBe(false)

    expect(jumpTarget(forward(backAgain))).toEqual(mark("b.ts", 2))
  })

  it("has no target on an empty list", () => {
    expect(jumpTarget({ entries: [], index: -1 })).toBeNull()
    expect(jumpTarget({ entries: [], index: 0 })).toBeNull()
    expect(canBack({ entries: [], index: -1 })).toBe(false)
    expect(canForward({ entries: [], index: -1 })).toBe(false)
  })

  it("walks a single-entry list in place", () => {
    const list = listOf(mark("a.ts", 1))
    expect(jumpTarget(back(list))).toEqual(mark("a.ts", 1))
    expect(jumpTarget(forward(list))).toEqual(mark("a.ts", 1))
  })
})

describe("serializeMarks", () => {
  it("round-trips a mark set", () => {
    const marks: Marks = { a: mark("src/a.ts", 12), z: mark("src/z.ts", 7, "old") }
    expect(parseMarks(serializeMarks(marks))).toEqual(marks)
  })

  it("round-trips an empty set", () => {
    expect(parseMarks(serializeMarks({}))).toEqual({})
  })

  it("writes valid JSON", () => {
    const raw = serializeMarks({ a: mark("a.ts", 1) })
    const parsed: unknown = JSON.parse(raw)
    expect(typeof parsed).toBe("object")
  })

  it("drops keys that are not one letter a-z when writing", () => {
    const raw = serializeMarks({ A: mark("a.ts", 1), b: mark("b.ts", 2) } as Marks)
    expect(parseMarks(raw)).toEqual({ b: mark("b.ts", 2) })
  })

  it("returns an empty set for junk instead of throwing", () => {
    for (const junk of ["", "not json", "null", "[]", "42", '"text"', "{}"]) {
      expect(parseMarks(junk)).toEqual({})
    }
  })

  it("keeps the good marks and drops the bad ones", () => {
    const raw = JSON.stringify({
      a: { path: "a.ts", line: 3, side: "new" },
      B: { path: "upper.ts", line: 1, side: "new" },
      ab: { path: "long.ts", line: 1, side: "new" },
      b: { path: "", line: 1, side: "new" },
      c: { path: "c.ts", line: 0, side: "new" },
      d: { path: "d.ts", line: -2, side: "new" },
      e: { path: "e.ts", line: 1.5, side: "new" },
      f: { path: "f.ts", line: "1", side: "new" },
      g: { path: "g.ts", line: 1, side: "middle" },
      h: null,
      i: { path: "i.ts", line: 4, side: "old", note: "extra" },
    })
    expect(parseMarks(raw)).toEqual({
      a: mark("a.ts", 3),
      i: mark("i.ts", 4, "old"),
    })
  })

  it("reads a mark with no side as the new side", () => {
    const raw = JSON.stringify({ a: { path: "a.ts", line: 9 } })
    expect(parseMarks(raw)).toEqual({ a: mark("a.ts", 9) })
  })
})

describe("describeMark", () => {
  it("prints path and line for a new-side mark", () => {
    expect(describeMark(mark("src/a.ts", 12))).toBe("src/a.ts:12")
  })

  it("names the old side when the mark is old", () => {
    expect(describeMark(mark("src/a.ts", 12, "old"))).toBe("src/a.ts:12 (old)")
  })
})
