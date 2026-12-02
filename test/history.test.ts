import { describe, expect, it } from "bun:test"
import {
  HISTORY_LIMIT,
  formatAge,
  historySummary,
  parseFileLog,
  parseLog,
  readFileHistory,
  type HistoryRun,
  type LogCommit,
} from "../src/history"

const SHA_A = "1111111111111111111111111111111111111111"
const SHA_B = "2222222222222222222222222222222222222222"
const SHA_C = "3333333333333333333333333333333333333333"

type LogInput = {
  sha: string
  author: string
  time: number
  subject: string
  files: { additions: string; deletions: string; path: string }[]
}

function logBlock(input: LogInput): string {
  const header = [input.sha, input.author, String(input.time), input.subject].join("\0")
  const stats = input.files.map((file) => `${file.additions}\t${file.deletions}\t${file.path}`)
  return `${header}\n\n${stats.join("\n")}\n`
}

const LOG = `${logBlock({
  sha: SHA_B,
  author: "Zoë 陳大文",
  time: 1_700_000_500,
  subject: "Fix the parser",
  files: [
    { additions: "12", deletions: "3", path: "src/parse.ts" },
    { additions: "-", deletions: "-", path: "assets/logo.png" },
  ],
})}${logBlock({
  sha: SHA_A,
  author: "Ada Lovelace",
  time: 1_700_000_000,
  subject: "Add the parser",
  files: [{ additions: "40", deletions: "0", path: "src/parse.ts" }],
})}`

function patchBlock(input: {
  sha: string
  author: string
  date: string
  subject: string
  path: string
  line: string
}): string {
  return [
    `commit ${input.sha}`,
    `Author: ${input.author} <${input.author.split(" ")[0]?.toLowerCase()}@example.com>`,
    `Date:   ${input.date}`,
    "",
    `    ${input.subject}`,
    "",
    `diff --git a/${input.path} b/${input.path}`,
    "index 1111111..2222222 100644",
    `--- a/${input.path}`,
    `+++ b/${input.path}`,
    "@@ -1,2 +1,3 @@",
    " const a = 1",
    "-const b = 2",
    "+const b = 3",
    `+${input.line}`,
    "",
  ].join("\n")
}

const CLASSIC = `${patchBlock({
  sha: SHA_A,
  author: "Ada Lovelace",
  date: "Mon Dec 1 10:00:00 2025 +0800",
  subject: "Add the parser",
  path: "src/parse.ts",
  line: "const c = 4",
})}${patchBlock({
  sha: SHA_B,
  author: "Zoë 陳大文",
  date: "Tue Dec 2 11:30:00 2025 +0800",
  subject: "Fix the parser",
  path: "src/parse.ts",
  line: "const c = 5",
})}`

function nulBlock(input: {
  sha: string
  author: string
  time: number
  subject: string
  body: string[]
}): string {
  return [[input.sha, input.author, String(input.time), input.subject].join("\0"), "", ...input.body, ""].join("\n")
}

const NUL_NEW = nulBlock({
  sha: SHA_B,
  author: "Zoë 陳大文",
  time: 1_700_000_500,
  subject: "Fix the parser",
  body: [
    "diff --git a/src/parse.ts b/src/parse.ts",
    "index 1111111..2222222 100644",
    "--- a/src/parse.ts",
    "+++ b/src/parse.ts",
    "@@ -1,1 +1,2 @@",
    " const a = 1",
    "+const b = 2",
  ],
})

const NUL_OLD = nulBlock({
  sha: SHA_A,
  author: "Ada Lovelace",
  time: 1_700_000_000,
  subject: "Add the parser",
  body: [
    "diff --git a/src/parse.ts b/src/parse.ts",
    "index 0000000..1111111 100644",
    "--- /dev/null",
    "+++ b/src/parse.ts",
    "@@ -0,0 +1,1 @@",
    "+const a = 1",
  ],
})

const NUL_PATCH = `${NUL_NEW}${NUL_OLD}`

