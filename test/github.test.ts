import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import {
  GhError,
  detectRepo,
  ghAvailable,
  ghVersion,
  parsePrRef,
  prDiff,
  prFiles,
  prInfo,
  resetRunner,
  setRunner,
  submitReview,
  type GhRunCommand,
  type GhRunResult,
} from "../src/github"

type Call = GhRunCommand

let calls: Call[] = []

const ok = (stdout: string): GhRunResult => ({ stdout, stderr: "", code: 0 })
const fail = (code: number, stderr: string): GhRunResult => ({ stdout: "", stderr, code })

function fake(handler: (call: Call) => GhRunResult | Promise<GhRunResult>): void {
  setRunner(async (call) => {
    calls.push(call)
    return handler(call)
  })
}

const argv = (call: Call): string => [call.file, ...call.args].join(" ")

beforeEach(() => {
  calls = []
})

afterEach(() => {
  resetRunner()
})

describe("parsePrRef", () => {
  const table: Array<[string, number]> = [
    ["123", 123],
    ["#123", 123],
    ["  42  ", 42],
    ["https://github.com/o/r/pull/7", 7],
    ["https://github.com/o/r/pull/7/files", 7],
    ["http://ghe.example.com/o/r/pull/9/commits", 9],
  ]

  for (const [input, expected] of table) {
    it(`parses ${JSON.stringify(input)} as ${expected}`, async () => {
      fake(() => ok("{}"))
      expect(await parsePrRef(input, "/repo")).toBe(expected)
      expect(calls).toHaveLength(0)
    })
  }

  it("rejects zero, bare hash and urls without a number", async () => {
    fake(() => ok("{}"))
    for (const input of ["0", "#0", "", "  ", "#", "https://github.com/o/r/pull/abc"]) {
      await expect(parsePrRef(input, "/repo")).rejects.toThrow(/not a pull request number or url/)
    }
    expect(calls).toHaveLength(0)
  })

  it("resolves a branch name with gh pr view", async () => {
    fake((call) => {
      expect(argv(call)).toBe("gh pr view feature/login --json number")
      return ok('{"number":31}')
    })
    expect(await parsePrRef("feature/login", "/repo")).toBe(31)
    expect(calls.map(argv)).toEqual(["gh pr view feature/login --json number"])
  })

  it("names the branch when gh finds no pull request", async () => {
    fake(() => fail(1, "no pull requests found for branch \"feature/login\""))
    await expect(parsePrRef("feature/login", "/repo")).rejects.toThrow(
      /feature\/login.*no pull requests found/,
    )
  })

  it("rejects a branch gh resolves to a non-positive number", async () => {
    fake(() => ok('{"number":0}'))
    await expect(parsePrRef("feature/login", "/repo")).rejects.toThrow(/feature\/login/)
  })
})

describe("detectRepo", () => {
  it("reads owner, name and host from gh repo view", async () => {
    fake((call) => {
      expect(argv(call)).toBe("gh repo view --json owner,name,url")
      return ok('{"owner":{"login":"afifsohaili"},"name":"gitreview","url":"https://github.com/afifsohaili/gitreview"}')
    })
    expect(await detectRepo("/repo")).toEqual({
      owner: "afifsohaili",
      name: "gitreview",
      host: "github.com",
    })
  })

  it("accepts an owner returned as a plain string", async () => {
    fake(() => ok('{"owner":"afifsohaili","name":"gitreview","url":"https://github.com/afifsohaili/gitreview"}'))
    expect((await detectRepo("/repo")).owner).toBe("afifsohaili")
  })

  it("falls back to the origin remote when gh cannot see the repo", async () => {
    fake((call) => {
      if (call.file === "gh") return fail(1, "not a git repository")
      return ok("origin\tgit@github.com:afifsohaili/gitreview.git (fetch)\norigin\tgit@github.com:afifsohaili/gitreview.git (push)\n")
    })
    expect(await detectRepo("/repo")).toEqual({
      owner: "afifsohaili",
      name: "gitreview",
      host: "github.com",
    })
    expect(calls.map(argv)).toEqual([
      "gh repo view --json owner,name,url",
      "git remote -v",
    ])
  })

  it("reads an https remote and strips the .git suffix", async () => {
    fake((call) => {
      if (call.file === "gh") return fail(1, "gh: not authenticated")
      return ok("upstream\thttps://ghe.example.com/team/app.git (fetch)\n")
    })
    expect(await detectRepo("/repo")).toEqual({ owner: "team", name: "app", host: "ghe.example.com" })
  })

  it("names the directory and next action when neither works", async () => {
    fake((call) => (call.file === "gh" ? fail(1, "not a git repository") : ok("")))
    await expect(detectRepo("/tmp/empty")).rejects.toThrow(
      /cannot detect a GitHub repository in \/tmp\/empty.*gh repo view .*failed.*no remote/,
    )
  })
})

