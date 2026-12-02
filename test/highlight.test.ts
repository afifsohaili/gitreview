import { describe, expect, it } from "bun:test"
import { changeRuns } from "../src/highlight"

const text = (runs: { text: string; changed: boolean }[]) => runs.map((run) => run.text).join("")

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
