import { afterEach, describe, expect, it } from "bun:test"
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { loadDiff, mapPool, repoRoot, type DiffOptions } from "../src/git"

const dirs: string[] = []

async function git(dir: string, args: string[], env?: Record<string, string>): Promise<string> {
  const proc = Bun.spawn(["git", ...args], {
    cwd: dir,
    env: env ? { ...process.env, ...env } : process.env,
    stdout: "pipe",
    stderr: "pipe",
  })
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ])
  const code = await proc.exited
  if (code !== 0) throw new Error(`git ${args.join(" ")} failed (${code}): ${stderr.trim()}`)
  return stdout
}

async function repo(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "gitreview-"))
  dirs.push(dir)
  await git(dir, ["init", "-q", "-b", "main"])
  await git(dir, ["config", "user.email", "t@example.com"])
  await git(dir, ["config", "user.name", "t"])
  return dir
}

async function commit(dir: string, message: string, date?: string): Promise<void> {
  await git(dir, ["add", "-A"])
  await git(dir, ["commit", "-qm", message], date
    ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }
    : undefined)
}

function options(dir: string, overrides: Partial<DiffOptions> = {}): DiffOptions {
  return { cwd: dir, base: "HEAD", context: 1, pathspecs: [], untracked: false, ...overrides }
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

describe("loadDiff", () => {
  it("applies since even when the base is a remote ref", async () => {
    const dir = await repo()
    await writeFile(path.join(dir, "a.ts"), "v1\n")
    await commit(dir, "first", "2020-01-01T00:00:00Z")
    await writeFile(path.join(dir, "b.ts"), "v1\n")
    await commit(dir, "second", "2022-01-01T00:00:00Z")
    await git(dir, ["update-ref", "refs/remotes/origin/main", "HEAD~1"])
    await git(dir, ["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"])
    await writeFile(path.join(dir, "b.ts"), "v2\n")
    await commit(dir, "third", "2024-01-01T00:00:00Z")

    const without = await loadDiff(options(dir, { base: "origin/HEAD" }))
    const b = without.files.find((file) => file.path === "b.ts")
    expect(b?.status).toBe("added")

    const withSince = await loadDiff(options(dir, { base: "origin/HEAD", since: "2023-01-01" }))
    const changed = withSince.files.find((file) => file.path === "b.ts")
    expect(
      changed?.hunks.some((hunk) => hunk.lines.some((line) => line.kind === "del")),
    ).toBe(true)
  })

  it("does not add untracked files in staged mode", async () => {
    const dir = await repo()
    await writeFile(path.join(dir, "a.ts"), "one\n")
    await commit(dir, "base")
    await writeFile(path.join(dir, "a.ts"), "staged\n")
    await git(dir, ["add", "a.ts"])
    await writeFile(path.join(dir, "loose.ts"), "unstaged\n")

    const { files } = await loadDiff(options(dir, { staged: true, untracked: true }))
    expect(files.map((file) => file.path)).toEqual(["a.ts"])
  })

  it("collects modified, deleted and untracked files, counting additions per file", async () => {
    const dir = await repo()
    await mkdir(path.join(dir, "src"))
    await writeFile(path.join(dir, "src/a.ts"), "one\ntwo\n")
    await writeFile(path.join(dir, "src/b.ts"), "gone\n")
    await commit(dir, "base")

    await writeFile(path.join(dir, "src/a.ts"), "one\nTWO\nthree\n")
    await rm(path.join(dir, "src/b.ts"))
    await writeFile(path.join(dir, "src/new.ts"), "fresh\n")

    const { files, note } = await loadDiff(options(dir, { untracked: true }))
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
    await commit(dir, "base")

    await writeFile(path.join(dir, "a.ts"), "two\n")
    await writeFile(path.join(dir, "b.ts"), "two\n")

    const { files } = await loadDiff(options(dir, { pathspecs: ["b.ts"] }))
    expect(files.map((file) => file.path)).toEqual(["b.ts"])
  })

  it("excludes a path with a negative pathspec", async () => {
    const dir = await repo()
    await writeFile(path.join(dir, "a.ts"), "one\n")
    await writeFile(path.join(dir, "b.ts"), "one\n")
    await commit(dir, "base")

    await writeFile(path.join(dir, "a.ts"), "two\n")
    await writeFile(path.join(dir, "b.ts"), "two\n")

    const { files } = await loadDiff(options(dir, { pathspecs: [":!b.ts"] }))
    expect(files.map((file) => file.path)).toEqual(["a.ts"])
  })

  it("reports a staged rename under its new path", async () => {
    const dir = await repo()
    await writeFile(path.join(dir, "before.ts"), "one\ntwo\nthree\n")
    await commit(dir, "base")
    await git(dir, ["mv", "before.ts", "after.ts"])

    const { files } = await loadDiff(options(dir))
    expect(files).toHaveLength(1)
    expect(files[0].status).toBe("renamed")
    expect(files[0].path).toBe("after.ts")
    expect(files[0].oldPath).toBe("before.ts")
  })

  it("loads only staged changes in staged mode", async () => {
    const dir = await repo()
    await writeFile(path.join(dir, "a.ts"), "one\n")
    await writeFile(path.join(dir, "b.ts"), "one\n")
    await commit(dir, "base")

    await writeFile(path.join(dir, "a.ts"), "staged\n")
    await writeFile(path.join(dir, "c.ts"), "new\n")
    await git(dir, ["add", "a.ts", "c.ts"])
    await writeFile(path.join(dir, "b.ts"), "unstaged\n")

    const staged = await loadDiff(options(dir, { staged: true }))
    expect(staged.files.map((file) => file.path).sort()).toEqual(["a.ts", "c.ts"])
    expect(staged.files.find((file) => file.path === "c.ts")!.status).toBe("added")
    expect(staged.files.find((file) => file.path === "a.ts")!.hunks[0].lines.some((line) => line.text === "unstaged")).toBe(false)

    const working = await loadDiff(options(dir))
    expect(working.files.map((file) => file.path).sort()).toEqual(["a.ts", "b.ts", "c.ts"])
  })

  it("diffs from the merge base when mergeBase is set", async () => {
    const dir = await repo()
    await writeFile(path.join(dir, "a.ts"), "one\n")
    await commit(dir, "base")

    await git(dir, ["checkout", "-qb", "feature"])
    await writeFile(path.join(dir, "a.ts"), "feature\n")
    await commit(dir, "feature change")

    await git(dir, ["checkout", "-q", "main"])
    await writeFile(path.join(dir, "b.ts"), "main only\n")
    await commit(dir, "main change")

    await git(dir, ["checkout", "-q", "feature"])

    const plain = await loadDiff(options(dir, { base: "main" }))
    expect(plain.files.map((file) => file.path).sort()).toEqual(["a.ts", "b.ts"])

    const merged = await loadDiff(options(dir, { base: "main", mergeBase: true }))
    expect(merged.files.map((file) => file.path)).toEqual(["a.ts"])
  })

  it("diffs from the last commit before since when base is HEAD", async () => {
    const dir = await repo()
    await writeFile(path.join(dir, "a.ts"), "one\n")
    await writeFile(path.join(dir, "b.ts"), "one\n")
    await commit(dir, "first", "2020-01-01T00:00:00Z")

    await writeFile(path.join(dir, "a.ts"), "two\n")
    await writeFile(path.join(dir, "c.ts"), "added later\n")
    await commit(dir, "second", "2020-06-01T00:00:00Z")

    await writeFile(path.join(dir, "a.ts"), "three\n")

    const plain = await loadDiff(options(dir))
    expect(plain.files.map((file) => file.path)).toEqual(["a.ts"])

    const since = await loadDiff(options(dir, { since: "2020-03-01" }))
    expect(since.files.map((file) => file.path).sort()).toEqual(["a.ts", "c.ts"])

    const tooEarly = await loadDiff(options(dir, { since: "2019-01-01" }))
    expect(tooEarly.files.map((file) => file.path)).toEqual(["a.ts"])

    const notHead = await loadDiff(options(dir, { base: "HEAD~1", since: "2020-03-01" }))
    expect(notHead.files.map((file) => file.path).sort()).toEqual(["a.ts", "c.ts"])
  })

  it("falls back to the base when no merge base exists", async () => {
    const dir = await repo()
    await writeFile(path.join(dir, "a.ts"), "one\n")
    await commit(dir, "base")

    await git(dir, ["checkout", "-q", "--orphan", "island"])
    await git(dir, ["rm", "-rf", "."])
    await writeFile(path.join(dir, "island.ts"), "alone\n")
    await commit(dir, "island")
    await git(dir, ["checkout", "-q", "main"])

    const { files } = await loadDiff(options(dir, { base: "island", mergeBase: true }))
    expect(files.map((file) => file.path).sort()).toEqual(["a.ts", "island.ts"])
  })

  it("leaves untracked files out when untracked is off", async () => {
    const dir = await repo()
    await writeFile(path.join(dir, "tracked.ts"), "one\n")
    await commit(dir, "base")
    await writeFile(path.join(dir, "tracked.ts"), "two\n")
    await writeFile(path.join(dir, "loose.ts"), "new\n")

    const { files } = await loadDiff(options(dir))
    expect(files.map((file) => file.path)).toEqual(["tracked.ts"])
  })

  it("keeps untracked files in git order and counts them", async () => {
    const dir = await repo()
    await writeFile(path.join(dir, "tracked.ts"), "one\n")
    await commit(dir, "base")

    for (let i = 0; i < 20; i++) {
      await writeFile(path.join(dir, `f${String(i).padStart(2, "0")}.txt`), `line ${i}\n`)
    }
    await mkdir(path.join(dir, "nested"))
    await writeFile(path.join(dir, "nested/deep.txt"), "deep\n")

    const listed = (await git(dir, ["ls-files", "--others", "--exclude-standard"]))
      .trim()
      .split("\n")
    const { files, note } = await loadDiff(options(dir, { untracked: true }))

    expect(files.map((file) => file.path)).toEqual(listed)
    expect(files).toHaveLength(21)
    expect(note).toBe("21 untracked")
  })

  it("skips untracked files larger than 1 MB and notes them", async () => {
    const dir = await repo()
    await writeFile(path.join(dir, "small.txt"), "small\n")
    await writeFile(path.join(dir, "huge.txt"), "x".repeat(1024 * 1024 + 1))

    const { files, note } = await loadDiff(options(dir, { untracked: true }))
    expect(files.map((file) => file.path)).toEqual(["small.txt"])
    expect(note).toBe("1 untracked, 1 large skipped")
  })

  it("skips untracked binary files and notes them", async () => {
    const dir = await repo()
    await writeFile(path.join(dir, "small.txt"), "small\n")
    await writeFile(path.join(dir, "blob.bin"), Buffer.from([0, 1, 2, 3, 0, 255, 7]))

    const { files, note } = await loadDiff(options(dir, { untracked: true }))
    expect(files.map((file) => file.path)).toEqual(["small.txt"])
    expect(note).toBe("1 untracked, 1 large skipped")
  })

  it("names the git args, exit code and first stderr line when git fails", async () => {
    const dir = await repo()
    await writeFile(path.join(dir, "a.ts"), "one\n")
    await commit(dir, "base")

    await expect(loadDiff(options(dir, { base: "no-such-ref" }))).rejects.toThrow(
      /git diff .*no-such-ref.*failed \(exit 128\): fatal:/,
    )
  })

  it("finds the repo root from a subdirectory", async () => {
    const dir = await repo()
    await mkdir(path.join(dir, "deep/nested"), { recursive: true })
    const root = await repoRoot(path.join(dir, "deep/nested"))
    expect(await realpath(root)).toBe(await realpath(dir))
  })
})

describe("mapPool", () => {
  it("runs at most the limit at once and preserves input order", async () => {
    let active = 0
    let peak = 0
    const items = Array.from({ length: 24 }, (_value, index) => index)

    const out = await mapPool(items, 8, async (item) => {
      active++
      peak = Math.max(peak, active)
      await Bun.sleep(item % 5)
      active--
      return `item-${item}`
    })

    expect(out).toEqual(items.map((item) => `item-${item}`))
    expect(peak).toBeLessThanOrEqual(8)
    expect(peak).toBeGreaterThan(1)
  })

  it("produces the same ordered list with one worker as with eight", async () => {
    const items = Array.from({ length: 50 }, (_value, index) => index)
    const task = async (item: number): Promise<number> => {
      await Bun.sleep((49 - item) % 4)
      return item * 3
    }

    const parallel = await mapPool(items, 8, task)
    const sequential = await mapPool(items, 1, task)
    expect(parallel).toEqual(sequential)
  })
})

describe("loadDiff in a repo with no commits yet", () => {
  it("shows the untracked files instead of failing on HEAD", async () => {
    const dir = await repo()
    await writeFile(path.join(dir, "first.ts"), "hello\n")
    const { files } = await loadDiff(options(dir, { untracked: true }))
    expect(files.map((file) => file.path)).toEqual(["first.ts"])
    expect(files[0].status).toBe("added")
  })
})
