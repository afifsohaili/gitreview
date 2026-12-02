import { describe, expect, it } from "bun:test"
import { fuzzyMatch, rankFiles } from "../src/fuzzy"

const paths = ["src/app.tsx", "src/lib/billing.ts", "src/components/button.tsx", "prisma/schema.prisma", "lib/b.ts"]

describe("fuzzyMatch", () => {
  it("matches a subsequence and reports where", () => {
    const match = fuzzyMatch("bt", "src/b.test.ts")
    expect(match).not.toBeNull()
    expect(match!.indices).toEqual([4, 6])
  })

  it("returns null when a character is missing", () => {
    expect(fuzzyMatch("zzz", "src/app.tsx")).toBeNull()
  })

  it("prefers a boundary match over a mid-word one", () => {
    const boundary = fuzzyMatch("b", "src/b.ts")!
    const inside = fuzzyMatch("b", "src/abc.ts")!
    expect(boundary.score).toBeGreaterThan(inside.score)
  })

  it("prefers consecutive characters", () => {
    const consecutive = fuzzyMatch("app", "src/app.tsx")!
    const scattered = fuzzyMatch("app", "src/a-p-p.ts")!
    expect(consecutive.score).toBeGreaterThan(scattered.score)
  })

  it("matches case-insensitively", () => {
    expect(fuzzyMatch("APP", "src/app.tsx")).not.toBeNull()
  })
})

describe("rankFiles", () => {
  it("finds the file the query names, best match first", () => {
    expect(rankFiles("bt", paths)[0].path).toBe("lib/b.ts")
    expect(rankFiles("schema", paths)[0].path).toBe("prisma/schema.prisma")
  })

  it("returns every file in order for an empty query", () => {
    expect(rankFiles("", paths).map((file) => file.path)).toEqual(paths)
  })

  it("returns nothing when nothing matches", () => {
    expect(rankFiles("qqqq", paths)).toEqual([])
  })

  it("respects the limit", () => {
    expect(rankFiles("", paths, 2)).toHaveLength(2)
  })
})
