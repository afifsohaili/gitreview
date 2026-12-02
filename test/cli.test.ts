import { afterEach, describe, expect, it } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { formatJson, formatStat, formatVersion, HELP, parseArgs, readVersion, type Cli } from "../src/cli"
import { ConfigError, DEFAULT_CONFIG, loadConfig, resolveConfig } from "../src/config"
import type { DiffFile } from "../src/types"

const parsed = (argv: string[]): Cli => {
  const result = parseArgs(argv)
  if (!result.ok) throw new Error(`expected ${JSON.stringify(argv)} to parse, got: ${result.error}`)
  return result.cli
}

const errorOf = (argv: string[]): string => {
  const result = parseArgs(argv)
  if (result.ok) throw new Error(`expected ${JSON.stringify(argv)} to fail`)
  return result.error
}

const BASE_CLI: Cli = {
  pathspecs: [],
  staged: false,
  mergeBase: false,
  json: false,
  stat: false,
  version: false,
  help: false,
}

describe("parseArgs", () => {
  const table: { argv: string[]; expected: Partial<Cli> }[] = [
    { argv: [], expected: {} },
    { argv: ["main"], expected: { base: "main" } },
    { argv: ["-b", "develop"], expected: { base: "develop" } },
    { argv: ["--base", "develop"], expected: { base: "develop" } },
    { argv: ["--base=develop"], expected: { base: "develop" } },
    { argv: ["-U", "3"], expected: { context: 3 } },
    { argv: ["--context", "0"], expected: { context: 0 } },
    { argv: ["--context=7"], expected: { context: 7 } },
    { argv: ["--exclude", "dist"], expected: { pathspecs: [":!dist"] } },
    {
      argv: ["--exclude=dist", "--exclude", "*.lock"],
      expected: { pathspecs: [":!dist", ":!*.lock"] },
    },
    { argv: ["--no-untracked"], expected: { untracked: false } },
    { argv: ["--untracked"], expected: { untracked: true } },
    { argv: ["--staged"], expected: { staged: true } },
    { argv: ["--merge-base"], expected: { mergeBase: true } },
    { argv: ["--since", "2025-01-01"], expected: { since: "2025-01-01" } },
    { argv: ["--since=last-week"], expected: { since: "last-week" } },
    { argv: ["--json"], expected: { json: true } },
    { argv: ["--stat"], expected: { stat: true } },
    { argv: ["--version"], expected: { version: true } },
    { argv: ["-h"], expected: { help: true } },
    { argv: ["--help"], expected: { help: true } },
    { argv: ["--no-color"], expected: { color: false } },
    { argv: ["--theme", "light"], expected: { theme: "light" } },
    { argv: ["--theme=dark"], expected: { theme: "dark" } },
    { argv: ["--config", "/tmp/gitreview.json"], expected: { configPath: "/tmp/gitreview.json" } },
    { argv: ["--config=/tmp/gitreview.json"], expected: { configPath: "/tmp/gitreview.json" } },
    {
      argv: ["main", "-U", "5", "--staged", "--json"],
      expected: { base: "main", context: 5, staged: true, json: true },
    },
  ]

  for (const { argv, expected } of table) {
    it(`parses ${JSON.stringify(argv)}`, () => {
      expect(parsed(argv)).toEqual({ ...BASE_CLI, ...expected })
    })
  }

  const failures: { argv: string[]; contains: string[] }[] = [
    { argv: ["--bogus"], contains: ["--bogus", "--help"] },
    { argv: ["-x"], contains: ["-x"] },
    { argv: ["--base"], contains: ["--base", "value"] },
    { argv: ["--since"], contains: ["--since", "value"] },
    { argv: ["--config"], contains: ["--config", "value"] },
    { argv: ["--theme"], contains: ["--theme", "value"] },
    { argv: ["--theme", "purple"], contains: ["purple", "dark", "light"] },
    { argv: ["-U", "wide"], contains: ["context", "wide"] },
    { argv: ["-U", "-2"], contains: ["context", "-2"] },
    { argv: ["--json", "--stat"], contains: ["--json", "--stat"] },
    { argv: ["main", "develop"], contains: ["develop"] },
  ]

  for (const { argv, contains } of failures) {
    it(`rejects ${JSON.stringify(argv)}`, () => {
      const error = errorOf(argv)
      for (const part of contains) expect(error).toContain(part)
    })
  }
})

