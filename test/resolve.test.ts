import { describe, expect, it } from "bun:test"
import {
  editorCommand,
  editorFromEnv,
  editorTarget,
  importsInFile,
  openInEditor,
  parseImports,
  resolveImportsInDiff,
  resolveSpecifier,
  spawnInheritedEditor,
  type EditorRun,
} from "../src/resolve"
import type { FoldedRow } from "../src/review/model"
import type { DiffFile, DiffLine } from "../src/types"

function diffFile(path: string, lines: { kind: "context" | "add" | "del"; text: string }[]): DiffFile {
  let oldNo = 0
  let newNo = 0
  const parsed: DiffLine[] = lines.map((line) => {
    if (line.kind === "del") return { kind: "del", text: line.text, oldNo: ++oldNo, newNo: null }
    if (line.kind === "add") return { kind: "add", text: line.text, oldNo: null, newNo: ++newNo }
    return { kind: "context", text: line.text, oldNo: ++oldNo, newNo: ++newNo }
  })
  return {
    path,
    oldPath: path,
    status: "modified",
    additions: lines.filter((line) => line.kind === "add").length,
    deletions: lines.filter((line) => line.kind === "del").length,
    hunks: [{ header: "@@ -1 +1 @@", oldStart: 1, newStart: 1, lines: parsed }],
    binary: false,
  }
}

describe("parseImports", () => {
  it("reads a default import from double quotes", () => {
    expect(parseImports('import a from "./a"')).toEqual([{ specifier: "./a", kind: "import" }])
  })

  it("reads a named import across several lines", () => {
    const text = 'import {\n  one,\n  two,\n} from "./two"'
    expect(parseImports(text)).toEqual([{ specifier: "./two", kind: "import" }])
  })

  it("reads side-effect, type and single-quote imports", () => {
    const text = ['import "./side"', "import type { T } from './types'", "import x from './x'"].join("\n")
    expect(parseImports(text)).toEqual([
      { specifier: "./side", kind: "import" },
      { specifier: "./types", kind: "import" },
      { specifier: "./x", kind: "import" },
    ])
  })

  it("reads require with double, single and backtick quotes", () => {
    const text = 'const a = require("./a")\nconst b = require(\'./b\')\nconst c = require(`./c`)'
    expect(parseImports(text)).toEqual([
      { specifier: "./a", kind: "require" },
      { specifier: "./b", kind: "require" },
      { specifier: "./c", kind: "require" },
    ])
  })

  it("reads dynamic import with whitespace", () => {
    expect(parseImports('const a = import ( "./lazy" )')).toEqual([
      { specifier: "./lazy", kind: "dynamic" },
    ])
  })

  it("reads python from and plain imports", () => {
    const text = ["from .pkg import one, two", "import os", "import os.path, sys as system"].join("\n")
    expect(parseImports(text)).toEqual([
      { specifier: ".pkg", kind: "from" },
      { specifier: "os", kind: "import" },
      { specifier: "os.path", kind: "import" },
      { specifier: "sys", kind: "import" },
    ])
  })

  it("reads a single go import with an alias and a dot import", () => {
    const text = ['import "fmt"', 'import t "html/template"', 'import . "embed"', 'import _ "net/http/pprof"'].join("\n")
    expect(parseImports(text)).toEqual([
      { specifier: "fmt", kind: "go" },
      { specifier: "html/template", kind: "go" },
      { specifier: "embed", kind: "go" },
      { specifier: "net/http/pprof", kind: "go" },
    ])
  })

  it("reads a go import block with aliases and backticks", () => {
    const text = ['import (', '  "fmt"', '  alias "example.com/pkg"', '  _ `example.com/side`', ')'].join("\n")
    expect(parseImports(text)).toEqual([
      { specifier: "fmt", kind: "go" },
      { specifier: "example.com/pkg", kind: "go" },
      { specifier: "example.com/side", kind: "go" },
    ])
  })

  it("reads rust use paths and grouped use trees", () => {
    const text = ["use crate::foo::Bar;", "use std::{fmt, io};", "pub use crate::baz::*;"].join("\n")
    expect(parseImports(text)).toEqual([
      { specifier: "crate::foo::Bar", kind: "use" },
      { specifier: "std", kind: "use" },
      { specifier: "crate::baz", kind: "use" },
    ])
  })

  it("dedupes the same specifier and keeps the first kind", () => {
    const text = 'import a from "./a"\nimport b from "./a"\nconst c = require("./a")'
    expect(parseImports(text)).toEqual([{ specifier: "./a", kind: "import" }])
  })

  it("returns nothing for empty or import-free text", () => {
    expect(parseImports("")).toEqual([])
    expect(parseImports("const a = 1\nprint(a)")).toEqual([])
  })
})

