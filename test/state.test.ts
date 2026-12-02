import { afterAll, beforeEach, describe, expect, it } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { Comment } from "../src/comments"
import {
  StateLockError,
  loadState,
  loadStateDetailed,
  migrate,
  resetStateWriter,
  saveState,
  setStateWriter,
  stateFile,
  withStateLock,
  type Persisted,
} from "../src/state"

const dirs: string[] = []

function useTempStateDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gitreview-state-"))
  dirs.push(dir)
  process.env.GITREVIEW_STATE_DIR = dir
  return dir
}

beforeEach(() => {
  useTempStateDir()
})

afterAll(() => {
  delete process.env.GITREVIEW_STATE_DIR
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true })
})

const makeComment = (over: Partial<Comment> = {}): Comment => ({
  id: "c1",
  path: "src/state.ts",
  side: "new",
  line: 12,
  quote: "await Bun.write(file, payload)",
  note: "this truncates on a crash",
  status: "queued",
  severity: "major",
  category: "bug",
  ...over,
})

const makeState = (over: Partial<Persisted> = {}): Persisted => ({
  version: 2,
  repo: "/Users/afifsohaili/Projects/gitreview",
  sessionId: "ses_1",
  sessionTitle: "state review",
  comments: [makeComment()],
  reviewed: ["src/state.ts"],
  collapsed: ["src/ui"],
  noiseFilter: true,
  hideReviewed: true,
  pathFilter: "state",
  checklist: [{ text: "errors are surfaced", checked: true }],
  startedAt: 1_700_000_000_000,
  searchQuery: "atomic",
  syntax: false,
  ...over,
})

const filesIn = (dir: string): string[] => fs.readdirSync(dir)

const tempFilesIn = (dir: string): string[] =>
  filesIn(dir).filter((name) => name.includes(".tmp-"))

const backupFilesIn = (dir: string): string[] =>
  filesIn(dir).filter((name) => name.includes(".corrupt-"))

describe("stateFile", () => {
  it("keeps one stable path per repo and never collides a/b with a-b", () => {
    const dir = useTempStateDir()
    expect(stateFile("a/b")).toBe(stateFile("a/b"))
    expect(stateFile("a/b")).not.toBe(stateFile("a-b"))
    expect(path.dirname(stateFile("a/b"))).toBe(dir)
    expect(path.dirname(stateFile("a-b"))).toBe(dir)
  })

  it("gives a unicode repo path a json file inside the state directory", () => {
    const dir = useTempStateDir()
    const file = stateFile("/Users/用户/项目/über-review")
    expect(path.dirname(file)).toBe(dir)
    expect(path.basename(file).endsWith(".json")).toBe(true)
    expect(path.basename(file)).not.toContain("/")
  })

  it("honours GITREVIEW_STATE_DIR", () => {
    const dir = useTempStateDir()
    expect(stateFile("some/repo").startsWith(dir)).toBe(true)
  })
})

