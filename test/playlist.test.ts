import { describe, expect, test } from "bun:test"
import {
  buildPlaylist,
  describeProgress,
  estimateMinutes,
  groupPlaylists,
  nextInPlaylist,
  playlistProgress,
  previousInPlaylist,
} from "../src/review/playlist"
import type { DiffFile, DiffLine, FileStatus } from "../src/types"

function line(no: number): DiffLine {
  return { kind: "add", text: `add ${no}`, oldNo: null, newNo: no }
}

function file(path: string, size: number, status: FileStatus = "modified"): DiffFile {
  return {
    path,
    oldPath: path,
    status,
    additions: size,
    deletions: 0,
    binary: false,
    hunks: [
      {
        header: "@@ -1,1 +1,1 @@",
        oldStart: 1,
        newStart: 1,
        lines: Array.from({ length: size }, (_value, index) => line(index + 1)),
      },
    ],
  }
}

const none: ReadonlySet<string> = new Set<string>()
const paths = (playlist: { path: string }[]): string[] => playlist.map((entry) => entry.path)

describe("buildPlaylist", () => {
  test("an empty diff builds an empty playlist", () => {
    expect(buildPlaylist([], none, {})).toEqual([])
  })

  test("every entry carries an index, path, loc and group", () => {
    const playlist = buildPlaylist([file("src/a.ts", 10), file("src/b.ts", 20)], none, {
      order: "path",
    })
    expect(playlist).toEqual([
      { index: 0, path: "src/a.ts", loc: 10, group: 0 },
      { index: 1, path: "src/b.ts", loc: 20, group: 0 },
    ])
  })

  test("size order puts the biggest change first", () => {
    const playlist = buildPlaylist(
      [file("small.ts", 10), file("huge.ts", 300), file("mid.ts", 50)],
      none,
      { order: "size" },
    )
    expect(paths(playlist)).toEqual(["huge.ts", "mid.ts", "small.ts"])
    expect(playlist.map((entry) => entry.loc)).toEqual([300, 50, 10])
  })

  test("path order sorts ascending and ignores input order", () => {
    const playlist = buildPlaylist([file("c.ts", 1), file("a.ts", 2), file("b.ts", 3)], none, {
      order: "path",
    })
    expect(paths(playlist)).toEqual(["a.ts", "b.ts", "c.ts"])
  })

  test("risk order puts sensitive paths and deletions first, then size", () => {
    const playlist = buildPlaylist(
      [
        file("src/ui/button.ts", 500),
        file("src/auth/session.ts", 50),
        file("docs/readme.md", 20),
        file("src/db/schema.ts", 40, "deleted"),
      ],
      none,
      { order: "risk" },
    )
    expect(paths(playlist)).toEqual([
      "src/auth/session.ts",
      "src/db/schema.ts",
      "src/ui/button.ts",
      "docs/readme.md",
    ])
  })

  test("risk order breaks size ties by path", () => {
    const playlist = buildPlaylist([file("b.ts", 10), file("a.ts", 10)], none, { order: "risk" })
    expect(paths(playlist)).toEqual(["a.ts", "b.ts"])
  })

  test("risk is the default order", () => {
    const files = [file("src/ui/button.ts", 500), file("src/auth/session.ts", 5)]
    expect(paths(buildPlaylist(files, none, {}))).toEqual(paths(buildPlaylist(files, none, { order: "risk" })))
  })

  test("reviewed files are skipped by default and kept with includeReviewed", () => {
    const files = [file("a.ts", 10), file("b.ts", 20), file("c.ts", 30)]
    const reviewed = new Set(["b.ts"])
    expect(paths(buildPlaylist(files, reviewed, { order: "path" }))).toEqual(["a.ts", "c.ts"])
    expect(paths(buildPlaylist(files, reviewed, { order: "path", includeReviewed: true }))).toEqual([
      "a.ts",
      "b.ts",
      "c.ts",
    ])
  })

  test("all reviewed files mean an empty playlist", () => {
    const files = [file("a.ts", 10), file("b.ts", 20)]
    const reviewed = new Set(files.map((item) => item.path))
    expect(buildPlaylist(files, reviewed, {})).toEqual([])
  })

  test("a malformed maxLoc falls back to 400", () => {
    const files = [file("a.ts", 399), file("b.ts", 1), file("c.ts", 400)]
    expect(buildPlaylist(files, none, { order: "path", maxLoc: 0 }).map((entry) => entry.group)).toEqual([
      0, 0, 1,
    ])
    expect(buildPlaylist(files, none, { order: "path", maxLoc: Number.NaN }).map((entry) => entry.group)).toEqual([
      0, 0, 1,
    ])
  })

  test("determinism: shuffled input yields the same playlist", () => {
    const files = [file("a.ts", 120), file("b.ts", 40), file("c.ts", 500)]
    const first = buildPlaylist(files, none, { order: "risk" })
    const second = buildPlaylist([files[2], files[0], files[1]], none, { order: "risk" })
    expect(second).toEqual(first)
    expect(playlistProgress(first, none)).toEqual(playlistProgress(second, none))
    expect(groupPlaylists(second)).toEqual(groupPlaylists(first))
  })
})