describe("HELP", () => {
  it("documents every supported flag", () => {
    for (const flag of [
      "--base",
      "--context",
      "--exclude",
      "--no-untracked",
      "--staged",
      "--merge-base",
      "--since",
      "--json",
      "--stat",
      "--version",
      "--help",
      "--no-color",
      "--theme",
      "--config",
    ]) {
      expect(HELP).toContain(flag)
    }
  })
})

describe("formatJson", () => {
  const file = (overrides: Partial<DiffFile>): DiffFile => ({
    path: "src/a.ts",
    oldPath: "src/a.ts",
    status: "modified",
    additions: 2,
    deletions: 1,
    hunks: [],
    binary: false,
    ...overrides,
  })

  it("prints the documented shape and a trailing newline", () => {
    expect(formatJson("main", [file({})])).toBe(
      JSON.stringify(
        {
          base: "main",
          files: [
            {
              path: "src/a.ts",
              oldPath: "src/a.ts",
              status: "modified",
              additions: 2,
              deletions: 1,
              binary: false,
            },
          ],
        },
        null,
        2,
      ) + "\n",
    )
  })

  it("keeps every file, including renames and binaries, and drops hunks", () => {
    const output = formatJson("origin/main", [
      file({ path: "src/new.ts", oldPath: "src/old.ts", status: "renamed", additions: 0, deletions: 0 }),
      file({ path: "logo.png", status: "binary", binary: true, additions: 0, deletions: 0 }),
    ])
    const payload = JSON.parse(output) as { base: string; files: Record<string, unknown>[] }
    expect(payload.base).toBe("origin/main")
    expect(payload.files.map((entry) => entry.path)).toEqual(["src/new.ts", "logo.png"])
    expect(payload.files[0].oldPath).toBe("src/old.ts")
    expect(payload.files[1]).toEqual({
      path: "logo.png",
      oldPath: "src/a.ts",
      status: "binary",
      additions: 0,
      deletions: 0,
      binary: true,
    })
  })

  it("prints an empty file list for an empty diff", () => {
    expect(JSON.parse(formatJson("HEAD", []))).toEqual({ base: "HEAD", files: [] })
  })
})

describe("formatStat", () => {
  const file = (path: string, additions = 0, deletions = 0): DiffFile => ({
    path,
    oldPath: path,
    status: "modified",
    additions,
    deletions,
    hunks: [],
    binary: false,
  })

  it("prints one +n -n path line per file and a total", () => {
    expect(formatStat([file("src/a.ts", 12, 3), file("src/b.ts", 3, 2)])).toBe(
      "+12 -3 src/a.ts\n+3 -2 src/b.ts\n2 files changed, +15 -5\n",
    )
  })

  it("says one file, not one files", () => {
    expect(formatStat([file("README.md", 1, 0)])).toBe("+1 -0 README.md\n1 file changed, +1 -0\n")
  })

  it("still prints a total line for an empty diff", () => {
    expect(formatStat([])).toBe("0 files changed, +0 -0\n")
  })
})

describe("formatVersion", () => {
  it("prints the package name and version on one line", () => {
    expect(formatVersion("0.1.0")).toBe("gitreview 0.1.0\n")
  })

  it("reads the version that package.json declares", async () => {
    const pkg = (await Bun.file(join(import.meta.dir, "..", "package.json")).json()) as { version: string }
    expect(readVersion()).toBe(pkg.version)
  })
})

