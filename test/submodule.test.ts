import { describe, expect, it } from "bun:test"
import type { DiffFile } from "../src/types"
import {
  describeSubmodule,
  isSubmodulePath,
  parseSubmodulePatch,
  readSubmoduleRange,
  submoduleRange,
  type RunGit,
} from "../src/submodule"

const OLD = "b1772fe9a83916a3b7dc3c8d2056eab051525d83"
const NEW = "7e0ffba3cd5eaea6a264afb65af68c314a880f84"

const PLAIN_CHANGED = `diff --git a/vendor/lib b/vendor/lib
index b1772fe..7e0ffba 160000
--- a/vendor/lib
+++ b/vendor/lib
@@ -1 +1 @@
-Subproject commit ${OLD}
+Subproject commit ${NEW}
`

const PLAIN_ADDED = `diff --git a/other/lib b/other/lib
new file mode 160000
index 0000000..b1772fe
--- /dev/null
+++ b/other/lib
@@ -0,0 +1 @@
+Subproject commit ${OLD}
`

const PLAIN_REMOVED = `diff --git a/old/lib b/old/lib
deleted file mode 160000
index 7e0ffba..0000000
--- a/old/lib
+++ /dev/null
@@ -1 +0,0 @@
-Subproject commit ${NEW}
`

const PLAIN_MIXED = `diff --git a/src/app.ts b/src/app.ts
index 1111111..2222222 100644
--- a/src/app.ts
+++ b/src/app.ts
@@ -1,2 +1,2 @@
-const a = 1
+const a = 2
 const b = 3
${PLAIN_CHANGED}`

const LOG_MIXED = `Submodule vendor/lib b1772fe..7e0ffba:
  > third commit in submodule
  > another subject

Submodule other/lib 0000000...b1772fe (new submodule)
Submodule old/lib 7e0ffba...0000000 (submodule deleted)
`

function submoduleFile(path: string): DiffFile {
  return {
    path,
    oldPath: path,
    status: "modified",
    additions: 0,
    deletions: 0,
    binary: false,
    hunks: [
      {
        header: "@@ -1 +1 @@",
        oldStart: 1,
        newStart: 1,
        lines: [
          { kind: "del", text: `Subproject commit ${OLD}`, oldNo: 1, newNo: null },
          { kind: "add", text: `Subproject commit ${NEW}`, oldNo: null, newNo: 1 },
        ],
      },
    ],
  }
}

function normalFile(path: string): DiffFile {
  return {
    path,
    oldPath: path,
    status: "modified",
    additions: 1,
    deletions: 1,
    binary: false,
    hunks: [
      {
        header: "@@ -1 +1 @@",
        oldStart: 1,
        newStart: 1,
        lines: [
          { kind: "del", text: "const a = 1", oldNo: 1, newNo: null },
          { kind: "add", text: "const a = 2", oldNo: null, newNo: 1 },
        ],
      },
    ],
  }
}

describe("parseSubmodulePatch", () => {
  it("parses a changed pointer from the plain diff", () => {
    expect(parseSubmodulePatch(PLAIN_CHANGED)).toEqual([
      { path: "vendor/lib", oldSha: OLD, newSha: NEW, status: "changed" },
    ])
  })

  it("parses an added submodule from new file mode 160000", () => {
    expect(parseSubmodulePatch(PLAIN_ADDED)).toEqual([
      { path: "other/lib", oldSha: null, newSha: OLD, status: "added" },
    ])
  })

  it("parses a removed submodule from deleted file mode 160000", () => {
    expect(parseSubmodulePatch(PLAIN_REMOVED)).toEqual([
      { path: "old/lib", oldSha: NEW, newSha: null, status: "removed" },
    ])
  })

  it("keeps multiple submodules in patch order", () => {
    const entries = parseSubmodulePatch(`${PLAIN_CHANGED}${PLAIN_ADDED}${PLAIN_REMOVED}`)
    expect(entries.map((entry) => entry.path)).toEqual(["vendor/lib", "other/lib", "old/lib"])
    expect(entries.map((entry) => entry.status)).toEqual(["changed", "added", "removed"])
  })

  it("reads CRLF patches", () => {
    const crlf = PLAIN_CHANGED.replace(/\n/g, "\r\n")
    expect(parseSubmodulePatch(crlf)).toEqual([
      { path: "vendor/lib", oldSha: OLD, newSha: NEW, status: "changed" },
    ])
  })

  it("ignores unrelated hunks in the same patch", () => {
    expect(parseSubmodulePatch(PLAIN_MIXED)).toEqual([
      { path: "vendor/lib", oldSha: OLD, newSha: NEW, status: "changed" },
    ])
  })

  it("parses the --submodule=log shape for changed, added and removed", () => {
    expect(parseSubmodulePatch(LOG_MIXED)).toEqual([
      { path: "vendor/lib", oldSha: "b1772fe", newSha: "7e0ffba", status: "changed" },
      { path: "other/lib", oldSha: null, newSha: "b1772fe", status: "added" },
      { path: "old/lib", oldSha: "7e0ffba", newSha: null, status: "removed" },
    ])
  })

  it("ignores the preceding .gitmodules hunk in a real --submodule=log patch", () => {
    const patch = `diff --git a/.gitmodules b/.gitmodules
index a830aa2..b9a295d 100644
--- a/.gitmodules
+++ b/.gitmodules
@@ -1,3 +1,3 @@
 [submodule "vendor/lib"]
 	path = vendor/lib
+[submodule "other/lib"]
Submodule other/lib 0000000...b1772fe (new submodule)
Submodule vendor/lib 7e0ffba...0000000 (submodule deleted)
`
    expect(parseSubmodulePatch(patch)).toEqual([
      { path: "other/lib", oldSha: null, newSha: "b1772fe", status: "added" },
      { path: "vendor/lib", oldSha: "7e0ffba", newSha: null, status: "removed" },
    ])
  })

  it("parses a three-dot log header marked commits-not-present", () => {
    const patch = "Submodule vendor/lib b1772fe...7e0ffba (commits not present)\n"
    expect(parseSubmodulePatch(patch)).toEqual([
      { path: "vendor/lib", oldSha: "b1772fe", newSha: "7e0ffba", status: "changed" },
    ])
  })

  it("unquotes a submodule path with spaces", () => {
    const patch = `Submodule "dir with space/lib" b1772fe..7e0ffba:\n  > one commit\n`
    expect(parseSubmodulePatch(patch)[0]).toEqual({
      path: "dir with space/lib",
      oldSha: "b1772fe",
      newSha: "7e0ffba",
      status: "changed",
    })
  })

  it("returns nothing for a patch with no submodules", () => {
    expect(parseSubmodulePatch(PLAIN_MIXED.split(PLAIN_CHANGED)[0])).toEqual([])
    expect(parseSubmodulePatch("")).toEqual([])
  })
})