describe("grouping", () => {
  test("399, 400 and 401 each start their own chunk at the default maxLoc", () => {
    const playlist = buildPlaylist(
      [file("a.ts", 399), file("b.ts", 400), file("c.ts", 401)],
      none,
      { order: "path" },
    )
    expect(playlist.map((entry) => entry.group)).toEqual([0, 1, 2])
  })

  test("a file over the limit sits alone and is never split", () => {
    const playlist = buildPlaylist([file("big.ts", 900), file("small.ts", 100)], none, {
      order: "path",
    })
    expect(playlist).toHaveLength(2)
    expect(playlist[0]).toEqual({ index: 0, path: "big.ts", loc: 900, group: 0 })
    expect(playlist[1].group).toBe(1)
  })

  test("files pack into a chunk until the next one would cross maxLoc", () => {
    const playlist = buildPlaylist(
      [file("a.ts", 150), file("b.ts", 150), file("c.ts", 150)],
      none,
      { order: "path", maxLoc: 300 },
    )
    expect(playlist.map((entry) => entry.group)).toEqual([0, 0, 1])
  })

  test("groupPlaylists returns each chunk with its entries and totals", () => {
    const playlist = buildPlaylist(
      [file("a.ts", 150), file("b.ts", 150), file("c.ts", 150)],
      none,
      { order: "path", maxLoc: 300 },
    )
    const groups = groupPlaylists(playlist)
    expect(groups).toEqual([
      { index: 0, entries: playlist.slice(0, 2), files: 2, loc: 300 },
      { index: 1, entries: playlist.slice(2), files: 1, loc: 150 },
    ])
  })

  test("an empty playlist has no groups", () => {
    expect(groupPlaylists([])).toEqual([])
  })
})

describe("playlistProgress", () => {
  test("no work done is zero percent and the full remaining LOC", () => {
    const playlist = buildPlaylist([file("a.ts", 200), file("b.ts", 100)], none, { order: "path" })
    expect(playlistProgress(playlist, none)).toEqual({
      done: 0,
      total: 2,
      percent: 0,
      remainingLoc: 300,
    })
  })

  test("all reviewed is one hundred percent with nothing left", () => {
    const playlist = buildPlaylist([file("a.ts", 200), file("b.ts", 100)], none, { order: "path" })
    const reviewed = new Set(["a.ts", "b.ts"])
    expect(playlistProgress(playlist, reviewed)).toEqual({
      done: 2,
      total: 2,
      percent: 100,
      remainingLoc: 0,
    })
  })

  test("percent rounds to the nearest whole number", () => {
    const playlist = buildPlaylist(
      [file("a.ts", 1), file("b.ts", 1), file("c.ts", 1)],
      none,
      { order: "path" },
    )
    expect(playlistProgress(playlist, new Set(["a.ts"])).percent).toBe(33)
    expect(playlistProgress(playlist, new Set(["a.ts", "b.ts"])).percent).toBe(67)
  })

  test("an empty playlist is zero of zero", () => {
    expect(playlistProgress([], none)).toEqual({ done: 0, total: 0, percent: 0, remainingLoc: 0 })
  })

  test("reviewed paths outside the playlist do not count", () => {
    const playlist = buildPlaylist([file("a.ts", 10)], none, { order: "path" })
    expect(playlistProgress(playlist, new Set(["ghost.ts"]))).toEqual({
      done: 0,
      total: 1,
      percent: 0,
      remainingLoc: 10,
    })
  })
})