describe("parseLog", () => {
  it("reads the sha, author, time, subject and numstat of every commit", () => {
    const commits = parseLog(LOG)
    expect(commits).toHaveLength(2)
    expect(commits[0]).toEqual({
      sha: SHA_B,
      author: "Zoë 陳大文",
      time: 1_700_000_500,
      subject: "Fix the parser",
      files: [
        { path: "src/parse.ts", additions: 12, deletions: 3 },
        { path: "assets/logo.png", additions: 0, deletions: 0 },
      ],
    })
  })

  it("keeps git order and reads the older commit", () => {
    const commits = parseLog(LOG)
    expect(commits[1]?.sha).toBe(SHA_A)
    expect(commits[1]?.files).toEqual([{ path: "src/parse.ts", additions: 40, deletions: 0 }])
  })

  it("returns no commits for empty output", () => {
    expect(parseLog("")).toEqual([])
    expect(parseLog("\n\n")).toEqual([])
  })

  it("ignores lines that are not a commit header", () => {
    const commits = parseLog(`not a header\n12\t3\tsrc/a.ts\n`)
    expect(commits).toEqual([])
  })
})

describe("parseFileLog", () => {
  it("reads a commit header and its parsed patch", () => {
    const commits = parseFileLog(CLASSIC)
    expect(commits).toHaveLength(2)
    expect(commits[0]?.sha).toBe(SHA_A)
    expect(commits[0]?.author).toBe("Ada Lovelace")
    expect(commits[0]?.subject).toBe("Add the parser")
    expect(commits[0]?.time).toBe(Math.floor(Date.parse("Mon Dec 1 10:00:00 2025 +0800") / 1000))
    expect(commits[0]?.patch).toHaveLength(1)
    expect(commits[0]?.patch[0]?.path).toBe("src/parse.ts")
    expect(commits[0]?.patch[0]?.additions).toBe(2)
    expect(commits[0]?.patch[0]?.deletions).toBe(1)
  })

  it("reads the NUL header that readFileHistory asks git for", () => {
    const commits = parseFileLog(NUL_PATCH)
    expect(commits.map((commit) => commit.sha)).toEqual([SHA_B, SHA_A])
    expect(commits[0]?.author).toBe("Zoë 陳大文")
    expect(commits[0]?.time).toBe(1_700_000_500)
    expect(commits[1]?.patch[0]?.status).toBe("added")
  })

  it("returns no commits for empty output", () => {
    expect(parseFileLog("")).toEqual([])
    expect(parseFileLog("\n\n")).toEqual([])
  })

  it("keeps a merge commit with no patch for the path", () => {
    const merge = [
      `commit ${SHA_C}`,
      "Author: Merge Bot <bot@example.com>",
      "Date:   Wed Dec 3 12:00:00 2025 +0800",
      "",
      "    Merge branch main",
      "",
    ].join("\n")
    const commits = parseFileLog(merge)
    expect(commits).toHaveLength(1)
    expect(commits[0]?.subject).toBe("Merge branch main")
    expect(commits[0]?.patch).toEqual([])
  })
})

function stubRun(output: string): { run: HistoryRun; calls: string[][] } {
  const calls: string[][] = []
  const run: HistoryRun = async (args) => {
    calls.push(args)
    return output
  }
  return { run, calls }
}

