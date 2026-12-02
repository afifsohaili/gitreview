import { afterEach, describe, expect, it } from "bun:test"
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises"
import { realpath } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { loadDiff, repoRoot } from "../src/git"

const dirs: string[] = []

async function repo(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "gitreview-"))
  dirs.push(dir)
  const git = async (...args: string[]) => {
    const proc = Bun.spawn(["git", ...args], { cwd: dir, stdout: "pipe", stderr: "pipe" })
    const text = await new Response(proc.stdout).text()
    if ((await proc.exited) !== 0) throw new Error(`git ${args.join(" ")} failed: ${await new Response(proc.stderr).text()}`)
    return text
  }
  await git("init", "-q")
  await git("config", "user.email", "t@example.com")
  await git("config", "user.name", "t")
  return dir
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

describe("loadDiff", () => {
  it("collects modified, deleted and untracked files, counting additions per file", async () => {
    const dir = await repo()
    await mkdir(path.join(dir, "src"))
    await writeFile(path.join(dir, "src/a.ts"), "one\ntwo\n")
    await writeFile(path.join(dir, "src/b.ts"), "gone\n")
    await mkdir(path.join(dir, ".git", "x"), { recursive: true }).catch(() => {})
    const git = Bun.spawn(["git", "add", "-A"], { cwd: dir, stdout: "pipe" })
    await git.exited
    const commit = Bun.spawn(["git", "commit", "-qm", "base"], { cwd: dir, stdout: "pipe" })
    await commit.exited

    await writeFile(path.join(dir, "src/a.ts"), "one\nTWO\nthree\n")
    await rm(path.join(dir, "src/b.ts"))
    await writeFile(path.join(dir, "src/new.ts"), "fresh\n")

    const { files, note } = await loadDiff({ cwd: dir, base: "HEAD", context: 1, pathspecs: [], untracked: true })
    const byPath = new Map(files.map((file) => [file.path, file]))

    expect([...byPath.keys()].sort()).toEqual(["src/a.ts", "src/b.ts", "src/new.ts"])
    expect(byPath.get("src/a.ts")!.status).toBe("modified")
    expect(byPath.get("src/a.ts")!.additions).toBe(2)
    expect(byPath.get("src/b.ts")!.status).toBe("deleted")
    expect(byPath.get("src/new.ts")!.status).toBe("added")
    expect(byPath.get("src/new.ts")!.additions).toBe(1)
    expect(note).toBe("1 untracked")
  })

  it("limits the diff to the given pathspecs", async () => {
    const dir = await repo()
    await writeFile(path.join(dir, "a.ts"), "one\n")
    await writeFile(path.join(dir, "b.ts"), "one\n")
    const add = Bun.spawn(["git", "add", "-A"], { cwd: dir, stdout: "pipe" })
    await add.exited
    const commit = Bun.spawn(["git", "commit", "-qm", "base"], { cwd: dir, stdout: "pipe" })
    await commit.exited

    await writeFile(path.join(dir, "a.ts"), "two\n")
    await writeFile(path.join(dir, "b.ts"), "two\n")

    const { files } = await loadDiff({ cwd: dir, base: "HEAD", context: 1, pathspecs: ["b.ts"], untracked: false })
    expect(files.map((file) => file.path)).toEqual(["b.ts"])
  })

  it("reports a staged rename under its new path", async () => {
    const dir = await repo()
    await writeFile(path.join(dir, "before.ts"), "one\ntwo\nthree\n")
    const add = Bun.spawn(["git", "add", "-A"], { cwd: dir, stdout: "pipe" })
    await add.exited
    const commit = Bun.spawn(["git", "commit", "-qm", "base"], { cwd: dir, stdout: "pipe" })
    await commit.exited
    const move = Bun.spawn(["git", "mv", "before.ts", "after.ts"], { cwd: dir, stdout: "pipe" })
    await move.exited

    const { files } = await loadDiff({ cwd: dir, base: "HEAD", context: 1, pathspecs: [], untracked: false })
    expect(files).toHaveLength(1)
    expect(files[0].status).toBe("renamed")
    expect(files[0].path).toBe("after.ts")
    expect(files[0].oldPath).toBe("before.ts")
  })

  it("finds the repo root from a subdirectory", async () => {
    const dir = await repo()
    await mkdir(path.join(dir, "deep/nested"), { recursive: true })
    const root = await repoRoot(path.join(dir, "deep/nested"))
    expect(await realpath(root)).toBe(await realpath(dir))
  })
})

describe("loadDiff in a repo with no commits yet", () => {
  it("shows the untracked files instead of failing on HEAD", async () => {
    const dir = await repo()
    await writeFile(path.join(dir, "first.ts"), "hello\n")
    const { files } = await loadDiff({ cwd: dir, base: "HEAD", context: 1, pathspecs: [], untracked: true })
    expect(files.map((file) => file.path)).toEqual(["first.ts"])
    expect(files[0].status).toBe("added")
  })
})