describe("resolveSpecifier", () => {
  const files = [
    "src/a.ts",
    "src/b.ts",
    "src/c.tsx",
    "src/dir/index.ts",
    "src/lib/x.ts",
    "src/shared/x.ts",
    "src/café.ts",
    "app/components/button.tsx",
    "pkg/mod.py",
  ]

  it("matches a specifier that already names a diff path", () => {
    expect(resolveSpecifier("./b.ts", "src/a.ts", files)).toEqual({ path: "src/b.ts", reason: "exact" })
  })

  it("adds a missing TypeScript extension", () => {
    expect(resolveSpecifier("./b", "src/a.ts", files)).toEqual({ path: "src/b.ts", reason: "extension" })
  })

  it("tries jsx and falls through the extension list", () => {
    expect(resolveSpecifier("./c", "src/a.ts", files)).toEqual({ path: "src/c.tsx", reason: "extension" })
  })

  it("resolves a directory to its index file", () => {
    expect(resolveSpecifier("./dir", "src/a.ts", files)).toEqual({ path: "src/dir/index.ts", reason: "index" })
  })

  it("resolves an index through a trailing slash", () => {
    expect(resolveSpecifier("./dir/", "src/a.ts", files)).toEqual({ path: "src/dir/index.ts", reason: "index" })
  })

  it("resolves a parent-relative import", () => {
    expect(resolveSpecifier("../shared/x", "src/ui/a.ts", files)).toEqual({
      path: "src/shared/x.ts",
      reason: "extension",
    })
  })

  it("resolves the @ alias to src by default", () => {
    expect(resolveSpecifier("@/lib/x", "src/a.ts", files)).toEqual({ path: "src/lib/x.ts", reason: "alias" })
  })

  it("resolves the ~ alias to src by default", () => {
    expect(resolveSpecifier("~/lib/x", "src/a.ts", files)).toEqual({ path: "src/lib/x.ts", reason: "alias" })
  })

  it("takes an alias target from the options", () => {
    const options = { aliases: { "@": "app" } }
    expect(resolveSpecifier("@/components/button", "src/a.ts", files, options)).toEqual({
      path: "app/components/button.tsx",
      reason: "alias",
    })
  })

  it("keeps the alias reason when the alias also needs an extension", () => {
    expect(resolveSpecifier("@/dir", "src/a.ts", files)).toEqual({ path: "src/dir/index.ts", reason: "alias" })
  })

  it("resolves an exact bare path that is already in the diff", () => {
    expect(resolveSpecifier("pkg/mod.py", "src/a.ts", files)).toEqual({ path: "pkg/mod.py", reason: "exact" })
  })

  it("resolves a python extensionless module in the diff", () => {
    expect(resolveSpecifier("./mod", "pkg/main.py", files)).toEqual({ path: "pkg/mod.py", reason: "extension" })
  })

  it("returns null for a package name outside the diff", () => {
    expect(resolveSpecifier("react", "src/a.ts", files)).toBeNull()
  })

  it("returns null when the specifier escapes the repository", () => {
    expect(resolveSpecifier("../../../outside", "src/a.ts", files)).toBeNull()
  })

  it("keeps unicode path segments intact", () => {
    expect(resolveSpecifier("./café", "src/a.ts", files)).toEqual({
      path: "src/café.ts",
      reason: "extension",
    })
  })

  it("returns null for an empty specifier", () => {
    expect(resolveSpecifier("", "src/a.ts", files)).toBeNull()
    expect(resolveSpecifier("   ", "src/a.ts", files)).toBeNull()
  })
})

