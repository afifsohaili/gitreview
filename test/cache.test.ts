import { afterAll, beforeEach, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {
  CACHE_DIR_ENV,
  CACHE_VERSION,
  DEFAULT_MAX_AGE_MS,
  MAX_ENTRY_BYTES,
  CacheEntryTooLargeError,
  CacheWriteError,
  cacheDir,
  cacheKey,
  cachePath,
  cacheStats,
  pruneCache,
  readCache,
  writeCache,
  type CacheKeyInput,
} from "../src/cache"
import type { DiffFile } from "../src/types"

const dirs: string[] = []

function useTempCacheDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gitreview-cache-"))
  dirs.push(dir)
  process.env[CACHE_DIR_ENV] = dir
  return dir
}

beforeEach(() => {
  useTempCacheDir()
})

afterAll(() => {
  delete process.env[CACHE_DIR_ENV]
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true })
})

const baseInput = (over: Partial<CacheKeyInput> = {}): CacheKeyInput => ({
  repo: "/Users/afif/projects/gitreview",
  base: "origin/main",
  head: "0f1e2d3c",
  context: 3,
  pathspecs: ["src"],
  untracked: true,
  staged: false,
  mergeBase: true,
  since: null,
  mtimeMs: 1_700_000_000_000,
  ...over,
})

function diffFile(over: Partial<DiffFile> = {}): DiffFile {
  return {
    path: "src/a.ts",
    oldPath: "src/a.ts",
    status: "modified",
    additions: 1,
    deletions: 1,
    binary: false,
    hunks: [
      {
        header: "@@ -1,2 +1,2 @@",
        oldStart: 1,
        newStart: 1,
        lines: [
          { kind: "context", text: "const a = 1", oldNo: 1, newNo: 1 },
          { kind: "del", text: "const b = 2", oldNo: 2, newNo: null },
          { kind: "add", text: "const b = 3", oldNo: null, newNo: 2 },
        ],
      },
    ],
    ...over,
  }
}

function shardFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).flatMap((shard) => {
    const full = path.join(dir, shard)
    if (!fs.statSync(full).isDirectory()) return []
    return fs.readdirSync(full).map((name) => path.join(full, name))
  })
}

function setMtime(file: string, ms: number): void {
  fs.utimesSync(file, ms / 1000, ms / 1000)
}