describe("saveState and loadState", () => {
  it("round-trips every field of a review", async () => {
    const state = makeState()
    await saveState(state)
    expect(await loadState(state.repo)).toEqual(state)
  })

  it("writes the target atomically and leaves no temp file", async () => {
    const dir = useTempStateDir()
    const state = makeState({ repo: "/repo/atomic" })
    await saveState(state)
    expect(tempFilesIn(dir)).toEqual([])
    const raw = JSON.parse(fs.readFileSync(stateFile(state.repo), "utf8")) as Persisted
    expect(raw).toEqual(state)
  })

  it("upgrades a version 1 payload to version 2 on disk", async () => {
    const state = makeState({ version: 1, repo: "/repo/upgrade" })
    await saveState(state)
    const raw = JSON.parse(fs.readFileSync(stateFile(state.repo), "utf8")) as Persisted
    expect(raw.version).toBe(2)
    expect((await loadState(state.repo))?.version).toBe(2)
  })

  it("keeps a field it does not know on the next save", async () => {
    const state = makeState({ repo: "/repo/future" }) as Persisted & Record<string, unknown>
    state.futureFlag = 42
    await saveState(state)
    const raw = JSON.parse(fs.readFileSync(stateFile(state.repo), "utf8")) as Record<string, unknown>
    expect(raw.futureFlag).toBe(42)
  })

  it("keeps the old file when a write fails mid-way", async () => {
    const dir = useTempStateDir()
    const state = makeState({ repo: "/repo/interrupted", sessionTitle: "old" })
    await saveState(state)

    setStateWriter(async (tempFile: string) => {
      await Bun.write(tempFile, '{"version":2,')
      throw new Error("disk full")
    })

    try {
      await expect(
        saveState(makeState({ repo: state.repo, sessionTitle: "new" })),
      ).rejects.toThrow("disk full")
    } finally {
      resetStateWriter()
    }

    expect(tempFilesIn(dir)).toEqual([])
    expect((await loadState(state.repo))?.sessionTitle).toBe("old")
  })

  it("ends with one complete file when two saves race", async () => {
    const dir = useTempStateDir()
    const repo = "/repo/race"
    const saves = Array.from({ length: 20 }, (_value, index) =>
      saveState(makeState({ repo, sessionTitle: `writer-${index}`, reviewed: [`file-${index}.ts`] })),
    )
    await Promise.all(saves)

    const raw = fs.readFileSync(stateFile(repo), "utf8")
    const parsed = JSON.parse(raw) as Persisted
    expect(parsed.version).toBe(2)
    expect(parsed.repo).toBe(repo)
    expect(parsed.sessionTitle).toMatch(/^writer-\d+$/)
    expect(tempFilesIn(dir)).toEqual([])
  })

  it("returns null, backs up a corrupt file and reports the reason", async () => {
    const dir = useTempStateDir()
    const repo = "/repo/corrupt"
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(stateFile(repo), '{"version":2,"repo":')

    const { state, problem } = await loadStateDetailed(repo)
    expect(state).toBeNull()
    expect(problem?.kind).toBe("corrupt")

    const backups = backupFilesIn(dir)
    expect(backups).toHaveLength(1)
    expect(fs.readFileSync(path.join(dir, backups[0]), "utf8")).toBe('{"version":2,"repo":')
    expect(fs.existsSync(stateFile(repo))).toBe(false)
    expect(await loadState(repo)).toBeNull()
  })

  it("backs up an unreadable state path and returns null", async () => {
    const dir = useTempStateDir()
    const repo = "/repo/unreadable"
    fs.mkdirSync(stateFile(repo), { recursive: true })

    const { state, problem } = await loadStateDetailed(repo)
    expect(state).toBeNull()
    expect(problem?.kind).toBe("unreadable")
    expect(backupFilesIn(dir)).toHaveLength(1)
  })

  it("reports a missing file without throwing", async () => {
    const { state, problem } = await loadStateDetailed("/repo/absent")
    expect(state).toBeNull()
    expect(problem?.kind).toBe("missing")
  })

  it("refuses to load an unknown version and leaves the file in place", async () => {
    const dir = useTempStateDir()
    const repo = "/repo/future-version"
    const body = JSON.stringify({ version: 3, repo, reviewed: [] })
    fs.writeFileSync(stateFile(repo), body)

    const { state, problem } = await loadStateDetailed(repo)
    expect(state).toBeNull()
    expect(problem?.kind).toBe("unsupported-version")
    expect(backupFilesIn(dir)).toEqual([])
    expect(fs.readFileSync(stateFile(repo), "utf8")).toBe(body)
  })

  it("loads a version 1 file from disk as version 2 with defaults", async () => {
    const repo = "/repo/on-disk-v1"
    const v1 = {
      version: 1,
      repo,
      sessionId: "ses_old",
      comments: [],
      reviewed: ["a.ts"],
      collapsed: ["src"],
      noiseFilter: false,
    }
    fs.writeFileSync(stateFile(repo), JSON.stringify(v1))

    const state = await loadState(repo)
    expect(state?.version).toBe(2)
    expect(state?.reviewed).toEqual(["a.ts"])
    expect(state?.sessionId).toBe("ses_old")
    expect(state?.checklist).toBeUndefined()
    expect(state?.startedAt).toBeUndefined()
  })

  it("round-trips a unicode repo path", async () => {
    const state = makeState({ repo: "/Users/用户/项目/über-review" })
    await saveState(state)
    expect(await loadState(state.repo)).toEqual(state)
  })
})

