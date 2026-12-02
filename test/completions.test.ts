import { describe, expect, test } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import { HELP } from "../src/cli"
import {
  KNOWN_TARGETS,
  hostTarget,
  outfileFor,
  parseBuildArgs,
  versionTransform,
} from "../scripts/build"

const root = path.join(import.meta.dir, "..")

function read(relative: string): string {
  return fs.readFileSync(path.join(root, relative), "utf8")
}

function longFlags(): string[] {
  const found = new Set<string>()
  for (const match of HELP.matchAll(/(?:^|\s)(--[a-z][a-z-]*)/gm)) found.add(match[1])
  return [...found].sort()
}

function mentions(text: string, flag: string): boolean {
  return new RegExp(`${flag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`).test(text)
}

const SHELLS = ["completions/gitreview.zsh", "completions/gitreview.bash", "completions/gitreview.fish"]

const MAN_SECTIONS = [
  "NAME",
  "SYNOPSIS",
  "DESCRIPTION",
  "OPTIONS",
  "KEYS",
  "FILES",
  "ENVIRONMENT",
  "EXIT STATUS",
]

describe("shell completions", () => {
  for (const file of SHELLS) {
    test(`${file} offers every long flag in HELP`, () => {
      const text = read(file)
      const flags = longFlags()
      expect(flags.length).toBeGreaterThanOrEqual(13)
      for (const flag of flags) {
        expect({ file, flag, seen: mentions(text, flag) }).toEqual({ file, flag, seen: true })
        if (file.endsWith(".fish")) {
          expect({ file, flag, declared: text.includes(`-l ${flag.slice(2)}`) }).toEqual({
            file,
            flag,
            declared: true,
          })
        }
      }
    })

    test(`${file} offers the pr and mr subcommands`, () => {
      const text = read(file)
      expect({ file, word: "pr", seen: /\bpr\b/.test(text) }).toEqual({ file, word: "pr", seen: true })
      expect({ file, word: "mr", seen: /\bmr\b/.test(text) }).toEqual({ file, word: "mr", seen: true })
    })
  }
})

describe("man page", () => {
  test("every long flag in HELP is documented", () => {
    const text = read("man/gitreview.1")
    const flags = longFlags()
    for (const flag of flags) {
      expect({ flag, seen: mentions(text, flag) }).toEqual({ flag, seen: true })
    }
  })

  test("every required section is present", () => {
    const text = read("man/gitreview.1")
    for (const section of MAN_SECTIONS) {
      expect({ section, seen: text.includes(`.SH ${section}`) }).toEqual({ section, seen: true })
    }
  })

  test("names both subcommands", () => {
    const text = read("man/gitreview.1")
    expect(text).toContain("pr")
    expect(text).toContain("mr")
  })
})

describe("build targets", () => {
  test("every known target names its platform and architecture", () => {
    expect(KNOWN_TARGETS).toContain("bun-darwin-arm64")
    expect(KNOWN_TARGETS).toContain("bun-linux-x64")
    for (const target of KNOWN_TARGETS) {
      expect({ target, shape: /^bun-(darwin|linux|windows)-(x64|arm64)(-[a-z]+)*$/.test(target) }).toEqual({
        target,
        shape: true,
      })
    }
  })

  test("an unknown target is refused with the list of known targets", () => {
    const result = parseBuildArgs(["bun-nope-x64"])
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toContain("bun-nope-x64")
    for (const target of KNOWN_TARGETS) expect(result.error).toContain(target)
    expect(result.error).toContain("--target")
  })

  test("no target builds for the host", () => {
    const result = parseBuildArgs([])
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const host = hostTarget()
    if (host === null) throw new Error(`this host has no build target: ${process.platform}-${process.arch}`)
    expect(result.target).toBe(host)
  })

  test("--target takes the next argument or an equals form", () => {
    expect(parseBuildArgs(["--target", "bun-linux-x64"])).toEqual({ ok: true, target: "bun-linux-x64" })
    expect(parseBuildArgs(["--target=bun-darwin-x64"])).toEqual({ ok: true, target: "bun-darwin-x64" })
  })

  test("--target without a value fails and says so", () => {
    const result = parseBuildArgs(["--target"])
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain("--target needs a value")
  })

  test("host mapping covers the three shipped platforms", () => {
    expect(hostTarget("darwin", "arm64")).toBe("bun-darwin-arm64")
    expect(hostTarget("linux", "x64")).toBe("bun-linux-x64")
    expect(hostTarget("win32", "x64")).toBe("bun-windows-x64")
    expect(hostTarget("freebsd", "x64")).toBeNull()
  })

  test("windows binaries carry the .exe suffix", () => {
    expect(outfileFor("bun-darwin-arm64")).toBe(path.join("dist", "gitreview"))
    expect(outfileFor("bun-windows-x64")).toBe(path.join("dist", "gitreview.exe"))
  })
})

describe("version inlining", () => {
  test("the real cli readVersion is replaced with the package version", () => {
    const source = read("src/cli.ts")
    const transformed = versionTransform(source, "9.9.9")
    expect(transformed).toContain('return "9.9.9"')
    expect(transformed).toContain("export function readVersion(): string")
    expect(transformed).not.toContain("readFileSync(path, \"utf8\")")
  })

  test("a changed readVersion shape fails loudly instead of shipping the wrong version", () => {
    expect(() => versionTransform("export const readVersion = 1", "0.1.0")).toThrow(/readVersion/)
  })
})

describe("package manifest", () => {
  const pkg = JSON.parse(read("package.json")) as {
    files?: unknown
    scripts?: Record<string, string>
    engines?: Record<string, string>
  }

  test("the files whitelist ships only the tool", () => {
    expect(pkg.files).toEqual(["bin", "src", "dist", "completions", "man", "README.md"])
  })

  test("the files whitelist holds no absolute or parent paths", () => {
    const files = pkg.files as string[]
    for (const entry of files) {
      expect({ entry, absolute: path.isAbsolute(entry) }).toEqual({ entry, absolute: false })
      expect({ entry, parent: entry.startsWith("..") }).toEqual({ entry, parent: false })
    }
  })

  test("the build script and the bun engine are declared", () => {
    expect(pkg.scripts?.build).toBe("bun run scripts/build.ts")
    expect(pkg.engines?.bun).toMatch(/^>=1\.3/)
  })
})
