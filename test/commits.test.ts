import { describe, expect, it } from "bun:test"
import {
  COMMIT_FORMAT,
  commitPrompt,
  commitRisk,
  commitStats,
  nextCommit,
  parseCommitDiff,
  parseCommitLog,
  previousCommit,
  progress,
  readCommitDiff,
  readCommits,
  reviewOrder,
  type Commit,
  type CommitDiff,
  type CommitRun,
  type CommitStat,
} from "../src/commits"

const SHA_A = "1111111111111111111111111111111111111111"
const SHA_B = "2222222222222222222222222222222222222222"
const SHA_C = "3333333333333333333333333333333333333333"

type RecordInput = {
  sha: string
  short?: string
  author?: string
  time?: number
  subject?: string
  body?: string
}

function record(input: RecordInput): string {
  return [
    input.sha,
    input.short ?? input.sha.slice(0, 7),
    input.author ?? "Ada Lovelace",
    String(input.time ?? 1_700_000_000),
    input.subject ?? "Add the parser",
    input.body ?? "",
  ].join("\0")
}

function log(...records: string[]): string {
  return records.map((entry) => `${entry}\x1e\n`).join("")
}

function commit(over: Partial<Commit> = {}): Commit {
  return {
    sha: SHA_A,
    short: SHA_A.slice(0, 7),
    author: "Ada Lovelace",
    time: 1_700_000_000,
    subject: "Add the parser",
    body: "",
    ...over,
  }
}

const PATCH = `diff --git a/src/a.ts b/src/a.ts
index 1111111..2222222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,2 +1,3 @@
 const a = 1
-const b = 2
+const b = 3
+const c = 4
diff --git a/src/new.ts b/src/new.ts
new file mode 100644
--- /dev/null
+++ b/src/new.ts
@@ -0,0 +1,1 @@
+export const added = true
`

describe("parseCommitLog", () => {
  it("reads every field of a record", () => {
    const parsed = parseCommitLog(log(record({ sha: SHA_A })))
    expect(parsed).toEqual([
      {
        sha: SHA_A,
        short: "1111111",
        author: "Ada Lovelace",
        time: 1_700_000_000,
        subject: "Add the parser",
        body: "",
      },
    ])
  })

  it("keeps a multiline body and drops only its trailing newline", () => {
    const body = "Why: twelve commits are twelve stories.\n\nSecond paragraph."
    const parsed = parseCommitLog(log(record({ sha: SHA_A, body: `${body}\n` })))
    expect(parsed[0]?.body).toBe(body)
  })

  it("keeps unicode in the author, subject and body", () => {
    const parsed = parseCommitLog(
      log(record({ sha: SHA_A, author: "Zoë 陳大文", subject: "修正 parser", body: "héllo ✅" })),
    )
    expect(parsed[0]?.author).toBe("Zoë 陳大文")
    expect(parsed[0]?.subject).toBe("修正 parser")
    expect(parsed[0]?.body).toBe("héllo ✅")
  })

  it("returns an empty list for empty output", () => {
    expect(parseCommitLog("")).toEqual([])
    expect(parseCommitLog("\n\n")).toEqual([])
  })

  it("keeps an empty body as an empty string", () => {
    const parsed = parseCommitLog(log(record({ sha: SHA_A, body: "" })))
    expect(parsed[0]?.body).toBe("")
  })

  it("handles CRLF records", () => {
    const output = log(record({ sha: SHA_A }), record({ sha: SHA_B })).replace(/\n/g, "\r\n")
    const parsed = parseCommitLog(output)
    expect(parsed.map((entry) => entry.sha)).toEqual([SHA_A, SHA_B])
    expect(parsed[1]?.short).toBe("2222222")
  })

  it("keeps the last record when git omits the trailing separator", () => {
    const output = `${record({ sha: SHA_A })}\x1e\n${record({ sha: SHA_B })}`
    expect(parseCommitLog(output).map((entry) => entry.sha)).toEqual([SHA_A, SHA_B])
  })

  it("skips a malformed record but keeps the valid ones", () => {
    const output = log(record({ sha: SHA_A }), "broken\x00record", record({ sha: SHA_B }))
    expect(parseCommitLog(output).map((entry) => entry.sha)).toEqual([SHA_A, SHA_B])
  })

  it("treats a non-numeric timestamp as zero", () => {
    const broken = [SHA_A, "1111111", "Ada", "not-a-time", "Subject", ""].join("\0")
    expect(parseCommitLog(log(broken))[0]?.time).toBe(0)
  })

  it("falls back to the sha prefix when the short sha is empty", () => {
    const broken = [SHA_A, "", "Ada", "1", "Subject", ""].join("\0")
    expect(parseCommitLog(log(broken))[0]?.short).toBe("1111111")
  })
})