describe("importsInFile", () => {
  const files = ["src/a.ts", "src/b.ts", "src/dir/index.ts"]

  it("reads added and context lines on the new side", () => {
    const file = diffFile("src/a.ts", [
      { kind: "context", text: 'import b from "./b"' },
      { kind: "add", text: 'import c from "./c"' },
    ])
    expect(importsInFile(file, files)).toEqual([
      { specifier: "./b", kind: "import", to: "src/b.ts" },
      { specifier: "./c", kind: "import", to: null },
    ])
  })

  it("ignores deleted lines", () => {
    const file = diffFile("src/a.ts", [
      { kind: "del", text: 'import gone from "./gone"' },
      { kind: "add", text: 'import b from "./b"' },
    ])
    expect(importsInFile(file, files)).toEqual([{ specifier: "./b", kind: "import", to: "src/b.ts" }])
  })

  it("dedupes repeated imports of the same specifier", () => {
    const file = diffFile("src/a.ts", [
      { kind: "context", text: 'import b from "./b"' },
      { kind: "add", text: 'import { b } from "./b"' },
    ])
    expect(importsInFile(file, files)).toHaveLength(1)
  })

  it("resolves a directory import to its index", () => {
    const file = diffFile("src/a.ts", [{ kind: "add", text: 'import dir from "./dir"' }])
    expect(importsInFile(file, files)).toEqual([
      { specifier: "./dir", kind: "import", to: "src/dir/index.ts" },
    ])
  })

  it("returns nothing for a file with no lines", () => {
    expect(importsInFile(diffFile("src/a.ts", []), files)).toEqual([])
  })
})

describe("resolveImportsInDiff", () => {
  it("links imports across files", () => {
    const files = [
      diffFile("src/a.ts", [{ kind: "add", text: 'import b from "./b"' }]),
      diffFile("src/b.ts", [{ kind: "add", text: 'import a from "./a"' }]),
      diffFile("src/c.ts", [{ kind: "add", text: 'import x from "react"' }]),
    ]
    expect(resolveImportsInDiff(files)).toEqual([
      { from: "src/a.ts", specifier: "./b", to: "src/b.ts" },
      { from: "src/b.ts", specifier: "./a", to: "src/a.ts" },
    ])
  })

  it("caps the number of links", () => {
    const files = [
      diffFile("src/a.ts", [
        { kind: "add", text: 'import b from "./b"' },
        { kind: "add", text: 'import c from "./c"' },
        { kind: "add", text: 'import d from "./d"' },
      ]),
      diffFile("src/b.ts", []),
      diffFile("src/c.ts", []),
      diffFile("src/d.ts", []),
    ]
    expect(resolveImportsInDiff(files, { limit: 2 })).toHaveLength(2)
    expect(resolveImportsInDiff(files, { limit: 0 })).toEqual([])
  })

  it("returns nothing for an empty diff", () => {
    expect(resolveImportsInDiff([])).toEqual([])
  })
})