describe("cacheKey", () => {
  test("is a stable 64 character lowercase sha256", () => {
    const key = cacheKey(baseInput())
    expect(key).toBe(cacheKey(baseInput()))
    expect(key).toMatch(/^[0-9a-f]{64}$/)
  })

  test("ignores property insertion order", () => {
    const reordered: CacheKeyInput = {
      mtimeMs: 1_700_000_000_000,
      since: null,
      mergeBase: true,
      staged: false,
      untracked: true,
      pathspecs: ["src"],
      context: 3,
      head: "0f1e2d3c",
      base: "origin/main",
      repo: "/Users/afif/projects/gitreview",
    }
    expect(cacheKey(reordered)).toBe(cacheKey(baseInput()))
  })

  const changes: Array<[string, CacheKeyInput]> = [
    ["repo", baseInput({ repo: "/Users/afif/projects/other" })],
    ["base", baseInput({ base: "origin/dev" })],
    ["head", baseInput({ head: "9f9f9f9f" })],
    ["context", baseInput({ context: 4 })],
    ["pathspecs content", baseInput({ pathspecs: ["src/git.ts"] })],
    ["pathspecs count", baseInput({ pathspecs: ["src", "test"] })],
    ["untracked", baseInput({ untracked: false })],
    ["staged", baseInput({ staged: true })],
    ["mergeBase", baseInput({ mergeBase: false })],
    ["since", baseInput({ since: "2026-01-01" })],
    ["mtimeMs", baseInput({ mtimeMs: 1_700_000_000_001 })],
  ]

  for (const [field, input] of changes) {
    test(`changes when ${field} changes`, () => {
      expect(cacheKey(input)).not.toBe(cacheKey(baseInput()))
    })
  }

  test("pathspec order is preserved and significant", () => {
    const forward = cacheKey(baseInput({ pathspecs: ["src", "test"] }))
    const reverse = cacheKey(baseInput({ pathspecs: ["test", "src"] }))
    expect(forward).not.toBe(reverse)
    expect(cacheKey(baseInput({ pathspecs: ["src", "test"] }))).toBe(forward)
  })

  test("distinguishes null from an empty string", () => {
    expect(cacheKey(baseInput({ since: null }))).not.toBe(cacheKey(baseInput({ since: "" })))
    expect(cacheKey(baseInput({ head: null }))).not.toBe(cacheKey(baseInput({ head: "" })))
  })

  test("treats an empty pathspec list as its own key", () => {
    expect(cacheKey(baseInput({ pathspecs: [] }))).not.toBe(cacheKey(baseInput({ pathspecs: [""] })))
  })

  test("is sensitive to unicode repo paths", () => {
    const unicode = cacheKey(baseInput({ repo: "/Users/afif/項目/ünïcode" }))
    expect(unicode).not.toBe(cacheKey(baseInput()))
    expect(unicode).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe("layout", () => {
  test("defaults to ~/.cache/gitreview", () => {
    delete process.env[CACHE_DIR_ENV]
    expect(cacheDir()).toBe(path.join(os.homedir(), ".cache", "gitreview"))
    useTempCacheDir()
  })

  test("honours GITREVIEW_CACHE_DIR", () => {
    const dir = useTempCacheDir()
    expect(cacheDir()).toBe(dir)
  })

  test("shards by the first two hex characters", () => {
    const key = cacheKey(baseInput())
    expect(cachePath(key)).toBe(path.join(cacheDir(), key.slice(0, 2), `${key}.json`))
  })
})

describe("writeCache and readCache", () => {
  test("round-trips every diff field", async () => {
    const key = cacheKey(baseInput())
    const files = [diffFile(), diffFile({ path: "src/üñí.ts", oldPath: "src/üñí.ts", additions: 0 })]

    const bytes = await writeCache(key, files)
    const result = await readCache(key)

    expect(result.hit).toBe(true)
    if (!result.hit) return
    expect(result.files).toEqual(files)
    expect(result.bytes).toBe(bytes)
    expect(result.createdAt).toBeGreaterThan(0)
  })

  test("writes atomically and leaves no temp file behind", async () => {
    const key = cacheKey(baseInput())
    await writeCache(key, [diffFile()])
    const left = shardFiles(cacheDir()).map((file) => path.basename(file))
    expect(left).toEqual([`${key}.json`])
  })

  test("a missing entry misses without throwing", async () => {
    const result = await readCache(cacheKey(baseInput({ repo: "/never" })))
    expect(result.hit).toBe(false)
    if (result.hit) return
    expect(result.reason).toBe("missing")
    expect(result.message).toContain("cache")
  })

  test("rejects and deletes a corrupt file", async () => {
    const key = cacheKey(baseInput())
    await writeCache(key, [diffFile()])
    fs.writeFileSync(cachePath(key), "{ not json")

    const result = await readCache(key)
    expect(result.hit).toBe(false)
    if (result.hit) return
    expect(result.reason).toBe("corrupt")
    expect(fs.existsSync(cachePath(key))).toBe(false)
  })

  test("rejects and deletes a version mismatch", async () => {
    const key = cacheKey(baseInput())
    await writeCache(key, [diffFile()])
    const envelope = JSON.parse(fs.readFileSync(cachePath(key), "utf8"))
    fs.writeFileSync(cachePath(key), JSON.stringify({ ...envelope, version: CACHE_VERSION + 1 }))

    const result = await readCache(key)
    expect(result.hit).toBe(false)
    if (result.hit) return
    expect(result.reason).toBe("version")
    expect(fs.existsSync(cachePath(key))).toBe(false)
  })

  test("rejects and deletes a payload stored under another key", async () => {
    const key = cacheKey(baseInput())
    const other = cacheKey(baseInput({ repo: "/other" }))
    await writeCache(other, [diffFile()])
    fs.mkdirSync(path.dirname(cachePath(key)), { recursive: true })
    fs.copyFileSync(cachePath(other), cachePath(key))

    const result = await readCache(key)
    expect(result.hit).toBe(false)
    if (result.hit) return
    expect(result.reason).toBe("corrupt")
    expect(fs.existsSync(cachePath(key))).toBe(false)
  })

  test("rejects and deletes an entry older than seven days by default", async () => {
    const key = cacheKey(baseInput())
    await writeCache(key, [diffFile()])
    setMtime(cachePath(key), Date.now() - DEFAULT_MAX_AGE_MS - 1000)

    const result = await readCache(key)
    expect(result.hit).toBe(false)
    if (result.hit) return
    expect(result.reason).toBe("expired")
    expect(fs.existsSync(cachePath(key))).toBe(false)
  })

  test("keeps an entry just inside the default age", async () => {
    const key = cacheKey(baseInput())
    await writeCache(key, [diffFile()])
    setMtime(cachePath(key), Date.now() - DEFAULT_MAX_AGE_MS + 60_000)
    expect((await readCache(key)).hit).toBe(true)
  })

  test("honours a custom maxAgeMs and a pinned clock", async () => {
    const key = cacheKey(baseInput())
    const now = Date.now()
    await writeCache(key, [diffFile()])
    setMtime(cachePath(key), now - 2 * 60 * 60 * 1000)
    expect((await readCache(key, { maxAgeMs: 3 * 60 * 60 * 1000, now })).hit).toBe(true)

    const staleKey = cacheKey(baseInput({ repo: "/stale-copy" }))
    await writeCache(staleKey, [diffFile()])
    setMtime(cachePath(staleKey), now - 2 * 60 * 60 * 1000)
    const expired = await readCache(staleKey, { maxAgeMs: 60 * 60 * 1000, now })
    expect(expired.hit).toBe(false)
    if (expired.hit) return
    expect(expired.reason).toBe("expired")
  })

  test("handles a unicode repo path end to end", async () => {
    const key = cacheKey(baseInput({ repo: "/Users/afif/項目/ünïcode", pathspecs: ["src/日本"] }))
    await writeCache(key, [diffFile({ path: "src/日本.ts", oldPath: "src/日本.ts" })])
    const result = await readCache(key)
    expect(result.hit).toBe(true)
    if (!result.hit) return
    expect(result.files[0].path).toBe("src/日本.ts")
  })

  test("keeps binary placeholders small instead of storing a second payload", async () => {
    const key = cacheKey(baseInput())
    const binaryFiles = Array.from({ length: 50 }, (_value, index) =>
      diffFile({
        path: `assets/img${index}.png`,
        oldPath: `assets/img${index}.png`,
        status: "binary",
        binary: true,
        hunks: [],
      }),
    )
    const bytes = await writeCache(key, binaryFiles)
    const result = await readCache(key)
    expect(result.hit).toBe(true)
    if (!result.hit) return
    expect(result.files.every((file) => file.binary && file.hunks.length === 0)).toBe(true)
    expect(bytes).toBeLessThan(20_000)
  })

  test("refuses an entry over the 20 MB cap with a named error", async () => {
    expect(MAX_ENTRY_BYTES).toBe(20 * 1024 * 1024)
    const key = cacheKey(baseInput())
    const huge = [diffFile({ path: "big.txt", hunks: [{
      header: "@@ -1,1 +1,1 @@",
      oldStart: 1,
      newStart: 1,
      lines: [{ kind: "add", text: "x".repeat(MAX_ENTRY_BYTES), oldNo: null, newNo: 1 }],
    }] })]

    let error: unknown = null
    try {
      await writeCache(key, huge)
    } catch (caught) {
      error = caught
    }

    expect(error).toBeInstanceOf(CacheEntryTooLargeError)
    const named = error as CacheEntryTooLargeError
    expect(named.name).toBe("CacheEntryTooLargeError")
    expect(named.limit).toBe(MAX_ENTRY_BYTES)
    expect(named.bytes).toBeGreaterThan(MAX_ENTRY_BYTES)
    expect(fs.existsSync(cachePath(key))).toBe(false)
  })

  test("refuses a read over the byte cap without reading it", async () => {
    const key = cacheKey(baseInput())
    await writeCache(key, [diffFile()])
    const result = await readCache(key, { maxEntryBytes: 10 })
    expect(result.hit).toBe(false)
    if (result.hit) return
    expect(result.reason).toBe("oversize")
  })

  test("writeCache honours a small byte cap and cleans up", async () => {
    const key = cacheKey(baseInput())
    let error: unknown = null
    try {
      await writeCache(key, [diffFile()], { maxBytes: 32 })
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(CacheEntryTooLargeError)
    expect(shardFiles(cacheDir()).length).toBe(0)
  })
})

describe("broken cache never stops a review", () => {
  test("a cache dir that is a regular file reads as unreadable", async () => {
    const dir = useTempCacheDir()
    const blocker = path.join(dir, "not-a-dir")
    fs.writeFileSync(blocker, "blocked")
    process.env[CACHE_DIR_ENV] = blocker

    const key = cacheKey(baseInput())
    const result = await readCache(key)
    expect(result.hit).toBe(false)
    if (result.hit) return
    expect(result.reason).toBe("unreadable")

    expect(await cacheStats()).toEqual({ entries: 0, bytes: 0, oldest: null, newest: null })
    expect(await pruneCache({ maxBytes: 0 })).toEqual({ removed: 0, freed: 0 })
  })

  test("writeCache throws a named error the caller can swallow", async () => {
    const dir = useTempCacheDir()
    const blocker = path.join(dir, "not-a-dir")
    fs.writeFileSync(blocker, "blocked")
    process.env[CACHE_DIR_ENV] = blocker

    let error: unknown = null
    try {
      await writeCache(cacheKey(baseInput()), [diffFile()])
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(CacheWriteError)
    expect((error as CacheWriteError).name).toBe("CacheWriteError")
  })
})

describe("pruneCache", () => {
  test("deletes oldest first until the byte budget fits", async () => {
    const keys = [0, 1, 2].map((index) => cacheKey(baseInput({ repo: `/repo-${index}` })))
    const bytes: number[] = []
    for (const key of keys) bytes.push(await writeCache(key, [diffFile()]))
    const now = Date.now()
    setMtime(cachePath(keys[0]), now - 30_000)
    setMtime(cachePath(keys[1]), now - 20_000)
    setMtime(cachePath(keys[2]), now - 10_000)

    const result = await pruneCache({ maxBytes: bytes[1] + bytes[2], maxAgeMs: DEFAULT_MAX_AGE_MS, now })

    expect(result.removed).toBe(1)
    expect(result.freed).toBe(bytes[0])
    expect(fs.existsSync(cachePath(keys[0]))).toBe(false)
    expect(fs.existsSync(cachePath(keys[1]))).toBe(true)
    expect(fs.existsSync(cachePath(keys[2]))).toBe(true)
  })

  test("deletes entries older than maxAgeMs", async () => {
    const fresh = cacheKey(baseInput({ repo: "/fresh" }))
    const stale = cacheKey(baseInput({ repo: "/stale" }))
    await writeCache(fresh, [diffFile()])
    const staleBytes = await writeCache(stale, [diffFile()])
    const now = Date.now()
    setMtime(cachePath(stale), now - 10_000)
    setMtime(cachePath(fresh), now - 1_000)

    const result = await pruneCache({ maxAgeMs: 5_000, now })

    expect(result.removed).toBe(1)
    expect(result.freed).toBe(staleBytes)
    expect(fs.existsSync(cachePath(stale))).toBe(false)
    expect(fs.existsSync(cachePath(fresh))).toBe(true)
  })

  test("removes nothing when everything fits", async () => {
    await writeCache(cacheKey(baseInput()), [diffFile()])
    const result = await pruneCache({ maxBytes: 1024 * 1024 })
    expect(result).toEqual({ removed: 0, freed: 0 })
  })

  test("returns zeros when the cache dir is missing", async () => {
    process.env[CACHE_DIR_ENV] = path.join(useTempCacheDir(), "absent")
    expect(await pruneCache({ maxBytes: 0 })).toEqual({ removed: 0, freed: 0 })
  })
})

describe("cacheStats", () => {
  test("counts entries and bytes and reports the age range", async () => {
    const first = cacheKey(baseInput({ repo: "/first" }))
    const second = cacheKey(baseInput({ repo: "/second" }))
    const firstBytes = await writeCache(first, [diffFile()])
    const secondBytes = await writeCache(second, [diffFile({ path: "src/b.ts" })])
    const oldest = Date.now() - 60_000
    const newest = Date.now() - 1_000
    setMtime(cachePath(first), oldest)
    setMtime(cachePath(second), newest)

    const stats = await cacheStats()

    expect(stats.entries).toBe(2)
    expect(stats.bytes).toBe(firstBytes + secondBytes)
    expect(Math.abs((stats.oldest as number) - oldest)).toBeLessThan(10)
    expect(Math.abs((stats.newest as number) - newest)).toBeLessThan(10)
  })

  test("is empty on a fresh cache", async () => {
    expect(await cacheStats()).toEqual({ entries: 0, bytes: 0, oldest: null, newest: null })
  })

  test("ignores a stray file in the shard directory", async () => {
    const key = cacheKey(baseInput())
    await writeCache(key, [diffFile()])
    fs.writeFileSync(path.join(cacheDir(), key.slice(0, 2), "notes.txt"), "ignore me")
    expect((await cacheStats()).entries).toBe(1)
  })
})