describe("readFileHistory", () => {
  it("asks git for the file log with the limit and parses the patches", async () => {
    const { run, calls } = stubRun(NUL_PATCH)
    const read = await readFileHistory({ cwd: "/repo", path: "src/parse.ts", limit: 3, run })
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(calls).toHaveLength(1)
    expect(calls[0]).toContain("--follow")
    expect(calls[0]).toContain("-n")
    expect(calls[0]?.slice(calls[0].indexOf("-n"), calls[0].indexOf("-n") + 2)).toEqual(["-n", "3"])
    expect(calls[0]?.slice(-2)).toEqual(["--", "src/parse.ts"])
    expect(read.commits).toHaveLength(2)
    expect(read.commits[0]?.sha).toBe(SHA_B)
  })

  it("returns newest first even when git prints them out of order", async () => {
    const { run } = stubRun(`${NUL_OLD}${NUL_NEW}`)
    const read = await readFileHistory({ cwd: "/repo", path: "src/parse.ts", run })
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.commits.map((commit) => commit.sha)).toEqual([SHA_B, SHA_A])
  })

  it("keeps only the newest commits up to the limit", async () => {
    const { run } = stubRun(NUL_PATCH)
    const read = await readFileHistory({ cwd: "/repo", path: "src/parse.ts", limit: 1, run })
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.commits).toHaveLength(1)
    expect(read.commits[0]?.sha).toBe(SHA_B)
  })

  it("defaults the limit and never asks for fewer than one commit", async () => {
    const { run, calls } = stubRun("")
    const read = await readFileHistory({ cwd: "/repo", path: "src/a.ts", limit: 0, run })
    expect(read.ok).toBe(true)
    expect(calls[0]?.slice(calls[0].indexOf("-n"), calls[0].indexOf("-n") + 2)).toEqual(["-n", "1"])
    const fallback = stubRun("")
    await readFileHistory({ cwd: "/repo", path: "src/a.ts", run: fallback.run })
    expect(fallback.calls[0]).toContain(String(HISTORY_LIMIT))
  })

  it("returns ok with no commits when git has no history for the path", async () => {
    const { run } = stubRun("")
    const read = await readFileHistory({ cwd: "/repo", path: "src/never.ts", run })
    expect(read).toEqual({ ok: true, commits: [] })
  })

  it("reports a missing file as a typed failure that names the path", async () => {
    const run: HistoryRun = async () => {
      throw new Error("fatal: no such path 'src/gone.ts' in HEAD")
    }
    const read = await readFileHistory({ cwd: "/repo", path: "src/gone.ts", run })
    expect(read.ok).toBe(false)
    if (read.ok) return
    expect(read.code).toBe("no-such-file")
    expect(read.message).toContain("src/gone.ts")
    expect(read.message).toContain("/repo")
    expect(read.message).toContain("git log")
  })

  it("reports a repository failure and a generic failure as typed errors", async () => {
    const outside: HistoryRun = async () => {
      throw new Error("fatal: not a git repository (or any of the parent directories): .git")
    }
    const notRepo = await readFileHistory({ cwd: "/tmp", path: "a.ts", run: outside })
    expect(notRepo.ok).toBe(false)
    if (!notRepo.ok) expect(notRepo.code).toBe("not-a-repo")

    const broken: HistoryRun = async () => {
      throw new Error("fatal: bad object HEAD")
    }
    const failed = await readFileHistory({ cwd: "/repo", path: "a.ts", run: broken })
    expect(failed.ok).toBe(false)
    if (!failed.ok) {
      expect(failed.code).toBe("git-failed")
      expect(failed.message).toContain("bad object HEAD")
    }
  })

  it("refuses an empty path without calling git", async () => {
    const { run, calls } = stubRun(NUL_PATCH)
    const read = await readFileHistory({ cwd: "/repo", path: "  ", run })
    expect(read.ok).toBe(false)
    if (!read.ok) expect(read.message).toContain("empty path")
    expect(calls).toEqual([])
  })
})

describe("historySummary", () => {
  const commits: LogCommit[] = parseLog(LOG)

  it("counts commits, ranks authors and names the oldest and newest", () => {
    const summary = historySummary(commits)
    expect(summary.commits).toBe(2)
    expect(summary.authors).toEqual([
      { author: "Ada Lovelace", commits: 1 },
      { author: "Zoë 陳大文", commits: 1 },
    ])
    expect(summary.oldest?.sha).toBe(SHA_A)
    expect(summary.newest?.sha).toBe(SHA_B)
  })

  it("groups repeated authors busiest first", () => {
    const repeated = [...commits, { ...commits[0]!, sha: SHA_C }]
    const summary = historySummary(repeated)
    expect(summary.authors[0]).toEqual({ author: "Zoë 陳大文", commits: 2 })
  })

  it("returns an empty summary for no commits", () => {
    expect(historySummary([])).toEqual({ commits: 0, authors: [], oldest: null, newest: null })
  })
})

describe("formatAge", () => {
  const now = 1_700_000_000_000
  const day = 24 * 60 * 60

  it("reads in days, weeks, months and years", () => {
    expect(formatAge(now / 1000, now)).toBe("today")
    expect(formatAge(now / 1000 - 1 * day, now)).toBe("1d")
    expect(formatAge(now / 1000 - 10 * day, now)).toBe("1w")
    expect(formatAge(now / 1000 - 60 * day, now)).toBe("2mo")
    expect(formatAge(now / 1000 - 400 * day, now)).toBe("1y")
  })

  it("never reads a future commit as negative", () => {
    expect(formatAge(now / 1000 + 9 * day, now)).toBe("today")
  })
})
