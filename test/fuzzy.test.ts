import { describe, expect, it } from "bun:test"
import { buildIndex, fuzzyMatch, rankFiles, rankIndex } from "../src/fuzzy"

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

  it("prefers a basename match over a parent directory match", () => {
    const basename = fuzzyMatch("button", "src/components/button.tsx")!
    const parent = fuzzyMatch("button", "src/button/index.tsx")!
    expect(basename.score).toBeGreaterThan(parent.score)
  })

  it("ignores case when the query is lowercase", () => {
    expect(fuzzyMatch("app", "src/App.tsx")).not.toBeNull()
    expect(fuzzyMatch("readme", "README.md")).not.toBeNull()
  })

  it("is case-sensitive once the query has an uppercase letter", () => {
    expect(fuzzyMatch("App", "src/App.tsx")).not.toBeNull()
    expect(fuzzyMatch("App", "src/app.tsx")).toBeNull()
    expect(fuzzyMatch("APP", "src/app.tsx")).toBeNull()
    expect(fuzzyMatch("APP", "src/APP.tsx")).not.toBeNull()
  })

  it("returns an empty match for an empty query", () => {
    expect(fuzzyMatch("", "src/app.tsx")).toEqual({ score: 0, indices: [] })
  })
})

describe("rankFiles", () => {
  it("finds the file the query names, best match first", () => {
    expect(rankFiles("bt", paths)[0].path).toBe("lib/b.ts")
    expect(rankFiles("schema", paths)[0].path).toBe("prisma/schema.prisma")
  })

  it("ranks a basename hit above a parent directory hit", () => {
    const ranked = rankFiles("button", ["src/button/index.tsx", "src/components/button.tsx"])
    expect(ranked.map((file) => file.path)).toEqual(["src/components/button.tsx", "src/button/index.tsx"])
  })

  it("returns every file in order for an empty query", () => {
    expect(rankFiles("", paths).map((file) => file.path)).toEqual(paths)
  })

  it("returns nothing when nothing matches", () => {
    expect(rankFiles("qqqq", paths)).toEqual([])
  })

  it("respects the limit", () => {
    expect(rankFiles("", paths, 2)).toHaveLength(2)
    expect(rankFiles("s", paths, 2)).toHaveLength(2)
  })

  it("orders equal scores by path, whatever the input order", () => {
    const forward = rankFiles("ts", ["src/a.ts", "src/b.ts"])
    const reversed = rankFiles("ts", ["src/b.ts", "src/a.ts"])
    expect(forward[0].score).toBe(forward[1].score)
    expect(forward.map((file) => file.path)).toEqual(reversed.map((file) => file.path))
    expect(forward.map((file) => file.path)).toEqual(["src/a.ts", "src/b.ts"])
  })
})

describe("buildIndex / rankIndex", () => {
  it("ranks exactly what the one-shot call ranks", () => {
    const index = buildIndex(paths)
    for (const query of ["", "bt", "schema", "button", "s", "qqqq"]) {
      expect(rankIndex(index, query, 40)).toEqual(rankFiles(query, paths, 40))
    }
  })

  it("keeps the same order across repeated keystrokes", () => {
    const index = buildIndex(paths)
    const first = rankIndex(index, "bt")
    const second = rankIndex(index, "bt")
    expect(second).toEqual(first)
    expect(rankIndex(index, "b", 2)).toEqual(rankFiles("b", paths, 2))
  })

  it("returns nothing for an index with no matches", () => {
    expect(rankIndex(buildIndex(paths), "zzzz")).toEqual([])
  })

  it("scores only the paths a longer query can still match", () => {
    const many = Array.from({ length: 500 }, (_v, index) => `src/mod${index}/file${index}.ts`)
    const index = buildIndex(many)
    rankIndex(index, "mod1")
    expect(index.scored).toBe(500)
    rankIndex(index, "mod19")
    expect(index.scored).toBeLessThan(1000)
    expect(rankIndex(index, "mod19")).toEqual(rankFiles("mod19", many))
  })
})