describe("migrate", () => {
  it("loads a version 1 file with version 2 defaults", () => {
    const v1 = {
      version: 1,
      repo: "/repo/v1",
      sessionId: "ses_1",
      sessionTitle: "old review",
      comments: [makeComment()],
      reviewed: ["src/state.ts"],
      collapsed: ["src/ui"],
      noiseFilter: true,
      hideReviewed: false,
      pathFilter: "state",
    }
    const result = migrate(v1)
    if (!result.ok) throw new Error(`expected v1 to migrate: ${result.reason.message}`)
    expect(result.from).toBe(1)
    expect(result.state).toEqual({ ...v1, version: 2 })
  })

  it("fills the version 2 defaults for a sparse version 1 file", () => {
    const result = migrate({ version: 1, repo: "/repo/sparse" })
    if (!result.ok) throw new Error(`expected v1 to migrate: ${result.reason.message}`)
    expect(result.state.version).toBe(2)
    expect(result.state.comments).toEqual([])
    expect(result.state.reviewed).toEqual([])
    expect(result.state.collapsed).toEqual([])
    expect(result.state.noiseFilter).toBe(false)
    expect(result.state.checklist).toBeUndefined()
    expect(result.state.startedAt).toBeUndefined()
    expect(result.state.searchQuery).toBeUndefined()
    expect(result.state.syntax).toBeUndefined()
  })

  it("accepts a version 2 file unchanged", () => {
    const state = makeState({ repo: "/repo/v2" })
    const result = migrate(state)
    if (!result.ok) throw new Error(`expected v2 to load: ${result.reason.message}`)
    expect(result.from).toBe(2)
    expect(result.state).toEqual(state)
  })

  it("rejects an unknown version with a typed reason", () => {
    const result = migrate({ version: 99, repo: "/repo/unknown" })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason.kind).toBe("unsupported-version")
    expect(result.reason.message).toContain("99")
  })

  it("rejects a non-object with a typed reason", () => {
    for (const input of [null, "state", 7, []]) {
      const result = migrate(input)
      expect(result.ok).toBe(false)
      if (result.ok) continue
      expect(result.reason.kind).toBe("not-a-state")
    }
  })

  it("preserves fields it does not know", () => {
    const result = migrate({ version: 1, repo: "/repo/extra", futureFlag: true })
    if (!result.ok) throw new Error(`expected v1 to migrate: ${result.reason.message}`)
    expect((result.state as Record<string, unknown>).futureFlag).toBe(true)
  })
})

describe("withStateLock", () => {
  it("excludes a second holder and releases when the first finishes", async () => {
    const repo = "/repo/locked"
    const lock = `${stateFile(repo)}.lock`
    let release = (): void => {}
    const held = withStateLock(repo, async () => {
      await new Promise<void>((resolve) => {
        release = resolve
      })
      return "first"
    })

    await Bun.sleep(30)
    expect(fs.existsSync(lock)).toBe(true)

    let caught: unknown
    try {
      await withStateLock(repo, async () => "second", { waitMs: 60 })
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(StateLockError)
    expect((caught as StateLockError).code).toBe("locked")

    release()
    expect(await held).toBe("first")
    expect(fs.existsSync(lock)).toBe(false)
    expect(await withStateLock(repo, async () => "third", { waitMs: 60 })).toBe("third")
  })

  it("reclaims a stale lock", async () => {
    const repo = "/repo/stale"
    const lock = `${stateFile(repo)}.lock`
    fs.mkdirSync(path.dirname(lock), { recursive: true })
    fs.writeFileSync(lock, JSON.stringify({ pid: 999_999, time: Date.now() - 60_000 }))

    expect(await withStateLock(repo, async () => "ran")).toBe("ran")
    expect(fs.existsSync(lock)).toBe(false)
  })

  it("removes the lock when the callback throws", async () => {
    const repo = "/repo/throwing"
    const lock = `${stateFile(repo)}.lock`
    await expect(
      withStateLock(repo, async () => {
        throw new Error("callback failed")
      }),
    ).rejects.toThrow("callback failed")
    expect(fs.existsSync(lock)).toBe(false)
  })
})