describe("isSubmodulePath", () => {
  it("recognises a parsed file holding a Subproject commit line", () => {
    expect(isSubmodulePath(submoduleFile("vendor/lib"))).toBe(true)
  })

  it("recognises a mode 160000 marker when the file carries one", () => {
    const file = { ...normalFile("vendor/lib"), mode: "160000" } as DiffFile
    expect(isSubmodulePath(file)).toBe(true)
  })

  it("rejects a normal file and a missing file", () => {
    expect(isSubmodulePath(normalFile("src/app.ts"))).toBe(false)
    expect(isSubmodulePath(undefined)).toBe(false)
  })
})

describe("submoduleRange", () => {
  it("parses git log --oneline output", () => {
    const output = "7e0ffba third commit in submodule\n9aa11bb fix the thing\n"
    expect(submoduleRange(output)).toEqual({
      commits: [
        { sha: "7e0ffba", subject: "third commit in submodule" },
        { sha: "9aa11bb", subject: "fix the thing" },
      ],
      count: 2,
    })
  })

  it("keeps the subject intact when it contains spaces", () => {
    expect(submoduleRange("abc1234 chore: bump deps and docs\n").commits[0]).toEqual({
      sha: "abc1234",
      subject: "chore: bump deps and docs",
    })
  })

  it("returns an empty range for empty or blank output", () => {
    expect(submoduleRange("")).toEqual({ commits: [], count: 0 })
    expect(submoduleRange("\n  \n")).toEqual({ commits: [], count: 0 })
  })
})

describe("describeSubmodule", () => {
  it("prints path, short shas and a plural count", () => {
    const line = describeSubmodule({
      path: "vendor/lib",
      oldSha: OLD,
      newSha: NEW,
      range: { commits: [], count: 3 },
    })
    expect(line).toBe("vendor/lib b1772fe \u2192 7e0ffba (3 commits)")
  })

  it("uses the singular for one commit", () => {
    const line = describeSubmodule({
      path: "vendor/lib",
      oldSha: OLD,
      newSha: NEW,
      range: { commits: [{ sha: "7e0ffba", subject: "one" }], count: 1 },
    })
    expect(line).toBe("vendor/lib b1772fe \u2192 7e0ffba (1 commit)")
  })

  it("keeps a short sha as-is and names a missing side", () => {
    const line = describeSubmodule({
      path: "other/lib",
      oldSha: "abc123",
      newSha: null,
      range: { commits: [], count: 0 },
    })
    expect(line).toBe("other/lib abc123 \u2192 0000000 (0 commits)")
  })

  it("omits the count when no range was read", () => {
    const line = describeSubmodule({ path: "vendor/lib", oldSha: OLD, newSha: NEW })
    expect(line).toBe("vendor/lib b1772fe \u2192 7e0ffba")
  })
})

describe("readSubmoduleRange", () => {
  it("runs git log over old..new with the injected seam", async () => {
    const calls: { args: string[]; cwd: string }[] = []
    const run: RunGit = async (args, cwd) => {
      calls.push({ args, cwd })
      return "7e0ffba third commit in submodule\n"
    }

    const result = await readSubmoduleRange({ cwd: "/repo", oldSha: OLD, newSha: NEW, run })

    expect(result).toEqual({
      ok: true,
      range: { commits: [{ sha: "7e0ffba", subject: "third commit in submodule" }], count: 1 },
    })
    expect(calls).toEqual([{ args: ["log", "--oneline", "--no-decorate", `${OLD}..${NEW}`], cwd: "/repo" }])
  })

  it("fails typed and never calls git when a side is missing", async () => {
    const calls: string[][] = []
    const run: RunGit = async (args) => {
      calls.push(args)
      return ""
    }

    const result = await readSubmoduleRange({ cwd: "/repo", oldSha: null, newSha: NEW, run })

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.code).toBe("missing-range")
    expect(calls).toEqual([])
  })

  it("fails typed when git cannot resolve the range", async () => {
    const run: RunGit = async () => {
      throw new Error("fatal: bad revision 'b1772fe..7e0ffba'")
    }

    const result = await readSubmoduleRange({ cwd: "/repo", oldSha: OLD, newSha: NEW, run })

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.code).toBe("range-failed")
      expect(result.message).toContain("b1772fe..7e0ffba")
      expect(result.message).toContain("fetch")
    }
  })
})
