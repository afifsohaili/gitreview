import { describe, expect, it } from "bun:test"
import { sliceRuns, sliceText } from "../src/text"

describe("sliceText", () => {
  it("returns the whole line when it fits", () => {
    expect(sliceText("const a = 1", 0, 40)).toBe("const a = 1")
  })

  it("takes a window from the left offset", () => {
    expect(sliceText("abcdefghij", 3, 4)).toBe("defg")
  })

  it("returns nothing past the end of the line", () => {
    expect(sliceText("abc", 10, 4)).toBe("")
  })
})

describe("sliceRuns", () => {
  const runs = [
    { text: "const ", changed: false },
    { text: "b", changed: true },
    { text: " = ", changed: false },
    { text: "2", changed: true },
  ]

  it("keeps the whole line and its marks when not scrolled", () => {
    expect(sliceRuns(runs, 0, 40)).toEqual(runs)
  })

  it("cuts through a marked run and keeps its mark", () => {
    expect(sliceRuns(runs, 6, 3)).toEqual([
      { text: "b", changed: true },
      { text: " =", changed: false },
    ])
  })

  it("drops runs entirely to the left of the window", () => {
    const out = sliceRuns(runs, 8, 4)
    expect(out).toEqual([
      { text: "= ", changed: false },
      { text: "2", changed: true },
    ])
  })
})
