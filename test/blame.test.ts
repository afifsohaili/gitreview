import { afterAll, beforeEach, describe, expect, it } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { STATE_DIR_ENV } from "../src/state"
import {
  BLAME_TTL_MS,
  blameCacheKey,
  blameCachePath,
  blameGutter,
  blameRange,
  authorSummary,
  parseBlame,
  readBlameCache,
  writeBlameCache,
  type BlameEntry,
  type BlameRun,
} from "../src/blame"

const SHA_A = "0f1e2d3c4b5a69788796a5b4c3d2e1f009182736"
const SHA_B = "1234567890abcdef1234567890abcdef12345678"
const DAY_MS = 24 * 60 * 60 * 1000
const NOW = 1_700_000_000_000

type GroupInput = {
  sha: string
  author: string
  time: number
  summary: string
  filename?: string
  orig: number
  final: number
  count: number
  lines: string[]
  boundary?: boolean
}

function group(input: GroupInput): string {
  const sha = input.boundary ? `^${input.sha}` : input.sha
  return [
    `${sha} ${input.orig} ${input.final} ${input.count}`,
    `author ${input.author}`,
    `author-mail <someone@example.com>`,
    `author-time ${input.time}`,
    `author-tz +0000`,
    `committer ${input.author}`,
    `committer-mail <someone@example.com>`,
    `committer-time ${input.time}`,
    `committer-tz +0000`,
    `summary ${input.summary}`,
    `filename ${input.filename ?? "src/a.ts"}`,
    ...input.lines,
    "",
  ].join("\n")
}

const MULTI = `${group({
  sha: SHA_A,
  author: "Ada Lovelace",
  time: 1_699_000_000,
  summary: "Add the parser",
  orig: 1,
  final: 1,
  count: 2,
  lines: ["\tconst a = 1", "\tconst b = 2"],
})}${group({
  sha: SHA_B,
  author: "Zoë 陳大文",
  time: 1_699_500_000,
  summary: "Fix the parser",
  filename: "src/b.ts",
  orig: 1,
  final: 3,
  count: 1,
  lines: ["\tconst c = 3"],
})}`

const REPEATED = `${group({
  sha: SHA_A,
  author: "Ada Lovelace",
  time: 1_699_000_000,
  summary: "Add the parser",
  orig: 1,
  final: 1,
  count: 1,
  lines: ["\tone"],
})}${SHA_A} 2 2
\ttwo
${SHA_A} 3 3
\tthree
`

const BOUNDARY = group({
  sha: SHA_B,
  author: "Boundary Writer",
  time: 1_600_000_000,
  summary: "Root commit",
  filename: "src/old.ts",
  orig: 1,
  final: 1,
  count: 1,
  lines: ["\troot line"],
  boundary: true,
})

function entry(over: Partial<BlameEntry> = {}): BlameEntry {
  return {
    sha: SHA_A,
    author: "Ada Lovelace",
    time: NOW / 1000,
    summary: "Add the parser",
    ...over,
  }
}

function entries(lines: Record<number, Partial<BlameEntry>>): Map<number, BlameEntry> {
  return new Map(Object.entries(lines).map(([line, over]) => [Number(line), entry(over)]))
}

const tempDirs: string[] = []

function useTempStateDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gitreview-blame-"))
  tempDirs.push(dir)
  process.env[STATE_DIR_ENV] = dir
  return dir
}

beforeEach(() => {
  useTempStateDir()
})

afterAll(() => {
  delete process.env[STATE_DIR_ENV]
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true })
})

