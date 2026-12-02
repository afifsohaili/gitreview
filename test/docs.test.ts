import fs from "node:fs"
import path from "node:path"
import { describe, expect, test } from "bun:test"
import { HELP } from "../src/cli"
import { EXTRA_ACTIONS } from "../src/ui/help-model"
import { KEYMAP } from "../src/ui/keymap"
import { KEYMAP_END, KEYMAP_START, keymapTable } from "../scripts/gen-keymap"

const root = path.join(import.meta.dir, "..")
const readmePath = path.join(root, "README.md")
const readme = fs.readFileSync(readmePath, "utf8")
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")) as {
  scripts?: Record<string, string>
  bin?: Record<string, string>
}

function documentedKeyBlock(): string {
  const start = readme.indexOf(KEYMAP_START)
  const end = readme.indexOf(KEYMAP_END)
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`README.md: missing ${KEYMAP_START} / ${KEYMAP_END}; run bun run scripts/gen-keymap.ts`)
  }
  return readme.slice(start + KEYMAP_START.length, end).trim()
}

function cliFlags(): string[] {
  const flags = new Set<string>()
  for (const match of HELP.matchAll(/(?:^|\s)(--[a-z][a-z-]*)/gm)) flags.add(match[1])
  for (const match of HELP.matchAll(/(?:^|\s)(-[bUh])(?=[,\s<])/gm)) flags.add(match[1])
  return [...flags]
}

function bunRunTargets(): string[] {
  return [...readme.matchAll(/bun run ([A-Za-z0-9_./-]+)/g)].map((match) => match[1])
}

function bunxTargets(): string[] {
  return [...readme.matchAll(/bunx ([A-Za-z0-9_./@-]+)/g)].map((match) => match[1])
}

describe("README against the code", () => {
  test("the key block is the generated table", () => {
    expect(documentedKeyBlock()).toBe(keymapTable())
  })

  test("every key and label in KEYMAP and EXTRA_ACTIONS reaches the table", () => {
    const table = keymapTable()
    for (const entry of KEYMAP) {
      expect(table).toContain(entry.label)
      for (const key of entry.keys) expect(table).toContain(`\`${key}\``)
    }
    for (const entry of EXTRA_ACTIONS) {
      expect(table).toContain(entry.label)
      for (const key of entry.keys) expect(table).toContain(`\`${key}\``)
    }
  })

  test("the generator agrees the README is current", () => {
    const result = Bun.spawnSync(["bun", "run", "scripts/gen-keymap.ts", "--check"], { cwd: root })
    expect(result.exitCode).toBe(0)
  })

  test("every CLI flag in HELP appears in the README", () => {
    const flags = cliFlags()
    expect(flags.length).toBeGreaterThanOrEqual(13)
    for (const flag of flags) {
      const seen = new RegExp(`${flag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`).test(readme)
      expect({ flag, seen }).toEqual({ flag, seen: true })
    }
  })

  test("every bun run target exists as a script or a file", () => {
    const targets = bunRunTargets()
    expect(targets.length).toBeGreaterThan(0)
    for (const target of targets) {
      const script = pkg.scripts?.[target]
      const file = fs.existsSync(path.join(root, target))
      expect({ target, known: Boolean(script) || file }).toEqual({ target, known: true })
    }
  })

  test("every bunx target is the package bin or its absolute path", () => {
    const targets = bunxTargets()
    expect(targets.length).toBeGreaterThan(0)
    for (const target of targets) {
      const absolute = target.startsWith("/") || target.startsWith(".")
      if (absolute) {
        expect({ target, bin: target.endsWith("/bin/gitreview.ts") }).toEqual({
          target,
          bin: true,
        })
        expect(pkg.bin?.gitreview).toBe("./bin/gitreview.ts")
      } else {
        expect({ target, known: Boolean(pkg.bin?.[target]) }).toEqual({ target, known: true })
      }
    }
  })

  test("no placeholder work is left", () => {
    expect(readme).not.toMatch(/\b(TODO|TBD)\b/)
  })
})
