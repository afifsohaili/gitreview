import { describe, expect, it } from "bun:test"
import {
  INDEX_VERSION,
  MAX_FILE_TOKENS,
  MAX_TOKEN_FILES,
  applyChange,
  buildIndex,
  createIndexer,
  handleRequest,
  indexBytes,
  indexSummary,
  queryIndex,
  type FileIndex,
  type IndexRequest,
  type IndexResponse,
  type IndexSource,
  type IndexTransport,
} from "../src/worker/indexer"

function source(path: string, text = ""): IndexSource {
  return { path, text }
}

function terms(...values: string[]): string[] {
  return values
}

function createFakeWorker(): { transport: IndexTransport; current: () => FileIndex | null } {
  let index: FileIndex | null = null
  let respond: ((message: IndexResponse) => void) | null = null
  return {
    current: () => index,
    transport: {
      post(message: IndexRequest) {
        queueMicrotask(() => {
          const outcome = handleRequest(index, message)
          index = outcome.index
          respond?.(outcome.response)
        })
      },
      onMessage(handler) {
        respond = handler
      },
    },
  }
}

describe("buildIndex", () => {
  it("builds an empty serialisable index", () => {
    const index = buildIndex([])
    expect(index).toEqual({ version: INDEX_VERSION, paths: [], basenames: [], tokens: {} })
    expect(indexBytes(index)).toBeGreaterThanOrEqual(0)
  })

  it("indexes one file by path words, basename and content words", () => {
    const index = buildIndex([source("src/App.tsx", "const total = compute(1)")])
    expect(index.paths).toEqual(["src/App.tsx"])
    expect(index.basenames).toEqual(["app.tsx"])
    expect(index.tokens.const).toEqual([0])
    expect(index.tokens.total).toEqual([0])
    expect(index.tokens.compute).toEqual([0])
    expect(index.tokens.app).toEqual([0])
  })

  it("caps the distinct words one file contributes", () => {
    const text = Array.from({ length: 100 }, (_value, position) => `w${position}`).join(" ")
    const index = buildIndex([source("f", text)])
    const perFile = Object.keys(index.tokens).filter((token) => index.tokens[token].includes(0))
    expect(perFile).toHaveLength(MAX_FILE_TOKENS)
    expect(index.tokens.w0).toEqual([0])
    expect(index.tokens[`w${MAX_FILE_TOKENS - 2}`]).toEqual([0])
    expect(index.tokens[`w${MAX_FILE_TOKENS - 1}`]).toBeUndefined()
  })

  it("caps how many files one token lists", () => {
    const files = Array.from({ length: MAX_TOKEN_FILES + 3 }, (_value, position) =>
      source(`src/f${position}.ts`, "shared"),
    )
    const index = buildIndex(files)
    expect(index.tokens.shared).toHaveLength(MAX_TOKEN_FILES)
    expect(index.tokens.shared[0]).toBe(0)
    expect(index.tokens.shared.at(-1)).toBe(MAX_TOKEN_FILES - 1)
  })

  it("counts a duplicated word once per file", () => {
    const index = buildIndex([source("a", "foo foo FOO")])
    expect(index.tokens.foo).toEqual([0])
  })

  it("folds case in paths and content", () => {
    const index = buildIndex([source("src/Button.TSX", "Const VALUE")])
    expect(index.basenames[0]).toBe("button.tsx")
    expect(index.tokens.button).toEqual([0])
    expect(index.tokens.const).toEqual([0])
    expect(index.tokens.value).toEqual([0])
  })

  it("tokenises unicode words without splitting characters", () => {
    const index = buildIndex([source("a", "Café 日本語 Über")])
    expect(index.tokens["café"]).toEqual([0])
    expect(index.tokens["日本語"]).toEqual([0])
    expect(index.tokens["über"]).toEqual([0])
  })

  it("is deterministic for the same input", () => {
    const files = [source("src/b.ts", "beta alpha"), source("src/a.ts", "alpha")]
    expect(buildIndex(files)).toEqual(buildIndex(files))
    expect(Object.keys(buildIndex(files).tokens)).toEqual(Object.keys(buildIndex(files).tokens))
  })

  it("keeps postings in ascending file order", () => {
    const files = [source("a", "shared"), source("b", "shared"), source("c", "shared")]
    expect(buildIndex(files).tokens.shared).toEqual([0, 1, 2])
  })
})