describe("editorCommand", () => {
  const base = { path: "src/a.ts", line: 12, column: 5 }

  it("uses --goto for code", () => {
    expect(editorCommand({ editor: "code", ...base })).toEqual({
      file: "code",
      args: ["--goto", "src/a.ts:12:5"],
    })
  })

  it("uses a +line:col argument for nvim", () => {
    expect(editorCommand({ editor: "nvim", ...base })).toEqual({
      file: "nvim",
      args: ["+12:5", "src/a.ts"],
    })
  })

  it("uses a +line:col argument for vim", () => {
    expect(editorCommand({ editor: "vim", ...base })).toEqual({
      file: "vim",
      args: ["+12:5", "src/a.ts"],
    })
  })

  it("uses a path:line:col argument for hx", () => {
    expect(editorCommand({ editor: "hx", ...base })).toEqual({
      file: "hx",
      args: ["src/a.ts:12:5"],
    })
  })

  it("uses a +line:col argument for emacs", () => {
    expect(editorCommand({ editor: "emacs", ...base })).toEqual({
      file: "emacs",
      args: ["+12:5", "src/a.ts"],
    })
  })

  it("uses a path:line:col argument for subl", () => {
    expect(editorCommand({ editor: "subl", ...base })).toEqual({
      file: "subl",
      args: ["src/a.ts:12:5"],
    })
  })

  it("omits the column when none is given", () => {
    expect(editorCommand({ editor: "code", path: "src/a.ts", line: 12 })).toEqual({
      file: "code",
      args: ["--goto", "src/a.ts:12"],
    })
    expect(editorCommand({ editor: "nvim", path: "src/a.ts", line: 12 })).toEqual({
      file: "nvim",
      args: ["+12", "src/a.ts"],
    })
  })

  it("recognises an editor by its absolute path", () => {
    expect(editorCommand({ editor: "/opt/homebrew/bin/nvim", ...base })).toEqual({
      file: "/opt/homebrew/bin/nvim",
      args: ["+12:5", "src/a.ts"],
    })
  })

  it("passes just the path to an unknown editor", () => {
    expect(editorCommand({ editor: "nano", ...base })).toEqual({ file: "nano", args: ["src/a.ts"] })
  })

  it("keeps flags that a known editor carries", () => {
    expect(editorCommand({ editor: "code --wait", ...base })).toEqual({
      file: "code",
      args: ["--wait", "--goto", "src/a.ts:12:5"],
    })
  })

  it("keeps unicode paths as one argument", () => {
    expect(editorCommand({ editor: "hx", path: "src/café.ts", line: 2, column: 3 })).toEqual({
      file: "hx",
      args: ["src/café.ts:2:3"],
    })
  })
})

describe("editorFromEnv", () => {
  it("prefers GITREVIEW_EDITOR over VISUAL and EDITOR", () => {
    expect(editorFromEnv({ GITREVIEW_EDITOR: "nvim", VISUAL: "code", EDITOR: "vi" })).toEqual({
      ok: true,
      editor: "nvim",
      source: "GITREVIEW_EDITOR",
    })
  })

  it("prefers VISUAL over EDITOR when GITREVIEW_EDITOR is unset", () => {
    expect(editorFromEnv({ VISUAL: "code", EDITOR: "vi" })).toEqual({
      ok: true,
      editor: "code",
      source: "VISUAL",
    })
  })

  it("uses EDITOR when the two higher variables are unset", () => {
    expect(editorFromEnv({ EDITOR: "hx" })).toEqual({ ok: true, editor: "hx", source: "EDITOR" })
  })

  it("falls back to vi when no editor variable is set", () => {
    expect(editorFromEnv({})).toEqual({ ok: true, editor: "vi", source: "fallback" })
  })

  it("trims surrounding whitespace from a value that carries flags", () => {
    expect(editorFromEnv({ GITREVIEW_EDITOR: "  code --wait  " })).toEqual({
      ok: true,
      editor: "code --wait",
      source: "GITREVIEW_EDITOR",
    })
  })

  it("rejects an empty GITREVIEW_EDITOR instead of falling through to VISUAL", () => {
    const choice = editorFromEnv({ GITREVIEW_EDITOR: "", VISUAL: "code" })
    expect(choice.ok).toBe(false)
    if (choice.ok) return
    expect(choice.code).toBe("empty-editor")
    expect(choice.message).toContain("GITREVIEW_EDITOR")
    expect(choice.message).toContain("empty")
  })

  it("rejects a whitespace-only VISUAL and names the variable", () => {
    const choice = editorFromEnv({ VISUAL: "   ", EDITOR: "vi" })
    expect(choice.ok).toBe(false)
    if (choice.ok) return
    expect(choice.code).toBe("empty-editor")
    expect(choice.message).toContain("VISUAL")
  })

  it("does not treat a missing variable as empty", () => {
    expect(editorFromEnv({ VISUAL: undefined, EDITOR: "vi" })).toEqual({
      ok: true,
      editor: "vi",
      source: "EDITOR",
    })
  })
})

