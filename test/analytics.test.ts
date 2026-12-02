import { afterAll, beforeEach, describe, expect, it } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {
  ANALYTICS_HISTORY_LIMIT,
  analyticsPath,
  appendSample,
  clearHistory,
  compareSessions,
  formatDuration,
  formatRate,
  mostCommented,
  readHistory,
  sampleFrom,
  slowestFiles,
  summarize,
  type ReviewFileSample,
  type ReviewSample,
} from "../src/review/analytics"

const dirs: string[] = []

function useTempStateDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gitreview-analytics-"))
  dirs.push(dir)
  process.env.GITREVIEW_STATE_DIR = dir
  return dir
}

beforeEach(() => {
  useTempStateDir()
})

afterAll(() => {
  delete process.env.GITREVIEW_STATE_DIR
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true })
})

function fileSample(over: Partial<ReviewFileSample> = {}): ReviewFileSample {
  return { path: "src/a.ts", loc: 10, ms: 1_000, comments: 0, ...over }
}

function makeSample(over: Partial<ReviewSample> = {}): ReviewSample {
  const files = over.files ?? [fileSample()]
  return {
    startedAt: 1_700_000_000_000,
    endedAt: 1_700_000_060_000,
    base: "main",
    files,
    totalLoc: files.reduce((total, file) => total + file.loc, 0),
    comments: files.reduce((total, file) => total + file.comments, 0),
    ...over,
  }
}

describe("sampleFrom", () => {
  it("builds a deterministic sample from files, timings and comments", () => {
    const input = {
      startedAt: 1_000,
      endedAt: 61_000,
      base: "origin/main",
      files: [
        { path: "src/a.ts", loc: 10 },
        { path: "src/b.ts", loc: 5 },
      ],
      fileMs: { "src/a.ts": 2_000 },
      comments: { "src/a.ts": 2 },
    }

    const sample = sampleFrom(input)

    expect(sample.startedAt).toBe(1_000)
    expect(sample.endedAt).toBe(61_000)
    expect(sample.base).toBe("origin/main")
    expect(sample.files).toEqual([
      { path: "src/a.ts", loc: 10, ms: 2_000, comments: 2 },
      { path: "src/b.ts", loc: 5, ms: 0, comments: 0 },
    ])
    expect(sample.totalLoc).toBe(15)
    expect(sample.comments).toBe(2)
    expect(sampleFrom(input)).toEqual(sample)
  })

  it("turns missing timings into 0 and never NaN", () => {
    const sample = sampleFrom({
      startedAt: 0,
      endedAt: 0,
      base: "main",
      files: [{ path: "a", loc: 1 }],
    })
    expect(sample.files[0].ms).toBe(0)
    expect(sample.files[0].comments).toBe(0)
    expect(Number.isNaN(sample.files[0].ms)).toBe(false)
  })

  it("clamps non-finite and negative timings, LOC and comments to 0", () => {
    const sample = sampleFrom({
      startedAt: Number.NaN,
      endedAt: -5,
      base: "main",
      files: [
        { path: "a", loc: Number.NaN },
        { path: "b", loc: -3 },
      ],
      fileMs: { a: -1, b: Number.POSITIVE_INFINITY },
      comments: { a: Number.NaN, b: -2 },
    })
    expect(sample.startedAt).toBe(0)
    expect(sample.endedAt).toBe(0)
    expect(sample.files.map((file) => file.loc)).toEqual([0, 0])
    expect(sample.files.map((file) => file.ms)).toEqual([0, 0])
    expect(sample.files.map((file) => file.comments)).toEqual([0, 0])
    expect(sample.totalLoc).toBe(0)
    expect(sample.comments).toBe(0)
  })

  it("builds an empty sample without NaN totals", () => {
    const sample = sampleFrom({ startedAt: 1, endedAt: 2, base: "main", files: [] })
    expect(sample.files).toEqual([])
    expect(sample.totalLoc).toBe(0)
    expect(sample.comments).toBe(0)
  })
})