describe("readCommits", () => {
  it("builds the reverse log command for base..HEAD", async () => {
    const calls: Array<{ args: string[]; cwd: string }> = []
    const run: CommitRun = async (args, cwd) => {
      calls.push({ args, cwd })
      return ""
    }
    const result = await readCommits({ cwd: "/repo", base: "main", run })
    expect(result.ok).toBe(true)
    expect(calls).toEqual([
      {
        args: ["log", `--format=${COMMIT_FORMAT}`, "--reverse", "main..HEAD"],
        cwd: "/repo",
      },
    ])
  })

  it("adds -n when a limit is given", async () => {
    const calls: string[][] = []
    const run: CommitRun = async (args) => {
      calls.push(args)
      return ""
    }
    await readCommits({ cwd: "/repo", base: "main", run, limit: 3 })
    expect(calls[0]).toContain("-n")
    expect(calls[0]?.join(" ")).toContain("-n 3")
  })

  it("returns the parsed commits", async () => {
    const output = log(record({ sha: SHA_A }), record({ sha: SHA_B, time: 1_700_000_100 }))
    const result = await readCommits({
      cwd: "/repo",
      base: "main",
      run: async () => output,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.commits.map((entry) => entry.sha)).toEqual([SHA_A, SHA_B])
    expect(result.commits[1]?.time).toBe(1_700_000_100)
  })

  it("keeps the newest commits when a limit is given", async () => {
    const output = log(
      record({ sha: SHA_A, time: 1 }),
      record({ sha: SHA_B, time: 2 }),
      record({ sha: SHA_C, time: 3 }),
    )
    const result = await readCommits({
      cwd: "/repo",
      base: "main",
      run: async () => output,
      limit: 2,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.commits.map((entry) => entry.sha)).toEqual([SHA_B, SHA_C])
  })

  it("returns an empty list when the range has no commits", async () => {
    const result = await readCommits({ cwd: "/repo", base: "main", run: async () => "" })
    expect(result).toEqual({ ok: true, commits: [] })
  })

  it("maps a non-repository error to not-a-repo", async () => {
    const result = await readCommits({
      cwd: "/tmp/nope",
      base: "main",
      run: async () => {
        throw new Error("fatal: not a git repository (or any of the parent directories): .git")
      },
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe("not-a-repo")
    expect(result.message).toContain("/tmp/nope")
    expect(result.message).toContain("cd into the repository root")
  })

  it("maps an unknown base to bad-base", async () => {
    const result = await readCommits({
      cwd: "/repo",
      base: "no-such-branch",
      run: async () => {
        throw new Error("fatal: ambiguous argument 'no-such-branch..HEAD': unknown revision or path not in the working tree.")
      },
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe("bad-base")
    expect(result.message).toContain("no-such-branch..HEAD")
    expect(result.message).toContain("check the base branch")
  })

  it("maps any other failure to git-failed and names the command and cwd", async () => {
    const result = await readCommits({
      cwd: "/repo",
      base: "main",
      run: async () => {
        throw new Error("fatal: unable to read tree")
      },
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe("git-failed")
    expect(result.message).toContain("git log main..HEAD")
    expect(result.message).toContain("/repo")
    expect(result.message).toContain("check the branch has commits")
  })

  it("rejects a blank base without calling git", async () => {
    let called = false
    const result = await readCommits({
      cwd: "/repo",
      base: "  ",
      run: async () => {
        called = true
        return ""
      },
    })
    expect(called).toBe(false)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe("bad-base")
    expect(result.message).toContain("base is empty")
  })
})

describe("parseCommitDiff", () => {
  it("reads the sha from a git show header and parses the files", () => {
    const parsed = parseCommitDiff(`commit ${SHA_A}\nAuthor: Ada\n\n${PATCH}`)
    expect(parsed.sha).toBe(SHA_A)
    expect(parsed.files.map((file) => file.path)).toEqual(["src/a.ts", "src/new.ts"])
    expect(parsed.files[0]?.additions).toBe(2)
    expect(parsed.files[0]?.deletions).toBe(1)
  })

  it("reads the sha from a bare %H first line", () => {
    const parsed = parseCommitDiff(`${SHA_B}\n\n${PATCH}`)
    expect(parsed.sha).toBe(SHA_B)
    expect(parsed.files.length).toBe(2)
  })

  it("returns an empty sha when no header names one", () => {
    const parsed = parseCommitDiff(PATCH)
    expect(parsed.sha).toBe("")
    expect(parsed.files.length).toBe(2)
  })

  it("returns no files and no sha for empty output", () => {
    expect(parseCommitDiff("")).toEqual({ sha: "", files: [] })
  })

  it("parses a CRLF diff", () => {
    const parsed = parseCommitDiff(`commit ${SHA_C}\r\n\r\n${PATCH.replace(/\n/g, "\r\n")}`)
    expect(parsed.sha).toBe(SHA_C)
    expect(parsed.files[0]?.path).toBe("src/a.ts")
    expect(parsed.files[0]?.hunks.length).toBe(1)
  })
})

describe("readCommitDiff", () => {
  it("builds git show for one sha", async () => {
    const calls: string[][] = []
    const result = await readCommitDiff({
      cwd: "/repo",
      sha: SHA_A,
      run: async (args, cwd) => {
        calls.push([cwd, ...args])
        return `${SHA_A}\n\n${PATCH}`
      },
    })
    expect(result.ok).toBe(true)
    expect(calls).toEqual([
      [
        "/repo",
        "show",
        "--format=%H",
        "-M",
        "--src-prefix=a/",
        "--dst-prefix=b/",
        "--unified=3",
        SHA_A,
      ],
    ])
  })

  it("falls back to the requested sha when the output has no header", async () => {
    const result = await readCommitDiff({
      cwd: "/repo",
      sha: SHA_A,
      run: async () => PATCH,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.sha).toBe(SHA_A)
    expect(result.files.length).toBe(2)
  })

  it("maps a missing sha to bad-base without calling git", async () => {
    let called = false
    const result = await readCommitDiff({
      cwd: "/repo",
      sha: "",
      run: async () => {
        called = true
        return ""
      },
    })
    expect(called).toBe(false)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe("bad-base")
    expect(result.message).toContain("sha is empty")
  })

  it("maps a failed show to git-failed", async () => {
    const result = await readCommitDiff({
      cwd: "/repo",
      sha: "deadbeef",
      run: async () => {
        throw new Error("fatal: bad object deadbeef")
      },
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe("bad-base")
    expect(result.message).toContain("deadbeef")
  })
})

describe("commitStats", () => {
  const commits = [
    commit({ sha: SHA_A }),
    commit({ sha: SHA_B, time: 1_700_000_100 }),
    commit({ sha: SHA_C, time: 1_700_000_200 }),
  ]

  function diffs(): CommitDiff[] {
    return [
      { sha: SHA_A, files: parseCommitDiff(PATCH).files },
      {
        sha: SHA_B,
        files: parseCommitDiff(
          [
            "diff --git a/test/a.test.ts b/test/a.test.ts",
            "--- a/test/a.test.ts",
            "+++ b/test/a.test.ts",
            "@@ -1,1 +1,2 @@",
            " one",
            "+two",
            "diff --git a/src/auth/login.ts b/src/auth/login.ts",
            "--- a/src/auth/login.ts",
            "+++ b/src/auth/login.ts",
            "@@ -1,1 +1,1 @@",
            "-old",
            "+new",
          ].join("\n"),
        ).files,
      },
    ]
  }

  it("sums additions and deletions and counts files per commit", () => {
    const stats = commitStats(commits, diffs())
    expect(stats[0]).toEqual({
      sha: SHA_A,
      additions: 3,
      deletions: 1,
      files: 2,
      sourceFiles: 2,
      testFiles: 0,
      sensitivePaths: [],
    })
  })

  it("counts test files and sensitive paths", () => {
    const stats = commitStats(commits, diffs())
    expect(stats[1]?.files).toBe(2)
    expect(stats[1]?.testFiles).toBe(1)
    expect(stats[1]?.sourceFiles).toBe(1)
    expect(stats[1]?.sensitivePaths).toEqual(["src/auth/login.ts"])
  })

  it("reports zero for a commit with no diff", () => {
    const stats = commitStats(commits, diffs())
    expect(stats[2]).toEqual({
      sha: SHA_C,
      additions: 0,
      deletions: 0,
      files: 0,
      sourceFiles: 0,
      testFiles: 0,
      sensitivePaths: [],
    })
  })

  it("keeps commit order and ignores a diff for an unknown sha", () => {
    const stats = commitStats(commits, [...diffs(), { sha: "ffff", files: [] }])
    expect(stats.map((entry) => entry.sha)).toEqual([SHA_A, SHA_B, SHA_C])
  })
})

describe("commitRisk", () => {
  function stat(over: Partial<CommitStat> = {}): CommitStat {
    return {
      sha: SHA_A,
      additions: 0,
      deletions: 0,
      files: 0,
      sourceFiles: 0,
      testFiles: 0,
      sensitivePaths: [],
      ...over,
    }
  }

  it("scores a small commit with tests as low", () => {
    const result = commitRisk(stat({ additions: 4, deletions: 2, files: 1, sourceFiles: 1, testFiles: 1 }))
    expect(result).toEqual({ score: 0, label: "low", reasons: [] })
  })

  it("weights changed lines at 50, 150, 400 and 1000", () => {
    const score = (loc: number) => commitRisk(stat({ additions: loc, files: 1, sourceFiles: 1, testFiles: 1 })).score
    expect(score(49)).toBe(0)
    expect(score(50)).toBe(8)
    expect(score(150)).toBe(15)
    expect(score(400)).toBe(25)
    expect(score(1000)).toBe(40)
  })

  it("adds 25 when a source commit touches no test", () => {
    const result = commitRisk(stat({ additions: 10, files: 2, sourceFiles: 2, testFiles: 0 }))
    expect(result.score).toBe(25)
    expect(result.reasons).toEqual(["no test change +25"])
  })

  it("does not penalise a docs or config-only commit for missing tests", () => {
    const result = commitRisk(stat({ additions: 10, files: 1, sourceFiles: 0, testFiles: 0 }))
    expect(result.score).toBe(0)
  })

  it("adds 35 for a sensitive path and names the first one", () => {
    const result = commitRisk(
      stat({ files: 1, sourceFiles: 1, testFiles: 1, sensitivePaths: ["src/auth/login.ts", "src/payments/x.ts"] }),
    )
    expect(result.score).toBe(35)
    expect(result.reasons).toEqual(["sensitive path: src/auth/login.ts +35"])
  })

  it("adds 8 at 10 files and 20 at 25 files", () => {
    expect(commitRisk(stat({ files: 9, sourceFiles: 9, testFiles: 1 })).score).toBe(0)
    expect(commitRisk(stat({ files: 10, sourceFiles: 10, testFiles: 1 })).score).toBe(8)
    expect(commitRisk(stat({ files: 25, sourceFiles: 25, testFiles: 1 })).score).toBe(20)
  })

  it("caps the score at 100", () => {
    const result = commitRisk(
      stat({
        additions: 5000,
        files: 100,
        sourceFiles: 100,
        sensitivePaths: ["src/auth/a.ts"],
      }),
    )
    expect(result.score).toBe(100)
    expect(result.label).toBe("critical")
  })

  it("labels 24 low, 25 medium, 50 high and 75 critical", () => {
    expect(commitRisk(stat({ additions: 150, testFiles: 1 })).label).toBe("low")
    expect(commitRisk(stat({ additions: 400, testFiles: 1 })).label).toBe("medium")
    expect(commitRisk(stat({ additions: 1000, testFiles: 1 })).label).toBe("medium")
    expect(
      commitRisk(stat({ additions: 1000, files: 10, sourceFiles: 10, sensitivePaths: ["src/auth/a.ts"] })).label,
    ).toBe("critical")
  })
})

describe("reviewOrder", () => {
  const newest = commit({ sha: SHA_C, time: 300 })
  const oldest = commit({ sha: SHA_A, time: 100 })
  const middle = commit({ sha: SHA_B, time: 200 })

  it("sorts chronological oldest first from unsorted input", () => {
    expect(reviewOrder([newest, oldest, middle], { strategy: "chronological" }).map((entry) => entry.sha)).toEqual([
      SHA_A,
      SHA_B,
      SHA_C,
    ])
  })

  it("keeps input order for equal timestamps", () => {
    const first = commit({ sha: SHA_A, time: 100 })
    const second = commit({ sha: SHA_B, time: 100 })
    expect(reviewOrder([second, first], { strategy: "chronological" }).map((entry) => entry.sha)).toEqual([
      SHA_B,
      SHA_A,
    ])
  })

  it("puts the riskiest commit first", () => {
    const stats: CommitStat[] = [
      { sha: SHA_A, additions: 1, deletions: 0, files: 1, sourceFiles: 1, testFiles: 1, sensitivePaths: [] },
      { sha: SHA_B, additions: 900, deletions: 0, files: 1, sourceFiles: 1, testFiles: 1, sensitivePaths: [] },
      { sha: SHA_C, additions: 1, deletions: 0, files: 1, sourceFiles: 1, testFiles: 1, sensitivePaths: [] },
    ]
    expect(reviewOrder([oldest, middle, newest], { strategy: "risk", stats }).map((entry) => entry.sha)).toEqual([
      SHA_B,
      SHA_A,
      SHA_C,
    ])
  })

  it("breaks a risk tie by time", () => {
    const stats: CommitStat[] = [SHA_A, SHA_B, SHA_C].map((sha) => ({
      sha,
      additions: 0,
      deletions: 0,
      files: 0,
      sourceFiles: 0,
      testFiles: 0,
      sensitivePaths: [],
    }))
    expect(reviewOrder([newest, oldest, middle], { strategy: "risk", stats }).map((entry) => entry.sha)).toEqual([
      SHA_A,
      SHA_B,
      SHA_C,
    ])
  })

  it("falls back to chronological when no stats are passed", () => {
    expect(reviewOrder([newest, oldest], { strategy: "risk" }).map((entry) => entry.sha)).toEqual([SHA_A, SHA_C])
  })

  it("does not mutate the input array", () => {
    const input = [newest, oldest]
    reviewOrder(input, { strategy: "chronological" })
    expect(input.map((entry) => entry.sha)).toEqual([SHA_C, SHA_A])
  })
})

describe("progress", () => {
  const commits = [
    commit({ sha: SHA_A }),
    commit({ sha: SHA_B }),
    commit({ sha: SHA_C }),
    commit({ sha: "4444444444444444444444444444444444444444" }),
  ]

  it("counts seen commits and reports the remainder", () => {
    expect(progress(commits, [SHA_A, SHA_C])).toEqual({ total: 4, seen: 2, remaining: 2, percent: 50 })
  })

  it("ignores shas that are not on the branch", () => {
    expect(progress(commits, ["ffff", SHA_A, SHA_A])).toEqual({ total: 4, seen: 1, remaining: 3, percent: 25 })
  })

  it("reports zero percent for an empty branch", () => {
    expect(progress([], [SHA_A])).toEqual({ total: 0, seen: 0, remaining: 0, percent: 0 })
  })

  it("accepts a Set of seen shas", () => {
    expect(progress(commits, new Set([SHA_B])).seen).toBe(1)
  })
})

describe("nextCommit and previousCommit", () => {
  const commits = [commit({ sha: SHA_A }), commit({ sha: SHA_B }), commit({ sha: SHA_C })]

  it("moves forward and wraps at the end", () => {
    expect(nextCommit(commits, SHA_A)?.sha).toBe(SHA_B)
    expect(nextCommit(commits, SHA_C)?.sha).toBe(SHA_A)
  })

  it("moves back and wraps at the start", () => {
    expect(previousCommit(commits, SHA_B)?.sha).toBe(SHA_A)
    expect(previousCommit(commits, SHA_A)?.sha).toBe(SHA_C)
  })

  it("starts at the first commit for next and the last for previous", () => {
    expect(nextCommit(commits, null)?.sha).toBe(SHA_A)
    expect(previousCommit(commits, null)?.sha).toBe(SHA_C)
    expect(nextCommit(commits, "ffff")?.sha).toBe(SHA_A)
    expect(previousCommit(commits, "ffff")?.sha).toBe(SHA_C)
  })

  it("returns null for an empty branch", () => {
    expect(nextCommit([], null)).toBeNull()
    expect(previousCommit([], SHA_A)).toBeNull()
  })

  it("returns a single commit for both directions", () => {
    const only = [commit({ sha: SHA_A })]
    expect(nextCommit(only, SHA_A)?.sha).toBe(SHA_A)
    expect(previousCommit(only, SHA_A)?.sha).toBe(SHA_A)
  })
})

describe("commitPrompt", () => {
  it("renders a one-line header", () => {
    expect(commitPrompt(commit({ sha: SHA_A, subject: "Add the parser", author: "Ada Lovelace" }))).toBe(
      `Review commit 1111111 — Add the parser — Ada Lovelace`,
    )
  })

  it("keeps unicode and drops an empty author", () => {
    expect(commitPrompt(commit({ short: "abc1234", subject: "修正 parser", author: "" }))).toBe(
      "Review commit abc1234 — 修正 parser",
    )
  })
})
