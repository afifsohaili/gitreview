import { describe, expect, test } from "bun:test"
import {
  budgetState,
  chunkPlan,
  elapsed,
  fileSize,
  inspectionRate,
  reviewSize,
} from "../src/review/budget"
import { KEYMAP, actionFor } from "../src/ui/keymap"
import type { DiffFile, DiffLine } from "../src/types"

function line(kind: DiffLine["kind"], no: number): DiffLine {
  if (kind === "add") return { kind, text: `add ${no}`, oldNo: null, newNo: no }
  if (kind === "del") return { kind, text: `del ${no}`, oldNo: no, newNo: null }
  return { kind, text: `same ${no}`, oldNo: no, newNo: no }
}

type FileInput = {
  path?: string
  additions?: number
  deletions?: number
  lines?: DiffLine[]
}

function file(input: FileInput = {}): DiffFile {
  const path = input.path ?? "src/a.ts"
  return {
    path,
    oldPath: path,
    status: "modified",
    additions: input.additions ?? 1,
    deletions: input.deletions ?? 1,
    binary: false,
    hunks: [
      {
        header: "@@ -1,3 +1,3 @@",
        oldStart: 1,
        newStart: 1,
        lines: input.lines ?? [line("context", 1), line("del", 2), line("add", 2)],
      },
    ],
  }
}

function sized(path: string, size: number): DiffFile {
  const lines = Array.from({ length: size }, (_value, index) => line("add", index + 1))
  return file({ path, additions: size, deletions: 0, lines })
}

describe("fileSize", () => {
  test("counts only added and deleted lines", () => {
    expect(fileSize(file({ lines: [line("context", 1), line("del", 2), line("add", 2)] }))).toBe(2)
  })

  test("counts a larger hunk without context", () => {
    const lines = [line("del", 1), line("del", 2), line("add", 1), line("add", 2), line("add", 3)]
    expect(fileSize(file({ additions: 3, deletions: 2, lines }))).toBe(5)
  })

  test("a file with no hunks is zero", () => {
    const empty: DiffFile = { ...file(), hunks: [] }
    expect(fileSize(empty)).toBe(0)
  })
})

describe("reviewSize", () => {
  test("an empty diff is all zeros", () => {
    expect(reviewSize([])).toEqual({ files: 0, additions: 0, deletions: 0, loc: 0, changedLoc: 0 })
  })

  test("totals files, additions, deletions and both LOC counts", () => {
    const first = file({
      path: "src/a.ts",
      additions: 2,
      deletions: 1,
      lines: [line("context", 1), line("del", 2), line("add", 2), line("add", 3)],
    })
    const second = file({
      path: "src/b.ts",
      additions: 5,
      deletions: 0,
      lines: [line("context", 1), line("add", 1), line("add", 2), line("add", 3), line("add", 4), line("add", 5)],
    })

    expect(reviewSize([first, second])).toEqual({
      files: 2,
      additions: 7,
      deletions: 1,
      loc: 10,
      changedLoc: 8,
    })
  })

  test("totals equal the sum of the input", () => {
    const files = [sized("a", 10), sized("b", 4), file({ path: "c", additions: 2, deletions: 3 })]
    const size = reviewSize(files)
    expect(size.files).toBe(files.length)
    expect(size.additions).toBe(files.reduce((total, item) => total + item.additions, 0))
    expect(size.deletions).toBe(files.reduce((total, item) => total + item.deletions, 0))
    expect(size.changedLoc).toBe(files.reduce((total, item) => total + fileSize(item), 0))
  })
})

describe("elapsed", () => {
  test("is the difference in milliseconds", () => {
    expect(elapsed(1_000, 5_000)).toBe(4_000)
  })

  test("zero for the same instant", () => {
    expect(elapsed(7_000, 7_000)).toBe(0)
  })

  test("never negative when the clock goes back", () => {
    expect(elapsed(5_000, 4_000)).toBe(0)
  })
})

describe("inspectionRate", () => {
  test("is LOC per hour", () => {
    expect(inspectionRate(100, 3_600_000)).toBe(100)
    expect(inspectionRate(50, 30 * 60_000)).toBe(100)
  })

  test("is zero when no time has passed", () => {
    expect(inspectionRate(100, 0)).toBe(0)
    expect(inspectionRate(100, -1)).toBe(0)
  })

  test("is zero when nothing has been read", () => {
    expect(inspectionRate(0, 60_000)).toBe(0)
  })
})