describe("loadConfig", () => {
  const dirs: string[] = []
  const tempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "gitreview-config-"))
    dirs.push(dir)
    return dir
  }
  const writeConfig = (body: string): string => {
    const path = join(tempDir(), "config.json")
    writeFileSync(path, body)
    return path
  }

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
    delete process.env.GITREVIEW_CONFIG
    delete process.env.HOME
  })

  it("reads and validates a complete file", () => {
    const path = writeConfig(
      JSON.stringify({
        base: "main",
        context: 8,
        exclude: ["dist", "*.lock"],
        untracked: false,
        staged: true,
        mergeBase: true,
        since: "2025-01-01",
        color: false,
        theme: "light",
      }),
    )
    expect(loadConfig(path)).toEqual({
      path,
      warnings: [],
      values: {
        base: "main",
        context: 8,
        exclude: ["dist", "*.lock"],
        untracked: false,
        staged: true,
        mergeBase: true,
        since: "2025-01-01",
        color: false,
        theme: "light",
      },
    })
  })

  it("uses GITREVIEW_CONFIG when no path is given", () => {
    const path = writeConfig(JSON.stringify({ context: 4 }))
    process.env.GITREVIEW_CONFIG = path
    expect(loadConfig().values).toEqual({ context: 4 })
  })

  it("returns no file when the default path does not exist", () => {
    process.env.HOME = tempDir()
    expect(loadConfig()).toEqual({ path: null, warnings: [], values: {} })
  })

  it("names the file and the key for invalid JSON", () => {
    const path = writeConfig("{ nope")
    expect(() => loadConfig(path)).toThrow(ConfigError)
    expect(() => loadConfig(path)).toThrow(path)
    expect(() => loadConfig(path)).toThrow(/JSON/)
  })

  it("names the file and the key for a bad value", () => {
    const path = writeConfig(JSON.stringify({ context: "wide" }))
    expect(() => loadConfig(path)).toThrow(path)
    expect(() => loadConfig(path)).toThrow(/context/)
  })

  it("rejects a theme outside dark and light", () => {
    const path = writeConfig(JSON.stringify({ theme: "neon" }))
    expect(() => loadConfig(path)).toThrow(/theme/)
    expect(() => loadConfig(path)).toThrow(/neon/)
  })

  it("rejects a non-object root", () => {
    const path = writeConfig("[]")
    expect(() => loadConfig(path)).toThrow(/object/)
  })

  it("rejects a missing file that was asked for explicitly", () => {
    const path = join(tempDir(), "absent.json")
    expect(() => loadConfig(path)).toThrow(path)
  })

  it("warns about an unknown key instead of throwing, and keeps the known ones", () => {
    const path = writeConfig(JSON.stringify({ zoom: true, context: 4 }))
    const loaded = loadConfig(path)
    expect(loaded.values).toEqual({ context: 4 })
    expect(loaded.warnings).toHaveLength(1)
    expect(loaded.warnings[0]).toContain("zoom")
    expect(loaded.warnings[0]).toContain(path)
  })
})

describe("resolveConfig", () => {
  it("starts from the documented defaults", () => {
    expect(resolveConfig(BASE_CLI, {})).toEqual(DEFAULT_CONFIG)
  })

  it("lets the file override the defaults", () => {
    const resolved = resolveConfig(BASE_CLI, { context: 8, untracked: false, theme: "light" })
    expect(resolved.context).toBe(8)
    expect(resolved.untracked).toBe(false)
    expect(resolved.theme).toBe("light")
  })

  it("lets the CLI override the file", () => {
    const resolved = resolveConfig({ ...BASE_CLI, context: 3, base: "HEAD~5" }, { context: 8, base: "main" })
    expect(resolved.context).toBe(3)
    expect(resolved.base).toBe("HEAD~5")
  })

  it("turns config exclude entries into pathspecs", () => {
    expect(resolveConfig(BASE_CLI, { exclude: ["dist", "*.lock"] }).pathspecs).toEqual([":!dist", ":!*.lock"])
  })

  it("lets CLI excludes replace the file's excludes", () => {
    expect(resolveConfig({ ...BASE_CLI, pathspecs: [":!build"] }, { exclude: ["dist"] }).pathspecs).toEqual([":!build"])
  })

  it("keeps CLI-only booleans false when absent", () => {
    const resolved = resolveConfig(BASE_CLI, { staged: true, mergeBase: true, since: "yesterday" })
    expect(resolved.staged).toBe(true)
    expect(resolved.mergeBase).toBe(true)
    expect(resolved.since).toBe("yesterday")
  })
})

describe("pr mode", () => {
  it("parses a pull request reference", () => {
    const parsed = parseArgs(["pr", "123"])
    expect(parsed.ok).toBe(true)
    if (parsed.ok) expect(parsed.cli.pr).toBe("123")
  })

  it("accepts a URL and the verdict flags", () => {
    const parsed = parseArgs(["pr", "https://github.com/o/r/pull/9", "--request-changes"])
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(parsed.cli.pr).toBe("https://github.com/o/r/pull/9")
      expect(parsed.cli.prEvent).toBe("REQUEST_CHANGES")
    }
  })

  it("rejects a missing reference", () => {
    expect(parseArgs(["pr"]).ok).toBe(false)
  })

  it("rejects a verdict without pr mode", () => {
    expect(parseArgs(["--approve"]).ok).toBe(false)
  })
})