describe("parseBlame", () => {
  it("reads the sha, author, time and summary of a group", () => {
    const parsed = parseBlame(MULTI)
    expect(parsed.get(1)).toEqual({
      sha: SHA_A,
      author: "Ada Lovelace",
      time: 1_699_000_000,
      summary: "Add the parser",
    })
  })

  it("maps every result line of a multi-line group", () => {
    const parsed = parseBlame(MULTI)
    expect([...parsed.keys()]).toEqual([1, 2, 3])
    expect(parsed.get(2)?.sha).toBe(SHA_A)
    expect(parsed.get(3)?.sha).toBe(SHA_B)
    expect(parsed.get(3)?.author).toBe("Zoë 陳大文")
  })

  it("reuses metadata when a sha repeats with a short header", () => {
    const parsed = parseBlame(REPEATED)
    expect(parsed.size).toBe(3)
    expect(parsed.get(2)).toEqual(parsed.get(1))
    expect(parsed.get(3)?.summary).toBe("Add the parser")
  })

  it("strips the boundary caret but keeps the full sha", () => {
    const parsed = parseBlame(BOUNDARY)
    expect(parsed.get(1)?.sha).toBe(SHA_B)
    expect(parsed.get(1)?.author).toBe("Boundary Writer")
  })

  it("keeps an empty summary instead of dropping the line", () => {
    const parsed = parseBlame(`abcdef1 1 1 1\nauthor A\nauthor-time 10\nsummary \n\tsource\n`)
    expect(parsed.get(1)?.summary).toBe("")
    expect(parsed.get(1)?.author).toBe("A")
  })

  it("ignores blank and unknown porcelain lines", () => {
    const parsed = parseBlame(
      `${group({
        sha: SHA_A,
        author: "Ada",
        time: 1,
        summary: "S",
        orig: 1,
        final: 1,
        count: 1,
        lines: ["\tkeep"],
      })}previous ${SHA_B} src/a.ts\nboundary\n\n`,
    )
    expect(parsed.size).toBe(1)
    expect(parsed.get(1)?.sha).toBe(SHA_A)
  })

  it("returns an empty map for empty output", () => {
    expect(parseBlame("").size).toBe(0)
  })

  it("tolerates CRLF line endings", () => {
    const crlf = MULTI.replace(/\n/g, "\r\n")
    const parsed = parseBlame(crlf)
    expect(parsed.get(1)?.sha).toBe(SHA_A)
    expect(parsed.get(3)?.sha).toBe(SHA_B)
  })
})