describe("prInfo", () => {
  it("maps the gh json into review fields", async () => {
    fake((call) => {
      expect(argv(call)).toBe(
        "gh pr view 7 --json number,title,url,baseRefName,headRefName,author,isDraft,additions,deletions,changedFiles,body",
      )
      return ok(
        JSON.stringify({
          number: 7,
          title: "Add login",
          url: "https://github.com/o/r/pull/7",
          baseRefName: "main",
          headRefName: "feature/login",
          author: { login: "afifsohaili" },
          isDraft: true,
          additions: 120,
          deletions: 4,
          changedFiles: 3,
          body: "Closes #1",
        }),
      )
    })
    expect(await prInfo(7, "/repo")).toEqual({
      number: 7,
      title: "Add login",
      url: "https://github.com/o/r/pull/7",
      baseRefName: "main",
      headRefName: "feature/login",
      author: "afifsohaili",
      isDraft: true,
      additions: 120,
      deletions: 4,
      changedFiles: 3,
      body: "Closes #1",
    })
  })

  it("turns a null body into an empty string", async () => {
    fake(() =>
      ok(
        JSON.stringify({
          number: 7,
          title: "",
          url: "",
          baseRefName: "main",
          headRefName: "feature/login",
          author: { login: "a" },
          isDraft: false,
          additions: 0,
          deletions: 0,
          changedFiles: 0,
          body: null,
        }),
      ),
    )
    expect((await prInfo(7, "/repo")).body).toBe("")
  })
})

describe("prDiff and prFiles", () => {
  it("returns the raw patch from gh pr diff", async () => {
    const patch = "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n"
    fake((call) => {
      expect(argv(call)).toBe("gh pr diff 7")
      return ok(patch)
    })
    expect(await prDiff(7, "/repo")).toBe(patch)
  })

  it("maps files to path, additions and deletions", async () => {
    fake((call) => {
      expect(argv(call)).toBe("gh pr view 7 --json files")
      return ok('{"files":[{"path":"src/a.ts","additions":12,"deletions":3},{"path":"b.ts"}]}')
    })
    expect(await prFiles(7, "/repo")).toEqual([
      { path: "src/a.ts", additions: 12, deletions: 3 },
      { path: "b.ts", additions: 0, deletions: 0 },
    ])
  })
})

const review = {
  ref: 7,
  body: "Review vs main",
  event: "COMMENT" as const,
  comments: [{ path: "src/a.ts", line: 12, side: "RIGHT" as const, body: "Nit: rename" }],
}

const prJson = JSON.stringify({
  number: 7,
  title: "Add login",
  url: "https://github.com/o/r/pull/7",
  baseRefName: "main",
  headRefName: "feature/login",
  author: { login: "afifsohaili" },
  isDraft: false,
  additions: 1,
  deletions: 0,
  changedFiles: 1,
  body: "",
})

function serveReview(options: { draft?: boolean } = {}): void {
  fake((call) => {
    if (call.file === "gh" && call.args[0] === "repo") {
      return ok('{"owner":{"login":"o"},"name":"r","url":"https://github.com/o/r"}')
    }
    if (call.file === "gh" && call.args[0] === "pr" && call.args[1] === "view") {
      return ok(options.draft ? prJson.replace('"isDraft":false', '"isDraft":true') : prJson)
    }
    if (call.file === "gh" && call.args[0] === "api") {
      return ok('{"id":9001,"html_url":"https://github.com/o/r/pull/7#pullrequestreview-9001"}')
    }
    return fail(2, `unexpected ${argv(call)}`)
  })
}