describe("summarize", () => {
  const fixture = [
    makeSample({
      startedAt: 0,
      endedAt: 3_600_000,
      files: [
        fileSample({ path: "src/a.ts", loc: 60, ms: 2_000_000, comments: 3 }),
        fileSample({ path: "src/b.ts", loc: 40, ms: 1_000_000, comments: 2 }),
      ],
    }),
    makeSample({
      startedAt: 10,
      endedAt: 1_800_010,
      files: [fileSample({ path: "src/c.ts", loc: 50, ms: 1_800_000, comments: 1 })],
    }),
  ]

  it("computes review count, LOC, time and rates on a known fixture", () => {
    const summary = summarize(fixture)
    expect(summary.reviews).toBe(2)
    expect(summary.totalLoc).toBe(150)
    expect(summary.totalMs).toBe(5_400_000)
    expect(summary.locPerHour).toBe(100)
    expect(summary.commentsPerHour).toBe(4)
    expect(summary.filesPerReview).toBe(1.5)
  })

  it("takes the mean of the two middle durations for an even count", () => {
    expect(summarize(fixture).medianReviewMs).toBe(2_700_000)
  })

  it("takes the middle duration for an odd count", () => {
    const odd = [...fixture, makeSample({ startedAt: 0, endedAt: 600_000 })]
    expect(summarize(odd).medianReviewMs).toBe(1_800_000)
  })

  it("returns zeros, not NaN or Infinity, for an empty history", () => {
    const summary = summarize([])
    expect(summary).toEqual({
      reviews: 0,
      totalLoc: 0,
      totalMs: 0,
      locPerHour: 0,
      commentsPerHour: 0,
      medianReviewMs: 0,
      filesPerReview: 0,
    })
    for (const value of Object.values(summary)) expect(Number.isFinite(value)).toBe(true)
  })

  it("guards division by zero when the review had no elapsed time", () => {
    const summary = summarize([makeSample({ startedAt: 5_000, endedAt: 5_000 })])
    expect(summary.totalMs).toBe(0)
    expect(summary.locPerHour).toBe(0)
    expect(summary.commentsPerHour).toBe(0)
  })

  it("clamps a negative duration to zero", () => {
    const summary = summarize([makeSample({ startedAt: 9_000, endedAt: 1_000 })])
    expect(summary.totalMs).toBe(0)
    expect(summary.medianReviewMs).toBe(0)
  })
})

describe("compareSessions", () => {
  const slower = makeSample({
    startedAt: 0,
    endedAt: 3_600_000,
    files: [fileSample({ path: "a", loc: 100 })],
  })
  const faster = makeSample({
    startedAt: 0,
    endedAt: 1_800_000,
    files: [fileSample({ path: "a", loc: 100 })],
  })

  it("marks a shorter run with a higher rate as faster", () => {
    const comparison = compareSessions(slower, faster)
    expect(comparison.ms.before).toBe(3_600_000)
    expect(comparison.ms.after).toBe(1_800_000)
    expect(comparison.ms.delta).toBe(-1_800_000)
    expect(comparison.ms.percent).toBe(-50)
    expect(comparison.ms.direction).toBe("faster")
    expect(comparison.locPerHour.before).toBe(100)
    expect(comparison.locPerHour.after).toBe(200)
    expect(comparison.locPerHour.delta).toBe(100)
    expect(comparison.locPerHour.percent).toBe(100)
    expect(comparison.locPerHour.direction).toBe("faster")
  })

  it("marks a longer run with a lower rate as slower", () => {
    const comparison = compareSessions(faster, slower)
    expect(comparison.ms.direction).toBe("slower")
    expect(comparison.ms.percent).toBe(100)
    expect(comparison.locPerHour.direction).toBe("slower")
    expect(comparison.locPerHour.percent).toBe(-50)
  })

  it("marks identical sessions as same with a zero delta", () => {
    const comparison = compareSessions(slower, slower)
    expect(comparison.ms.direction).toBe("same")
    expect(comparison.ms.delta).toBe(0)
    expect(comparison.ms.percent).toBe(0)
    expect(comparison.locPerHour.direction).toBe("same")
    expect(comparison.locPerHour.delta).toBe(0)
  })

  it("guards a zero baseline instead of dividing by zero", () => {
    const empty = makeSample({ startedAt: 0, endedAt: 0, files: [] })
    const comparison = compareSessions(empty, faster)
    expect(comparison.ms.percent).toBeNull()
    expect(comparison.ms.direction).toBe("slower")
    expect(comparison.locPerHour.percent).toBeNull()
    expect(comparison.locPerHour.direction).toBe("faster")
  })
})