describe("blameRange", () => {
  it("builds git blame --porcelain -L start,end -- path", async () => {
    const calls: string[][] = []
    const run: BlameRun = async (args, cwd) => {
      calls.push(args)
      expect(cwd).toBe("/repo")
      return MULTI
    }
    const result = await blameRange({ cwd: "/repo", path: "src/a.ts", start: 1, end: 3, run })
    expect(result.ok).toBe(true)
    expect(calls).toEqual([["blame", "--porcelain", "-L", "1,3", "--", "src/a.ts"]])
  })

  it("returns the parsed entries", async () => {
    const result = await blameRange({
      cwd: "/repo",
      path: "src/a.ts",
      start: 1,
      end: 3,
      run: async () => MULTI,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.entries.get(3)?.author).toBe("Zoë 陳大文")
  })

  it("maps a non-repository error to not-a-repo", async () => {
    const result = await blameRange({
      cwd: "/tmp/nope",
      path: "src/a.ts",
      start: 1,
      end: 3,
      run: async () => {
        throw new Error("git blame failed (exit 128): fatal: not a git repository (or any of the parent directories): .git")
      },
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe("not-a-repo")
    expect(result.message).toContain("/tmp/nope")
    expect(result.message).toContain("cd into the repository root")
  })

  it("maps a missing path error to no-such-file", async () => {
    const result = await blameRange({
      cwd: "/repo",
      path: "src/gone.ts",
      start: 1,
      end: 3,
      run: async () => {
        throw new Error("git blame failed (exit 128): fatal: no such path 'src/gone.ts' in HEAD")
      },
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe("no-such-file")
    expect(result.message).toContain("src/gone.ts")
    expect(result.message).toContain("check the path or untrack the file")
  })

  it("maps any other failure to git-failed and names the call", async () => {
    const result = await blameRange({
      cwd: "/repo",
      path: "src/a.ts",
      start: 10,
      end: 20,
      run: async () => {
        throw new Error("git blame failed (exit 128): fatal: file src/a.ts has only 7 lines")
      },
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe("git-failed")
    expect(result.message).toContain("git blame -L 10,20 -- src/a.ts")
    expect(result.message).toContain("pass a range inside the file and retry")
  })

  it("rejects an inverted range without calling git", async () => {
    let called = false
    const result = await blameRange({
      cwd: "/repo",
      path: "src/a.ts",
      start: 20,
      end: 10,
      run: async () => {
        called = true
        return ""
      },
    })
    expect(called).toBe(false)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe("git-failed")
    expect(result.message).toContain("invalid range 20,10")
  })

  it("rejects a non-positive start without calling git", async () => {
    let called = false
    const result = await blameRange({
      cwd: "/repo",
      path: "src/a.ts",
      start: 0,
      end: 3,
      run: async () => {
        called = true
        return ""
      },
    })
    expect(called).toBe(false)
    expect(result.ok).toBe(false)
  })
})

describe("blameGutter", () => {
  const options = { width: 7, maxAgeDays: 365, now: NOW }

  it("returns one cell per line and keeps the line numbers", () => {
    const cells = blameGutter(entries({ 1: {}, 3: {} }), 3, options)
    expect(cells.map((cell) => cell.line)).toEqual([1, 2, 3])
  })

  it("shows dots of the full width for lines with no blame", () => {
    const cells = blameGutter(entries({ 1: {} }), 3, options)
    expect(cells[1].text).toBe(".......")
    expect(cells[1].sha).toBeNull()
    expect(cells[1].age).toBeNull()
    expect(cells[1].author).toBeNull()
  })

  it("pads or truncates the short sha to the stable width", () => {
    const cells = blameGutter(entries({ 1: { sha: SHA_A } }), 1, { ...options, width: 4 })
    expect(cells[0].text).toBe("0f1e")
    expect(cells[0].text.length).toBe(4)
    const wide = blameGutter(entries({ 1: { sha: SHA_A } }), 1, { ...options, width: 10 })
    expect(wide[0].text).toBe("0f1e2d3c4b")
    const short = blameGutter(entries({ 1: { sha: "abc" } }), 1, options)
    expect(short[0].text).toBe("abc....")
  })

  it("buckets age into today, week, month and old", () => {
    const day = 24 * 60 * 60
    const ages = [0.5, 3, 14, 60].map((days) => NOW / 1000 - days * day)
    const map = new Map<number, BlameEntry>(
      ages.map((time, index) => [index + 1, entry({ time })]),
    )
    const cells = blameGutter(map, 4, options)
    expect(cells.map((cell) => cell.age)).toEqual(["today", "week", "month", "old"])
    expect(cells[0].ageDays).toBeCloseTo(0.5, 3)
  })

  it("treats a future timestamp as today", () => {
    const cells = blameGutter(entries({ 1: { time: NOW / 1000 + 3600 } }), 1, options)
    expect(cells[0].age).toBe("today")
    expect(cells[0].ageDays).toBe(0)
  })

  it("hides blame older than maxAgeDays but keeps the age", () => {
    const cells = blameGutter(entries({ 1: { time: NOW / 1000 - 400 * 86400 } }), 1, options)
    expect(cells[0].text).toBe(".......")
    expect(cells[0].sha).toBeNull()
    expect(cells[0].age).toBe("old")
    expect(cells[0].author).toBe("Ada Lovelace")
  })

  it("clamps a width below one and an empty line count", () => {
    const cells = blameGutter(entries({ 1: {} }), 1, { ...options, width: 0 })
    expect(cells[0].text.length).toBe(1)
    expect(blameGutter(entries({}), 0, options)).toEqual([])
  })
})

describe("authorSummary", () => {
  it("counts lines per author, busiest first", () => {
    const map = entries({
      1: { author: "Ada Lovelace" },
      2: { author: "Grace Hopper" },
      3: { author: "Ada Lovelace" },
      4: { author: "Ada Lovelace" },
    })
    const summary = authorSummary(map)
    expect(summary.authors).toEqual([
      { author: "Ada Lovelace", lines: 3, percent: 75 },
      { author: "Grace Hopper", lines: 1, percent: 25 },
    ])
  })

  it("breaks a tie by author name", () => {
    const map = entries({ 1: { author: "Zoe" }, 2: { author: "Ada" } })
    expect(authorSummary(map).authors.map((author) => author.author)).toEqual(["Ada", "Zoe"])
  })

  it("reports the oldest and newest entries", () => {
    const map = entries({ 1: { author: "Old", time: 100 }, 2: { author: "New", time: 900 } })
    const summary = authorSummary(map)
    expect(summary.oldest?.time).toBe(100)
    expect(summary.newest?.time).toBe(900)
    expect(summary.oldest?.author).toBe("Old")
  })

  it("returns an empty summary for no entries", () => {
    expect(authorSummary(new Map())).toEqual({ authors: [], oldest: null, newest: null })
  })
})

describe("blame cache", () => {
  it("builds a stable key over cwd, path and head", () => {
    const key = blameCacheKey("/repo", "src/a.ts", SHA_A)
    expect(key).toBe(blameCacheKey("/repo", "src/a.ts", SHA_A))
    expect(key).toMatch(/^[0-9a-f]{64}$/)
    expect(key).not.toBe(blameCacheKey("/repo", "src/b.ts", SHA_A))
    expect(key).not.toBe(blameCacheKey("/other", "src/a.ts", SHA_A))
    expect(key).not.toBe(blameCacheKey("/repo", "src/a.ts", SHA_B))
    expect(blameCacheKey("/repo", "src/a.ts", null)).not.toBe(key)
  })

  it("writes under the state dir and reads the entries back", async () => {
    const stateDir = process.env[STATE_DIR_ENV] as string
    const key = blameCacheKey("/repo", "src/a.ts", SHA_A)
    const written = entries({ 1: {}, 2: { author: "Zoë 陳大文", time: 1_699_500_000 } })
    const bytes = await writeBlameCache(key, written, { now: NOW })
    expect(bytes).toBeGreaterThan(0)
    expect(blameCachePath(key).startsWith(stateDir)).toBe(true)
    expect(fs.existsSync(blameCachePath(key))).toBe(true)

    const read = await readBlameCache(key, { now: NOW + 1000 })
    expect(read.hit).toBe(true)
    if (!read.hit) return
    expect(read.entries.size).toBe(2)
    expect(read.entries.get(2)).toEqual({
      sha: SHA_A,
      author: "Zoë 陳大文",
      time: 1_699_500_000,
      summary: "Add the parser",
    })
  })

  it("leaves no temp file behind after a write", async () => {
    const key = blameCacheKey("/repo", "src/a.ts", SHA_A)
    await writeBlameCache(key, entries({ 1: {} }), { now: NOW })
    const dir = path.dirname(blameCachePath(key))
    expect(fs.readdirSync(dir)).toEqual([`${key}.json`])
  })

  it("misses when the entry is absent", async () => {
    const read = await readBlameCache(blameCacheKey("/repo", "src/a.ts", SHA_A), { now: NOW })
    expect(read.hit).toBe(false)
    if (read.hit) return
    expect(read.reason).toBe("missing")
  })

  it("treats corrupt JSON as a miss and deletes the file", async () => {
    const key = blameCacheKey("/repo", "src/a.ts", SHA_A)
    const file = blameCachePath(key)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, "{ not json")
    const read = await readBlameCache(key, { now: NOW })
    expect(read.hit).toBe(false)
    if (read.hit) return
    expect(read.reason).toBe("corrupt")
    expect(fs.existsSync(file)).toBe(false)
  })

  it("rejects an entry written by another version", async () => {
    const key = blameCacheKey("/repo", "src/a.ts", SHA_A)
    const file = blameCachePath(key)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify({ version: 99, key, createdAt: NOW, entries: [] }))
    const read = await readBlameCache(key, { now: NOW })
    expect(read.hit).toBe(false)
    if (read.hit) return
    expect(read.reason).toBe("version")
  })

  it("expires an entry after one day", async () => {
    const key = blameCacheKey("/repo", "src/a.ts", SHA_A)
    await writeBlameCache(key, entries({ 1: {} }), { now: NOW })
    const fresh = await readBlameCache(key, { now: NOW + BLAME_TTL_MS - 1 })
    expect(fresh.hit).toBe(true)
    const stale = await readBlameCache(key, { now: NOW + BLAME_TTL_MS + 1 })
    expect(stale.hit).toBe(false)
    if (stale.hit) return
    expect(stale.reason).toBe("expired")
    expect(fs.existsSync(blameCachePath(key))).toBe(false)
  })
})