describe("submitReview", () => {
  it("posts exactly body, event and comments and returns the review url", async () => {
    serveReview()
    expect(await submitReview(review, "/repo")).toEqual({
      id: 9001,
      url: "https://github.com/o/r/pull/7#pullrequestreview-9001",
    })
    const api = calls.find((call) => call.args[0] === "api")
    expect(api).toBeDefined()
    expect(api?.args).toEqual([
      "api",
      "--method",
      "POST",
      "repos/o/r/pulls/7/reviews",
      "--input",
      "-",
    ])
    expect(JSON.parse(String(api?.stdin))).toEqual({
      body: "Review vs main",
      event: "COMMENT",
      comments: [{ path: "src/a.ts", line: 12, side: "RIGHT", body: "Nit: rename" }],
    })
    expect(Object.keys(JSON.parse(String(api?.stdin)))).toEqual(["body", "event", "comments"])
  })

  it("refuses APPROVE on a draft before calling the api", async () => {
    serveReview({ draft: true })
    await expect(submitReview({ ...review, event: "APPROVE" }, "/repo")).rejects.toThrow(
      /cannot approve draft pull request #7/,
    )
    expect(calls.some((call) => call.args[0] === "api")).toBe(false)
  })

  it("allows REQUEST_CHANGES on a draft", async () => {
    serveReview({ draft: true })
    const result = await submitReview({ ...review, event: "REQUEST_CHANGES" }, "/repo")
    expect(result.id).toBe(9001)
  })

  it("rejects comment line 0, a missing side and a blank path before the runner is called", async () => {
    fake(() => ok("{}"))
    const bad = [
      { ...review, comments: [{ path: "a.ts", line: 0, side: "RIGHT" as const, body: "x" }] },
      { ...review, comments: [{ path: "a.ts", line: -2, side: "RIGHT" as const, body: "x" }] },
      { ...review, comments: [{ path: "a.ts", line: 3, body: "x" } as never] },
      { ...review, comments: [{ path: "", line: 3, side: "LEFT" as const, body: "x" }] },
    ]
    for (const input of bad) {
      await expect(submitReview(input, "/repo")).rejects.toThrow(/comment 0/)
    }
    expect(calls).toHaveLength(0)
  })

  it("rejects an unknown event before the runner is called", async () => {
    fake(() => ok("{}"))
    await expect(submitReview({ ...review, event: "LGTM" as never }, "/repo")).rejects.toThrow(
      /unknown review event "LGTM"/,
    )
    expect(calls).toHaveLength(0)
  })

  it("names the failing gh command and exit code", async () => {
    fake((call) => {
      if (call.args[0] === "pr") return ok(prJson)
      if (call.args[0] === "repo") {
        return ok('{"owner":{"login":"o"},"name":"r","url":"https://github.com/o/r"}')
      }
      return fail(1, "HTTP 422: Validation Failed\nsecond line")
    })
    await expect(submitReview(review, "/repo")).rejects.toThrow(
      /gh api --method POST repos\/o\/r\/pulls\/7\/reviews --input - failed \(exit 1\): HTTP 422: Validation Failed/,
    )
  })
})

describe("ghAvailable and ghVersion", () => {
  it("reports the gh version", async () => {
    fake((call) => {
      expect(argv(call)).toBe("gh --version")
      return ok("gh version 2.103.3 (2026-10-26)\nhttps://github.com/cli/cli/releases/tag/v2.103.3\n")
    })
    expect(await ghVersion("/repo")).toBe("2.103.3")
    expect(await ghAvailable("/repo")).toBe(true)
  })

  it("returns false when gh is not installed", async () => {
    fake(() => fail(127, "gh is not installed or not on PATH"))
    expect(await ghAvailable("/repo")).toBe(false)
    await expect(ghVersion("/repo")).rejects.toThrow(GhError)
  })
})

describe("default runner", () => {
  const dirs: string[] = []
  const originalPath = process.env.PATH
  const originalTimeout = process.env.GITREVIEW_GH_TIMEOUT_MS

  afterEach(async () => {
    process.env.PATH = originalPath
    if (originalTimeout === undefined) delete process.env.GITREVIEW_GH_TIMEOUT_MS
    else process.env.GITREVIEW_GH_TIMEOUT_MS = originalTimeout
    await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
    dirs.length = 0
  })

  it("fails clearly when gh is missing from PATH", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "gitreview-gh-empty-"))
    dirs.push(dir)
    process.env.PATH = dir
    resetRunner()
    await expect(ghVersion(dir)).rejects.toThrow(/gh --version failed \(exit 127\)/)
    expect(await ghAvailable(dir)).toBe(false)
  })

  it("kills gh after the timeout and names the command", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "gitreview-gh-slow-"))
    dirs.push(dir)
    const bin = path.join(dir, "gh")
    await writeFile(bin, "#!/bin/sh\nsleep 5\n")
    await chmod(bin, 0o755)
    process.env.PATH = dir
    process.env.GITREVIEW_GH_TIMEOUT_MS = "50"
    resetRunner()
    const started = performance.now()
    await expect(ghVersion(dir)).rejects.toThrow(/gh --version failed \(exit 124\): timed out after 50 ms/)
    expect(performance.now() - started).toBeLessThan(2_000)
  })
})