describe("budgetState", () => {
  test("199 LOC is under and 200 is in the sweet spot", () => {
    expect(budgetState({ loc: 199, elapsedMs: 0 }).locVerdict).toBe("under")
    expect(budgetState({ loc: 200, elapsedMs: 0 }).locVerdict).toBe("sweet")
  })

  test("400 LOC stays sweet and 401 is over", () => {
    expect(budgetState({ loc: 400, elapsedMs: 0 }).locVerdict).toBe("sweet")
    expect(budgetState({ loc: 401, elapsedMs: 0 }).locVerdict).toBe("over")
  })

  test("59 minutes is fresh, 60 is tiring and 90 is stop", () => {
    expect(budgetState({ loc: 100, elapsedMs: 59 * 60_000 }).timeVerdict).toBe("fresh")
    expect(budgetState({ loc: 100, elapsedMs: 60 * 60_000 }).timeVerdict).toBe("tiring")
    expect(budgetState({ loc: 100, elapsedMs: 89 * 60_000 }).timeVerdict).toBe("tiring")
    expect(budgetState({ loc: 100, elapsedMs: 90 * 60_000 }).timeVerdict).toBe("stop")
  })

  test("defaults leave 300 LOC and 60 minutes of budget", () => {
    const state = budgetState({ loc: 120, elapsedMs: 30 * 60_000 })
    expect(state.remainingLoc).toBe(180)
    expect(state.remainingMinutes).toBe(30)
  })

  test("custom targets move the remaining budget", () => {
    const state = budgetState({ loc: 200, elapsedMs: 60 * 60_000, targetLoc: 500, targetMinutes: 120 })
    expect(state.remainingLoc).toBe(300)
    expect(state.remainingMinutes).toBe(60)
  })

  test("remaining values go negative when the budget is gone", () => {
    const state = budgetState({ loc: 401, elapsedMs: 91 * 60_000 })
    expect(state.remainingLoc).toBe(-101)
    expect(state.remainingMinutes).toBe(-31)
  })

  test("the message names each verdict", () => {
    expect(budgetState({ loc: 100, elapsedMs: 0 }).message).toContain("under the 200–400 LOC sweet spot")
    expect(budgetState({ loc: 100, elapsedMs: 0 }).message).toContain("just started")
    expect(budgetState({ loc: 300, elapsedMs: 60 * 60_000 }).message).toContain("in the 200–400 LOC sweet spot")
    expect(budgetState({ loc: 300, elapsedMs: 60 * 60_000 }).message).toContain("tiring at 60 min")
    expect(budgetState({ loc: 500, elapsedMs: 90 * 60_000 }).message).toContain("over the 400 LOC limit")
    expect(budgetState({ loc: 500, elapsedMs: 90 * 60_000 }).message).toContain("stop at 90 min")
  })
})

describe("chunkPlan", () => {
  test("an empty diff plans no chunks", () => {
    expect(chunkPlan([], 400)).toEqual([])
  })

  test("splits at file boundaries and preserves order", () => {
    const files = [sized("a", 150), sized("b", 150), sized("c", 150)]
    const chunks = chunkPlan(files, 300)
    expect(chunks).toHaveLength(2)
    expect(chunks.map((chunk) => chunk.files.map((item) => item.path))).toEqual([["a", "b"], ["c"]])
    expect(chunks.map((chunk) => chunk.loc)).toEqual([300, 150])
    expect(chunks.map((chunk) => chunk.index)).toEqual([0, 1])
  })

  test("a file bigger than the limit becomes one chunk and is never split", () => {
    const files = [sized("big", 500), sized("small", 100)]
    const chunks = chunkPlan(files, 300)
    expect(chunks).toHaveLength(2)
    expect(chunks[0].files.map((item) => item.path)).toEqual(["big"])
    expect(chunks[0].loc).toBe(500)
    expect(chunks[1].files.map((item) => item.path)).toEqual(["small"])
  })

  test("a file exactly on the limit closes the chunk", () => {
    const chunks = chunkPlan([sized("a", 200), sized("b", 200)], 400)
    expect(chunks).toHaveLength(1)
    expect(chunks[0].loc).toBe(400)
  })

  test("totals equal the input and no chunk is empty", () => {
    const files = [sized("a", 120), sized("b", 500), sized("c", 60), sized("d", 200)]
    const chunks = chunkPlan(files, 300)
    expect(chunks.flatMap((chunk) => chunk.files)).toEqual(files)
    expect(chunks.every((chunk) => chunk.files.length > 0)).toBe(true)
    expect(chunks.reduce((total, chunk) => total + chunk.loc, 0)).toBe(
      files.reduce((total, item) => total + fileSize(item), 0),
    )
  })

  test("zero-loc files join a chunk instead of creating empty ones", () => {
    const files = [sized("a", 0), sized("b", 0), sized("c", 100)]
    const chunks = chunkPlan(files, 300)
    expect(chunks).toHaveLength(1)
    expect(chunks[0].files.map((item) => item.path)).toEqual(["a", "b", "c"])
  })
})

describe("budget key", () => {
  test("t is free for the budget panel", () => {
    expect(actionFor("t")).toBeUndefined()
    expect(KEYMAP.flatMap((entry) => entry.keys)).not.toContain("t")
  })
})