describe("queryIndex", () => {
  const files = [
    source("src/button.tsx", "export const render = () => button"),
    source("src/other.ts", "button button pressed"),
    source("src/butter.ts", "spread"),
    source("src/butterfly.ts", "wings"),
    source("src/alpha.ts", "alpha beta"),
    source("src/beta.ts", "beta gamma"),
    source("src/gamma.ts", "alpha gamma"),
  ]
  const index = buildIndex(files)

  it("returns nothing for no terms and for no match", () => {
    expect(queryIndex(index, [])).toEqual([])
    expect(queryIndex(index, terms("missingword"))).toEqual([])
  })

  it("requires every term to match", () => {
    expect(queryIndex(index, terms("alpha", "beta")).map((result) => result.path)).toEqual(["src/alpha.ts"])
    expect(queryIndex(index, terms("alpha", "gamma")).map((result) => result.path)).toEqual(["src/gamma.ts"])
  })

  it("ranks a basename match above a content-only match", () => {
    const results = queryIndex(index, terms("button"))
    expect(results.map((result) => result.path)).toEqual(["src/button.tsx", "src/other.ts"])
    expect(results[0].score).toBeGreaterThan(results[1].score)
    expect(results[0].reason).toContain("basename")
  })

  it("matches prefixes and scores the shorter extension higher", () => {
    const prefixed = buildIndex([source("src/x.ts", "wings butterfly"), source("src/y.ts", "spread butter")])
    const results = queryIndex(prefixed, terms("butt"))
    expect(results.map((result) => result.path)).toEqual(["src/y.ts", "src/x.ts"])
    expect(results[0].score).toBeGreaterThan(results[1].score)
    expect(results[0].reason).toContain("prefix")
  })

  it("ranks an exact word above a prefix", () => {
    const exact = queryIndex(buildIndex([source("a", "butt"), source("b", "butter")]), terms("butt"))
    expect(exact.map((result) => result.path)).toEqual(["a", "b"])
    expect(exact[0].score).toBeGreaterThan(exact[1].score)
  })

  it("honours the limit", () => {
    expect(queryIndex(index, terms("button"), { limit: 1 })).toHaveLength(1)
    expect(queryIndex(index, terms("button"), { limit: 0 })).toEqual([])
  })

  it("breaks ties by file order", () => {
    const tied = buildIndex([source("src/z.ts", "shared"), source("src/y.ts", "shared")])
    expect(queryIndex(tied, terms("shared")).map((result) => result.path)).toEqual(["src/z.ts", "src/y.ts"])
    const reversed = buildIndex([source("src/y.ts", "shared"), source("src/z.ts", "shared")])
    expect(queryIndex(reversed, terms("shared")).map((result) => result.path)).toEqual(["src/y.ts", "src/z.ts"])
  })

  it("accepts a single query string", () => {
    expect(queryIndex(index, "button").map((result) => result.path)).toEqual(["src/button.tsx", "src/other.ts"])
  })
})

describe("indexBytes and indexSummary", () => {
  it("summarises an empty index", () => {
    const index = buildIndex([])
    expect(indexSummary(index)).toEqual({ files: 0, tokens: 0, postings: 0 })
  })

  it("counts files, tokens and postings", () => {
    const index = buildIndex([source("a", "alpha beta"), source("b", "beta gamma")])
    const summary = indexSummary(index)
    expect(summary.files).toBe(2)
    expect(summary.tokens).toBe(Object.keys(index.tokens).length)
    expect(summary.postings).toBe(Object.values(index.tokens).reduce((total, list) => total + list.length, 0))
  })

  it("grows bytes with the index and stays deterministic", () => {
    const small = buildIndex([source("a", "alpha")])
    const large = buildIndex([source("a", "alpha beta gamma"), source("b", "delta epsilon")])
    expect(indexBytes(small)).toBe(indexBytes(small))
    expect(indexBytes(large)).toBeGreaterThan(indexBytes(small))
  })
})