describe("slowestFiles", () => {
  const samples = [
    makeSample({
      files: [
        fileSample({ path: "a", ms: 100, loc: 10, comments: 1 }),
        fileSample({ path: "b", ms: 50, loc: 5, comments: 0 }),
      ],
    }),
    makeSample({
      files: [
        fileSample({ path: "a", ms: 200, loc: 20, comments: 2 }),
        fileSample({ path: "c", ms: 50, loc: 5, comments: 3 }),
        fileSample({ path: "d", ms: 50, loc: 5, comments: 0 }),
      ],
    }),
  ]

  it("ranks files by total time across reviews and sums LOC and comments", () => {
    const ranked = slowestFiles(samples, 3)
    expect(ranked.map((file) => file.path)).toEqual(["a", "b", "c"])
    expect(ranked[0]).toEqual({ path: "a", ms: 300, loc: 30, comments: 3 })
  })

  it("keeps first-seen order for equal times", () => {
    expect(slowestFiles(samples, 10).map((file) => file.path)).toEqual(["a", "b", "c", "d"])
  })

  it("returns nothing for a zero or negative limit and handles an empty history", () => {
    expect(slowestFiles(samples, 0)).toEqual([])
    expect(slowestFiles(samples, -2)).toEqual([])
    expect(slowestFiles([], 5)).toEqual([])
  })
})

describe("mostCommented", () => {
  const samples = [
    makeSample({
      files: [
        fileSample({ path: "x", comments: 2 }),
        fileSample({ path: "y", comments: 0 }),
      ],
    }),
    makeSample({
      files: [
        fileSample({ path: "x", comments: 1 }),
        fileSample({ path: "z", comments: 3 }),
      ],
    }),
  ]

  it("ranks files by comment count across reviews", () => {
    const ranked = mostCommented(samples, 2)
    expect(ranked.map((file) => file.path)).toEqual(["x", "z"])
    expect(ranked[0].comments).toBe(3)
  })

  it("keeps first-seen order for equal counts", () => {
    expect(mostCommented(samples, 10).map((file) => file.path)).toEqual(["x", "z", "y"])
  })

  it("returns nothing for a zero limit", () => {
    expect(mostCommented(samples, 0)).toEqual([])
  })
})

describe("analyticsPath", () => {
  it("lives in GITREVIEW_STATE_DIR", () => {
    const dir = useTempStateDir()
    expect(analyticsPath()).toBe(path.join(dir, "analytics.json"))
  })

  it("follows a change to the state directory", () => {
    const first = useTempStateDir()
    expect(path.dirname(analyticsPath())).toBe(first)
    const second = useTempStateDir()
    expect(path.dirname(analyticsPath())).toBe(second)
  })
})