describe("editorTarget", () => {
  const file = diffFile("src/a.ts", [])

  const lineRow = (line: DiffLine): FoldedRow => ({ kind: "line", line, runs: null, comments: [] })

  it("returns the path and new-side line for an added line", () => {
    const row = lineRow({ kind: "add", text: "x", oldNo: null, newNo: 7 })
    expect(editorTarget(file, row)).toEqual({ path: "src/a.ts", line: 7 })
  })

  it("returns the new-side number for a context line", () => {
    const row = lineRow({ kind: "context", text: "x", oldNo: 3, newNo: 9 })
    expect(editorTarget(file, row)).toEqual({ path: "src/a.ts", line: 9 })
  })

  it("returns null for a deleted line", () => {
    const row = lineRow({ kind: "del", text: "x", oldNo: 4, newNo: null })
    expect(editorTarget(file, row)).toBeNull()
  })

  it("returns null for a fold row", () => {
    expect(editorTarget(file, { kind: "fold", hidden: 12, afterLine: 3 })).toBeNull()
  })

  it("returns null for a hunk header row", () => {
    expect(editorTarget(file, { kind: "hunk", header: "@@ -1 +1 @@" })).toBeNull()
  })

  it("returns null when there is no file or no row", () => {
    expect(editorTarget(undefined, lineRow({ kind: "add", text: "x", oldNo: null, newNo: 1 }))).toBeNull()
    expect(editorTarget(file, undefined)).toBeNull()
  })
})

describe("spawnInheritedEditor", () => {
  it("runs an absolute executable path and reports its exit code", async () => {
    const result = await spawnInheritedEditor({ file: "/usr/bin/true", args: [] })
    expect(result).toEqual({ code: 0, stderr: "" })
  })

  it("reports 127 for a missing absolute path", async () => {
    const result = await spawnInheritedEditor({ file: "/nonexistent/gitreview-editor", args: [] })
    expect(result.code).toBe(127)
    expect(result.stderr).toContain("/nonexistent/gitreview-editor")
  })
})

describe("openInEditor", () => {
  it("runs the editor command through the seam", async () => {
    const calls: { file: string; args: string[] }[] = []
    const run: EditorRun = async (command) => {
      calls.push(command)
      return { code: 0, stderr: "" }
    }
    const result = await openInEditor({
      editor: "code",
      path: "src/a.ts",
      line: 3,
      column: 2,
      run,
    })
    expect(result.ok).toBe(true)
    expect(calls).toEqual([{ file: "code", args: ["--goto", "src/a.ts:3:2"] }])
  })

  it("returns a typed failure when the editor exits non-zero", async () => {
    const result = await openInEditor({
      editor: "code",
      path: "src/a.ts",
      line: 3,
      run: async () => ({ code: 1, stderr: "no such display" }),
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe("failed")
    expect(result.message).toContain("code")
    expect(result.message).toContain("src/a.ts")
    expect(result.message).toContain("no such display")
  })

  it("returns a typed failure when the runner throws", async () => {
    const result = await openInEditor({
      editor: "nvim",
      path: "src/a.ts",
      line: 3,
      run: async () => {
        throw new Error("spawn nvim ENOENT")
      },
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe("failed")
    expect(result.message).toContain("spawn nvim ENOENT")
  })

  it("rejects a bad line without calling the runner", async () => {
    let called = false
    const result = await openInEditor({
      editor: "code",
      path: "src/a.ts",
      line: 0,
      run: async () => {
        called = true
        return { code: 0, stderr: "" }
      },
    })
    expect(called).toBe(false)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe("invalid-line")
    expect(result.message).toContain("line 0")
  })

  it("rejects an empty path without calling the runner", async () => {
    let called = false
    const result = await openInEditor({
      editor: "code",
      path: "",
      line: 1,
      run: async () => {
        called = true
        return { code: 0, stderr: "" }
      },
    })
    expect(called).toBe(false)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe("invalid-path")
  })
})
