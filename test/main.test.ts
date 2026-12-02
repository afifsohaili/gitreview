import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

const bin = path.join(import.meta.dir, "..", "bin", "gitreview.ts")
const dirs: string[] = []

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function cli(args: string[], cwd: string): Promise<{ code: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn(["bun", "run", bin, ...args], { cwd, stdout: "pipe", stderr: "pipe" })
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ])
  return { code: await proc.exited, stdout, stderr }
}

describe("gitreview cli", () => {
  test("--version exits 0 and names the tool", async () => {
    const result = await cli(["--version"], process.cwd())
    expect(result.code).toBe(0)
    expect(result.stdout).toMatch(/^gitreview \d+\.\d+\.\d+/)
  })

  test("--help exits 0 and lists flags", async () => {
    const result = await cli(["--help"], process.cwd())
    expect(result.code).toBe(0)
    expect(result.stdout).toContain("--staged")
    expect(result.stdout).toContain("--json")
  })

  test("an unknown flag exits 2 with a gitreview line", async () => {
    const result = await cli(["--bogus"], process.cwd())
    expect(result.code).toBe(2)
    expect(result.stderr).toContain("gitreview:")
  })

  test("outside a repository it prints one line, no stack, and exits 1", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "gitreview-cli-"))
    dirs.push(dir)
    const result = await cli([], dir)
    expect(result.code).toBe(1)
    expect(result.stderr).toContain("gitreview:")
    expect(result.stderr).not.toContain("    at ")
    expect(result.stderr.trim().split("\n")).toHaveLength(1)
  })
})