describe("history persistence", () => {
  it("appends and reads samples back in order", async () => {
    const older = makeSample({ base: "one", endedAt: 2_000 })
    const newer = makeSample({ base: "two", endedAt: 4_000 })
    await appendSample(older)
    await appendSample(newer)

    const history = readHistory()
    expect(history.samples).toEqual([older, newer])
    expect(history.skipped).toBe(0)
  })

  it("reads only the most recent samples when given a limit", async () => {
    for (const base of ["a", "b", "c"]) await appendSample(makeSample({ base }))
    expect(readHistory(2).samples.map((sample) => sample.base)).toEqual(["b", "c"])
    expect(readHistory().samples.map((sample) => sample.base)).toEqual(["a", "b", "c"])
  })

  it("returns an empty history when no file exists", () => {
    expect(readHistory()).toEqual({ samples: [], skipped: 0 })
  })

  it("skips a corrupt line, keeps the good ones and counts the skip", () => {
    const lines = [makeSample({ base: "good-one" }), makeSample({ base: "good-two" })]
    fs.writeFileSync(
      analyticsPath(),
      `${JSON.stringify(lines[0])}\nnot json at all\n${JSON.stringify(lines[1])}\n`,
    )

    const history = readHistory()
    expect(history.samples.map((sample) => sample.base)).toEqual(["good-one", "good-two"])
    expect(history.skipped).toBe(1)
  })

  it("skips a well-formed JSON line that is not a sample", () => {
    fs.writeFileSync(analyticsPath(), `${JSON.stringify({ hello: "world" })}\n`)
    expect(readHistory()).toEqual({ samples: [], skipped: 1 })
  })

  it(`caps the file at ${ANALYTICS_HISTORY_LIMIT} samples, dropping the oldest`, async () => {
    for (let index = 0; index < ANALYTICS_HISTORY_LIMIT + 1; index++) {
      await appendSample(makeSample({ base: `base-${index}`, startedAt: index, endedAt: index + 1 }))
    }
    const history = readHistory()
    expect(history.samples).toHaveLength(ANALYTICS_HISTORY_LIMIT)
    expect(history.samples[0].base).toBe("base-1")
    expect(history.samples.at(-1)?.base).toBe(`base-${ANALYTICS_HISTORY_LIMIT}`)
  })

  it("clears the history and tolerates a missing file", async () => {
    await appendSample(makeSample())
    expect(readHistory().samples).toHaveLength(1)
    await clearHistory()
    expect(readHistory().samples).toEqual([])
    await clearHistory()
  })

  it("normalizes a hand-built sample so a bad number never reaches disk", async () => {
    await appendSample(
      makeSample({
        files: [fileSample({ path: "a", loc: Number.NaN, ms: -4, comments: Number.NaN })],
      }),
    )
    const [stored] = readHistory().samples
    expect(stored.files[0]).toEqual({ path: "a", loc: 0, ms: 0, comments: 0 })
    expect(stored.totalLoc).toBe(0)
  })
})

describe("formatDuration", () => {
  it("formats sub-minute durations in seconds", () => {
    expect(formatDuration(0)).toBe("0s")
    expect(formatDuration(1_000)).toBe("1s")
    expect(formatDuration(59_999)).toBe("59s")
  })

  it("formats minutes with a padded second", () => {
    expect(formatDuration(60_000)).toBe("1m 00s")
    expect(formatDuration(65_000)).toBe("1m 05s")
    expect(formatDuration(3_599_999)).toBe("59m 59s")
  })

  it("formats hours with a padded minute", () => {
    expect(formatDuration(3_600_000)).toBe("1h 00m")
    expect(formatDuration(7_380_000)).toBe("2h 03m")
    expect(formatDuration(86_400_000)).toBe("24h 00m")
  })

  it("treats negative and non-finite values as zero", () => {
    expect(formatDuration(-1)).toBe("0s")
    expect(formatDuration(Number.NaN)).toBe("0s")
    expect(formatDuration(Number.POSITIVE_INFINITY)).toBe("0s")
  })
})

describe("formatRate", () => {
  it("groups thousands with a comma", () => {
    expect(formatRate(1_234)).toBe("1,234 LOC/h")
    expect(formatRate(1_000_000)).toBe("1,000,000 LOC/h")
    expect(formatRate(999)).toBe("999 LOC/h")
  })

  it("rounds to a whole number", () => {
    expect(formatRate(1_233.6)).toBe("1,234 LOC/h")
    expect(formatRate(42.4)).toBe("42 LOC/h")
  })

  it("never prints a negative or non-finite rate", () => {
    expect(formatRate(0)).toBe("0 LOC/h")
    expect(formatRate(-50)).toBe("0 LOC/h")
    expect(formatRate(Number.NaN)).toBe("0 LOC/h")
    expect(formatRate(Number.POSITIVE_INFINITY)).toBe("0 LOC/h")
  })
})