describe("applyChange", () => {
  const a = source("src/a.ts", "alpha beta")
  const b = source("src/b.ts", "beta gamma")
  const c = source("src/c.ts", "gamma delta")

  it("adds a file exactly like a full build", () => {
    const incremental = applyChange(buildIndex([a, b]), { path: c.path, text: c.text })
    expect(incremental).toEqual(buildIndex([a, b, c]))
  })

  it("removes a file exactly like a full build", () => {
    const incremental = applyChange(buildIndex([a, b, c]), { path: b.path, removed: true })
    expect(incremental).toEqual(buildIndex([a, c]))
  })

  it("updates one file exactly like a full build", () => {
    const incremental = applyChange(buildIndex([a, b, c]), { path: a.path, text: "alpha delta" })
    expect(incremental).toEqual(buildIndex([{ ...a, text: "alpha delta" }, b, c]))
  })

  it("keeps postings sorted after an update in the middle", () => {
    const index = buildIndex([source("a", "shared"), source("b", "shared"), source("c", "shared")])
    const updated = applyChange(index, { path: "b", text: "shared" })
    expect(updated.tokens.shared).toEqual([0, 1, 2])
  })

  it("adds an unknown path and ignores a missing removal", () => {
    const index = buildIndex([a])
    expect(applyChange(index, { path: "src/new.ts", text: "fresh" })).toEqual(
      buildIndex([a, source("src/new.ts", "fresh")]),
    )
    expect(applyChange(index, { path: "src/missing.ts", removed: true })).toEqual(index)
  })

  it("does not mutate the input index", () => {
    const index = buildIndex([a, b])
    const snapshot = structuredClone(index)
    applyChange(index, { path: b.path, removed: true })
    expect(index).toEqual(snapshot)
  })
})

describe("worker protocol", () => {
  const a = source("src/a.ts", "alpha beta")
  const b = source("src/b.ts", "beta gamma")

  it("answers a build, query, update and summary through a fake adapter", async () => {
    const worker = createFakeWorker()
    const indexer = createIndexer(worker.transport)

    const built = await indexer.build([a, b])
    expect(built.summary).toEqual({ files: 2, tokens: indexSummary(buildIndex([a, b])).tokens, postings: indexSummary(buildIndex([a, b])).postings })
    expect(built.bytes).toBeGreaterThan(0)

    const results = await indexer.query(["alpha"])
    expect(results.map((result) => result.path)).toEqual(["src/a.ts"])

    const updated = await indexer.update({ path: "src/c.ts", text: "alpha gamma" })
    expect(updated.summary.files).toBe(3)

    const summary = await indexer.summary()
    expect(summary.files).toBe(3)
    expect((await indexer.query("alpha")).map((result) => result.path)).toEqual(["src/a.ts", "src/c.ts"])
    indexer.close()
  })

  it("reports an error instead of throwing when no index exists", async () => {
    const indexer = createIndexer(createFakeWorker().transport)
    await expect(indexer.query("alpha")).rejects.toThrow("no index")
    indexer.close()
  })

  it("keeps handleRequest pure for queries", () => {
    const index = buildIndex([a])
    const outcome = handleRequest(index, { type: "query", id: 1, terms: ["alpha"] })
    expect(outcome.index).toEqual(index)
    expect(outcome.response).toEqual({
      type: "results",
      id: 1,
      results: [{ path: "src/a.ts", score: expect.any(Number), reason: expect.any(String) }],
    })
  })

  it("rejects a query, update or summary before a build", () => {
    const queries: IndexRequest[] = [
      { type: "query", id: 1, terms: ["alpha"] },
      { type: "update", id: 2, change: { path: "a", text: "x" } },
      { type: "summary", id: 3 },
    ]
    for (const request of queries) {
      const outcome = handleRequest(null, request)
      expect(outcome.index).toBeNull()
      expect(outcome.response.type).toBe("error")
    }
  })
})

describe("worker entry", () => {
  it("imports cleanly under bun without wiring a worker handler", async () => {
    const module = await import("../src/worker/indexer.worker")
    expect(module).toBeDefined()
    expect(typeof module).toBe("object")
  })
})