describe("nextInPlaylist and previousInPlaylist", () => {
  const playlist = buildPlaylist(
    [file("a.ts", 10), file("b.ts", 20), file("c.ts", 30)],
    none,
    { order: "path" },
  )
  const reviewed = new Set(["b.ts"])

  test("next skips reviewed files", () => {
    expect(nextInPlaylist(playlist, "a.ts", reviewed)?.path).toBe("c.ts")
  })

  test("next wraps to the start", () => {
    expect(nextInPlaylist(playlist, "c.ts", reviewed)?.path).toBe("a.ts")
  })

  test("previous skips reviewed files", () => {
    expect(previousInPlaylist(playlist, "c.ts", reviewed)?.path).toBe("a.ts")
  })

  test("previous wraps to the end", () => {
    expect(previousInPlaylist(playlist, "a.ts", reviewed)?.path).toBe("c.ts")
  })

  test("the only unreviewed file returns itself", () => {
    const solo = buildPlaylist([file("a.ts", 10)], none, { order: "path" })
    expect(nextInPlaylist(solo, "a.ts", none)?.path).toBe("a.ts")
    expect(previousInPlaylist(solo, "a.ts", none)?.path).toBe("a.ts")
  })

  test("an unknown current starts at the near end", () => {
    expect(nextInPlaylist(playlist, "ghost.ts", reviewed)?.path).toBe("a.ts")
    expect(previousInPlaylist(playlist, "ghost.ts", reviewed)?.path).toBe("c.ts")
  })

  test("nothing unreviewed returns null", () => {
    const all = new Set(["a.ts", "b.ts", "c.ts"])
    expect(nextInPlaylist(playlist, "a.ts", all)).toBeNull()
    expect(previousInPlaylist(playlist, "a.ts", all)).toBeNull()
    expect(nextInPlaylist([], "a.ts", none)).toBeNull()
  })
})

describe("estimateMinutes", () => {
  test("no remaining work is zero minutes", () => {
    expect(estimateMinutes(0)).toBe(0)
  })

  test("a sliver of work rounds up to at least one minute", () => {
    expect(estimateMinutes(1)).toBe(1)
  })

  test("rounds up to a whole minute", () => {
    expect(estimateMinutes(150)).toBe(30)
    expect(estimateMinutes(301)).toBe(61)
  })

  test("a custom reading rate changes the estimate", () => {
    expect(estimateMinutes(300, 600)).toBe(30)
    expect(estimateMinutes(600, 120)).toBe(300)
  })

  test("a malformed rate falls back to 300 LOC per hour", () => {
    expect(estimateMinutes(300, 0)).toBe(60)
    expect(estimateMinutes(300, -10)).toBe(60)
    expect(estimateMinutes(300, Number.NaN)).toBe(60)
  })
})

describe("describeProgress", () => {
  test("names files, percent and minutes", () => {
    const playlist = buildPlaylist(
      Array.from({ length: 12 }, (_value, index) => file(`f${index}.ts`, 100)),
      none,
      { order: "path" },
    )
    const progress = playlistProgress(playlist, new Set(["f0.ts", "f1.ts", "f2.ts"]))
    expect(describeProgress(progress, 4)).toBe("3/12 files · 25% · ~4 min left")
  })

  test("uses the singular for one file", () => {
    const playlist = buildPlaylist([file("a.ts", 100)], none, { order: "path" })
    expect(describeProgress(playlistProgress(playlist, none), 1)).toBe(
      "0/1 file · 0% · ~1 min left",
    )
  })

  test("says done when nothing is left", () => {
    const playlist = buildPlaylist([file("a.ts", 100)], none, { order: "path" })
    expect(describeProgress(playlistProgress(playlist, new Set(["a.ts"])), 0)).toBe(
      "1/1 file · 100% · done",
    )
  })

  test("an empty playlist says done", () => {
    expect(describeProgress(playlistProgress([], none), 0)).toBe("0/0 files · 0% · done")
  })
})
