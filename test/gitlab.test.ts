import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import {
  GlabError,
  detectRepo,
  glabAvailable,
  glabVersion,
  mrDiff,
  mrFiles,
  mrInfo,
  parseMrRef,
  resetRunner,
  setRunner,
  submitReview,
  type GlabRunCommand,
  type GlabRunResult,
} from "../src/gitlab"

type Call = GlabRunCommand

let calls: Call[] = []

const ok = (stdout: string): GlabRunResult => ({ stdout, stderr: "", code: 0 })
const fail = (code: number, stderr: string): GlabRunResult => ({ stdout: "", stderr, code })

function fake(handler: (call: Call) => GlabRunResult | Promise<GlabRunResult>): void {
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

describe("parseMrRef", () => {
  const table: Array<[string, number]> = [
    ["123", 123],
    ["!123", 123],
    [" 42 ", 42],
    ["https://gitlab.com/group/sub/repo/-/merge_requests/7", 7],
    ["https://gitlab.com/group/sub/repo/-/merge_requests/7/diffs", 7],
    ["https://gitlab.example.com/team/app/-/merge_requests/9/commits", 9],
    ["http://gl.local/owner/repo/merge_requests/3", 3],
  ]

  for (const [input, expected] of table) {
    it(`parses ${JSON.stringify(input)} as ${expected}`, async () => {
      fake(() => ok("{}"))
      expect(await parseMrRef(input, "/repo")).toBe(expected)
      expect(calls).toHaveLength(0)
    })
  }

  it("rejects zero, a bare bang and urls without a number", async () => {
    fake(() => ok("{}"))
    const bad = [
      "0",
      "!0",
      "",
      "  ",
      "!",
      "#12",
      "https://gitlab.com/g/r/-/merge_requests/abc",
      "https://gitlab.com/g/r/-/merge_requests",
      "feature branch",
    ]
    for (const input of bad) {
      await expect(parseMrRef(input, "/repo")).rejects.toThrow(/not a merge request number or url/)
    }
    expect(calls).toHaveLength(0)
  })

  it("resolves a branch name with glab mr view", async () => {
    fake((call) => {
      expect(argv(call)).toBe("glab mr view feature/login --output json")
      return ok('{"iid":31}')
    })
    expect(await parseMrRef("feature/login", "/repo")).toBe(31)
    expect(calls.map(argv)).toEqual(["glab mr view feature/login --output json"])
  })

  it("names the branch when glab finds no merge request", async () => {
    fake(() => fail(1, 'no merge request found for branch "feature/login"'))
    await expect(parseMrRef("feature/login", "/repo")).rejects.toThrow(
      /feature\/login.*no merge request found/,
    )
  })

  it("rejects a branch glab resolves to a non-positive iid", async () => {
    fake(() => ok('{"iid":0}'))
    await expect(parseMrRef("feature/login", "/repo")).rejects.toThrow(/feature\/login/)
  })
})

describe("detectRepo", () => {
  it("reads the path and host from glab repo view", async () => {
    fake((call) => {
      expect(argv(call)).toBe("glab repo view --output json")
      return ok(
        '{"path_with_namespace":"group/sub/repo","web_url":"https://gitlab.com/group/sub/repo"}',
      )
    })
    expect(await detectRepo("/repo")).toEqual({ host: "gitlab.com", path: "group/sub/repo" })
  })

  it("keeps the self-hosted host from web_url", async () => {
    fake(() =>
      ok(
        '{"path_with_namespace":"team/app","web_url":"https://gitlab.example.com/team/app"}',
      ),
    )
    expect(await detectRepo("/repo")).toEqual({ host: "gitlab.example.com", path: "team/app" })
  })

  it("falls back to an ssh origin remote", async () => {
    fake((call) => {
      if (call.file === "glab") return fail(1, "not a git repository")
      return ok(
        "origin\tgit@gitlab.com:group/sub/repo.git (fetch)\norigin\tgit@gitlab.com:group/sub/repo.git (push)\n",
      )
    })
    expect(await detectRepo("/repo")).toEqual({ host: "gitlab.com", path: "group/sub/repo" })
    expect(calls.map(argv)).toEqual(["glab repo view --output json", "git remote -v"])
  })

  it("reads an https remote and strips the .git suffix", async () => {
    fake((call) => {
      if (call.file === "glab") return fail(1, "glab: not authenticated")
      return ok("upstream\thttps://gitlab.example.com/team/app.git (fetch)\n")
    })
    expect(await detectRepo("/repo")).toEqual({ host: "gitlab.example.com", path: "team/app" })
  })

  it("reads an ssh url with a port", async () => {
    fake((call) => {
      if (call.file === "glab") return fail(1, "glab: not authenticated")
      return ok("origin\tssh://git@gitlab.example.com:2222/team/app.git (fetch)\n")
    })
    expect(await detectRepo("/repo")).toEqual({ host: "gitlab.example.com", path: "team/app" })
  })

  it("names the directory and next action when neither works", async () => {
    fake((call) => (call.file === "glab" ? fail(1, "not a git repository") : ok("")))
    await expect(detectRepo("/tmp/empty")).rejects.toThrow(
      /cannot detect a GitLab repository in \/tmp\/empty.*glab repo view .*failed.*no remote/,
    )
  })
})

const mrJson = JSON.stringify({
  iid: 7,
  title: "Add login",
  web_url: "https://gitlab.com/group/sub/repo/-/merge_requests/7",
  source_branch: "feature/login",
  target_branch: "main",
  author: { username: "afifsohaili" },
  draft: false,
  description: "Closes !1",
  diff_refs: {
    base_sha: "base7",
    start_sha: "start7",
    head_sha: "head7",
  },
})

const patch = [
  "diff --git a/src/a.ts b/src/a.ts",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
  "@@ -1,2 +1,3 @@",
  " one",
  "+two",
  "+three",
  "-four",
  "diff --git a/b.ts b/b.ts",
  "--- a/b.ts",
  "+++ b/b.ts",
  "@@ -1 +1 @@",
  "-old",
  "+new",
  "",
].join("\n")

describe("mrInfo", () => {
  it("maps the glab json and diff counts into review fields", async () => {
    fake((call) => {
      if (call.args[0] === "mr" && call.args[1] === "view") {
        expect(argv(call)).toBe("glab mr view 7 --output json")
        return ok(mrJson)
      }
      expect(argv(call)).toBe("glab mr diff 7 --raw")
      return ok(patch)
    })
    expect(await mrInfo(7, "/repo")).toEqual({
      iid: 7,
      title: "Add login",
      url: "https://gitlab.com/group/sub/repo/-/merge_requests/7",
      sourceBranch: "feature/login",
      targetBranch: "main",
      author: "afifsohaili",
      draft: false,
      additions: 3,
      deletions: 2,
      changedFiles: 2,
      description: "Closes !1",
    })
    expect(calls.map(argv)).toEqual([
      "glab mr view 7 --output json",
      "glab mr diff 7 --raw",
    ])
  })

  it("turns a null description into an empty string and reads work_in_progress", async () => {
    fake((call) => {
      if (call.args[0] === "mr" && call.args[1] === "view") {
        return ok(
          JSON.stringify({
            iid: 7,
            title: "",
            web_url: "",
            source_branch: "feature/login",
            target_branch: "main",
            author: { username: "a" },
            work_in_progress: true,
            description: null,
          }),
        )
      }
      return ok("")
    })
    const info = await mrInfo(7, "/repo")
    expect(info.description).toBe("")
    expect(info.draft).toBe(true)
    expect(info.changedFiles).toBe(0)
  })
})

describe("mrDiff and mrFiles", () => {
  it("returns the raw patch from glab mr diff", async () => {
    fake((call) => {
      expect(argv(call)).toBe("glab mr diff 7 --raw")
      return ok(patch)
    })
    expect(await mrDiff(7, "/repo")).toBe(patch)
  })

  it("counts additions and deletions per file", async () => {
    fake((call) => {
      expect(argv(call)).toBe("glab mr diff 7 --raw")
      return ok(patch)
    })
    expect(await mrFiles(7, "/repo")).toEqual([
      { path: "src/a.ts", additions: 2, deletions: 1 },
      { path: "b.ts", additions: 1, deletions: 1 },
    ])
  })

  it("reads a minimal patch without a diff --git header", async () => {
    fake(() =>
      ok("--- a/a.ts\n+++ b/a.ts\n@@ -1 +1,2 @@\n-old\n+new\n+more\n"),
    )
    expect(await mrFiles(7, "/repo")).toEqual([{ path: "a.ts", additions: 2, deletions: 1 }])
  })
})

const review = {
  ref: 7,
  body: "Review vs main",
  event: "COMMENT" as const,
  comments: [
    { path: "src/a.ts", line: 12, side: "RIGHT" as const, body: "Nit: rename" },
    { path: "src/a.ts", line: 4, side: "LEFT" as const, body: "Why remove this?" },
  ],
}

function reviewCalls(): Call[] {
  return calls.filter((call) => call.args[0] === "api")
}

function serveReview(options: { draft?: boolean; diffRefs?: boolean; failPosition?: boolean } = {}): void {
  fake((call) => {
    if (call.args[0] === "mr" && call.args[1] === "view") {
      const raw = JSON.parse(mrJson) as Record<string, unknown>
      if (options.draft) raw.draft = true
      if (options.diffRefs === false) delete raw.diff_refs
      return ok(JSON.stringify(raw))
    }
    if (call.args[0] === "api") {
      const endpoint = String(call.args[3])
      if (endpoint.endsWith("/approve")) return ok('{"id":7}')
      if (endpoint.endsWith("/discussions")) {
        if (options.failPosition) {
          return fail(1, "400 Bad request - Note position is invalid")
        }
        return ok('{"id":"discussion-1","notes":[{"id":11}]}')
      }
      if (endpoint.endsWith("/notes")) return ok('{"id":12}')
    }
    return fail(2, `unexpected ${argv(call)}`)
  })
}

describe("submitReview", () => {
  it("posts one discussion per comment with diff positions, then the body note", async () => {
    serveReview()
    const result = await submitReview(review, "/repo")
    expect(result).toEqual({
      url: "https://gitlab.com/group/sub/repo/-/merge_requests/7",
      approved: false,
      discussions: 2,
      notes: 1,
      fallback: false,
    })

    const api = reviewCalls()
    expect(api.map((call) => call.args[3])).toEqual([
      "projects/:fullpath/merge_requests/7/discussions",
      "projects/:fullpath/merge_requests/7/discussions",
      "projects/:fullpath/merge_requests/7/notes",
    ])
    expect(api[0].args).toEqual([
      "api",
      "--method",
      "POST",
      "projects/:fullpath/merge_requests/7/discussions",
      "--input",
      "-",
      "--header",
      "Content-Type: application/json",
    ])
    expect(JSON.parse(String(api[0].stdin))).toEqual({
      body: "Nit: rename",
      position: {
        base_sha: "base7",
        start_sha: "start7",
        head_sha: "head7",
        position_type: "text",
        new_path: "src/a.ts",
        old_path: "src/a.ts",
        new_line: 12,
      },
    })
    expect(JSON.parse(String(api[1].stdin))).toEqual({
      body: "Why remove this?",
      position: {
        base_sha: "base7",
        start_sha: "start7",
        head_sha: "head7",
        position_type: "text",
        new_path: "src/a.ts",
        old_path: "src/a.ts",
        old_line: 4,
      },
    })
    expect(JSON.parse(String(api[2].stdin))).toEqual({ body: "Review vs main" })
  })

  it("falls back to one summary note when diff refs are unavailable", async () => {
    serveReview({ diffRefs: false })
    const result = await submitReview(review, "/repo")
    expect(result).toEqual({
      url: "https://gitlab.com/group/sub/repo/-/merge_requests/7",
      approved: false,
      discussions: 0,
      notes: 1,
      fallback: true,
    })
    const api = reviewCalls()
    expect(api.map((call) => call.args[3])).toEqual([
      "projects/:fullpath/merge_requests/7/notes",
    ])
    expect(JSON.parse(String(api[0].stdin))).toEqual({
      body:
        "Review vs main\n\n---\n\n**src/a.ts:12**\n\nNit: rename\n\n---\n\n**src/a.ts:4**\n\nWhy remove this?",
    })
  })

  it("falls back to the summary note when GitLab rejects a position", async () => {
    serveReview({ failPosition: true })
    const result = await submitReview(
      { ...review, comments: [review.comments[0]] },
      "/repo",
    )
    expect(result.fallback).toBe(true)
    expect(result.discussions).toBe(0)
    expect(result.notes).toBe(1)
    const api = reviewCalls()
    expect(api.map((call) => call.args[3])).toEqual([
      "projects/:fullpath/merge_requests/7/discussions",
      "projects/:fullpath/merge_requests/7/notes",
    ])
  })

  it("rejects comment line 0, a missing side and a blank path before the runner is called", async () => {
    fake(() => ok("{}"))
    const bad = [
      { ...review, comments: [{ path: "a.ts", line: 0, side: "RIGHT" as const, body: "x" }] },
      { ...review, comments: [{ path: "a.ts", line: -2, side: "RIGHT" as const, body: "x" }] },
      { ...review, comments: [{ path: "a.ts", line: 3, body: "x" } as never] },
      { ...review, comments: [{ path: "", line: 3, side: "LEFT" as const, body: "x" }] },
      { ...review, comments: [{ path: "a.ts", line: 3, side: "RIGHT" as const, body: " " }] },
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

  it("refuses APPROVE on a draft before approving", async () => {
    serveReview({ draft: true })
    await expect(submitReview({ ...review, event: "APPROVE" }, "/repo")).rejects.toThrow(
      /cannot approve draft merge request !7/,
    )
    expect(reviewCalls()).toHaveLength(0)
  })

  it("allows REQUEST_CHANGES on a draft", async () => {
    serveReview({ draft: true })
    const result = await submitReview({ ...review, event: "REQUEST_CHANGES" }, "/repo")
    expect(result.approved).toBe(false)
    expect(result.discussions).toBe(2)
  })

  it("posts an approval and still posts the body note", async () => {
    serveReview()
    const result = await submitReview({ ...review, event: "APPROVE", comments: [] }, "/repo")
    expect(result.approved).toBe(true)
    const api = reviewCalls()
    expect(api.map((call) => call.args[3])).toEqual([
      "projects/:fullpath/merge_requests/7/approve",
      "projects/:fullpath/merge_requests/7/notes",
    ])
    expect(api[0].args).toEqual([
      "api",
      "--method",
      "POST",
      "projects/:fullpath/merge_requests/7/approve",
    ])
    expect(api[0].stdin).toBeUndefined()
  })

  it("names the failing glab command and exit code", async () => {
    fake((call) => {
      if (call.args[0] === "mr") return ok(mrJson)
      return fail(1, "401 Unauthorized\nsecond line")
    })
    await expect(submitReview(review, "/repo")).rejects.toThrow(
      /glab api --method POST projects\/:fullpath\/merge_requests\/7\/discussions --input - --header Content-Type: application\/json failed \(exit 1\): 401 Unauthorized/,
    )
  })
})

describe("glabAvailable and glabVersion", () => {
  it("reports the glab version", async () => {
    fake((call) => {
      expect(argv(call)).toBe("glab --version")
      return ok("glab version 1.36.0 (2026-10-26)\nhttps://gitlab.com/gitlab-org/cli\n")
    })
    expect(await glabVersion("/repo")).toBe("1.36.0")
    expect(await glabAvailable("/repo")).toBe(true)
  })

  it("reads a bare version banner", async () => {
    fake(() => ok("glab 1.36.0\n"))
    expect(await glabVersion("/repo")).toBe("1.36.0")
  })

  it("returns false when glab is not installed", async () => {
    fake(() => fail(127, "glab is not installed or not on PATH"))
    expect(await glabAvailable("/repo")).toBe(false)
    await expect(glabVersion("/repo")).rejects.toThrow(GlabError)
  })
})

describe("default runner", () => {
  const dirs: string[] = []
  const originalPath = process.env.PATH
  const originalTimeout = process.env.GITREVIEW_GLAB_TIMEOUT_MS

  afterEach(async () => {
    process.env.PATH = originalPath
    if (originalTimeout === undefined) delete process.env.GITREVIEW_GLAB_TIMEOUT_MS
    else process.env.GITREVIEW_GLAB_TIMEOUT_MS = originalTimeout
    await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
    dirs.length = 0
  })

  it("fails clearly when glab is missing from PATH", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "gitreview-glab-empty-"))
    dirs.push(dir)
    process.env.PATH = dir
    resetRunner()
    await expect(glabVersion(dir)).rejects.toThrow(/glab --version failed \(exit 127\)/)
    expect(await glabAvailable(dir)).toBe(false)
  })

  it("kills glab after the timeout and names the command", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "gitreview-glab-slow-"))
    dirs.push(dir)
    const bin = path.join(dir, "glab")
    await writeFile(bin, "#!/bin/sh\nsleep 5\n")
    await chmod(bin, 0o755)
    process.env.PATH = dir
    process.env.GITREVIEW_GLAB_TIMEOUT_MS = "50"
    resetRunner()
    const started = performance.now()
    await expect(glabVersion(dir)).rejects.toThrow(/glab --version failed \(exit 124\): timed out after 50 ms/)
    expect(performance.now() - started).toBeLessThan(2_000)
  })
})
