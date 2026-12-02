import { describe, expect, it } from "bun:test"
import { parsePatch } from "../src/patch"
import { DiffStreamParser, MAX_STREAM_FILE_BYTES, chunkReader, streamDiff } from "../src/git-stream"
import type { DiffFile } from "../src/types"

const FILE_A = `diff --git a/src/a.ts b/src/a.ts
index 1111111..2222222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,3 @@
 const a = 1
-const b = 1
+const b = 2
 const c = 3
`

const FILE_B = `diff --git a/src/b.ts b/src/b.ts
index 3333333..4444444 100644
--- a/src/b.ts
+++ b/src/b.ts
@@ -10,2 +10,3 @@
 line ten
+added line
 line eleven
`

const TWO_FILES = FILE_A + FILE_B

function feed(parser: DiffStreamParser, text: string, size: number): DiffFile[] {
  const files: DiffFile[] = []
  for (let index = 0; index < text.length; index += size) {
    files.push(...parser.push(text.slice(index, index + size)))
  }
  files.push(...parser.finish())
  return files
}

async function* asyncChunks(text: string, size: number): AsyncGenerator<string> {
  for (let index = 0; index < text.length; index += size) yield text.slice(index, index + size)
}

function byteStream(text: string): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text)
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  })
}

describe("DiffStreamParser", () => {
  it("parses a two-file patch split at every character index", () => {
    const expected = parsePatch(TWO_FILES)
    expect(expected).toHaveLength(2)
    for (let index = 0; index <= TWO_FILES.length; index++) {
      const parser = new DiffStreamParser()
      const files = [
        ...parser.push(TWO_FILES.slice(0, index)),
        ...parser.push(TWO_FILES.slice(index)),
        ...parser.finish(),
      ]
      expect(files).toEqual(expected)
    }
  })

  it("parses a patch fed one character at a time", () => {
    const files = feed(new DiffStreamParser(), TWO_FILES, 1)
    expect(files.map((file) => file.path)).toEqual(["src/a.ts", "src/b.ts"])
    expect(files).toEqual(parsePatch(TWO_FILES))
  })

  it("parses CRLF output split at every index", () => {
    const crlf = TWO_FILES.replace(/\n/g, "\r\n")
    const expected = parsePatch(crlf)
    for (let index = 0; index <= crlf.length; index++) {
      const parser = new DiffStreamParser()
      const files = [
        ...parser.push(crlf.slice(0, index)),
        ...parser.push(crlf.slice(index)),
        ...parser.finish(),
      ]
      expect(files).toEqual(expected)
    }
    expect(expected[0].hunks[0].lines[1].text).toBe("const b = 1")
  })

  it("keeps a unicode line intact when the split lands inside a surrogate pair", () => {
    const patch = `diff --git a/emoji.txt b/emoji.txt
new file mode 100644
index 0000000..1111111
--- /dev/null
+++ b/emoji.txt
@@ -0,0 +1,2 @@
+héllo 😀 wörld
+naïve café
`
    const split = patch.indexOf("😀") + 1
    const parser = new DiffStreamParser()
    const files = [...parser.push(patch.slice(0, split)), ...parser.push(patch.slice(split)), ...parser.finish()]
    expect(files).toHaveLength(1)
    expect(files[0].status).toBe("added")
    expect(files[0].hunks[0].lines[0].text).toBe("héllo 😀 wörld")
    expect(files).toEqual(parsePatch(patch))
  })

  it("does not split on a removed line that looks like a header", () => {
    const patch = `diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,2 +1,2 @@
 keep
-diff --git a/fake b/fake
+not a boundary
`
    const parser = new DiffStreamParser()
    const first = parser.push(patch)
    expect(first).toEqual([])
    const files = [...first, ...parser.finish()]
    expect(files).toHaveLength(1)
    expect(files[0].hunks[0].lines[1].text).toBe("diff --git a/fake b/fake")
  })

  it("emits the first file before the last chunk arrives", () => {
    const parser = new DiffStreamParser()
    const head = FILE_A.length + 40
    const first = parser.push(TWO_FILES.slice(0, head))
    expect(first.map((file) => file.path)).toEqual(["src/a.ts"])
    expect(parser.pendingBytes).toBeGreaterThan(0)
    const rest = [...parser.push(TWO_FILES.slice(head)), ...parser.finish()]
    expect(rest.map((file) => file.path)).toEqual(["src/b.ts"])
  })

  it("reports pending bytes until a boundary arrives", () => {
    const parser = new DiffStreamParser()
    expect(parser.pendingBytes).toBe(0)
    expect(parser.push(FILE_A)).toEqual([])
    expect(parser.pendingBytes).toBe(Buffer.byteLength(FILE_A))

    const whole = new DiffStreamParser()
    whole.push(TWO_FILES)
    expect(whole.pendingBytes).toBe(Buffer.byteLength(FILE_B))
  })

  it("counts pending bytes in UTF-8", () => {
    const parser = new DiffStreamParser()
    parser.push("héllo")
    expect(parser.pendingBytes).toBe(6)
  })

  it("emits the tail on finish and nothing after it", () => {
    const parser = new DiffStreamParser()
    const cut = TWO_FILES.indexOf("diff --git a/src/b.ts")
    const header = "diff --git a/src/b.ts b/src/b.ts\n"
    const first = parser.push(TWO_FILES.slice(0, cut + header.length))
    expect(first.map((file) => file.path)).toEqual(["src/a.ts"])
    expect(parser.pendingBytes).toBeGreaterThan(0)
    const tail = parser.finish()
    expect(tail.map((file) => file.path)).toEqual(["src/b.ts"])
    expect(parser.pendingBytes).toBe(0)
    expect(parser.finish()).toEqual([])
  })

  it("returns nothing for empty input", () => {
    const parser = new DiffStreamParser()
    expect(parser.push("")).toEqual([])
    expect(parser.finish()).toEqual([])
    expect(parser.pendingBytes).toBe(0)
  })

  it("replaces an oversize block with a placeholder and keeps the next file", () => {
    const parser = new DiffStreamParser({ maxFileBytes: 2048 })
    const huge = `diff --git a/huge.ts b/huge.ts
--- a/huge.ts
+++ b/huge.ts
@@ -1,1 +1,1 @@
-${"x".repeat(4000)}
+short
`
    const files = [...parser.push(huge), ...parser.push(FILE_B), ...parser.finish()]
    expect(files.map((file) => file.path)).toEqual(["huge.ts", "src/b.ts"])
    expect(files[0].binary).toBe(false)
    expect(files[0].hunks).toEqual([])
    expect(files[0].additions).toBe(0)
    expect(files[0].deletions).toBe(0)
    expect(parser.notes).toHaveLength(1)
    expect(parser.notes[0]).toContain("huge.ts")
  })

  it("guards a block over the default 8 MB in small chunks, once", () => {
    expect(MAX_STREAM_FILE_BYTES).toBe(8 * 1024 * 1024)
    const parser = new DiffStreamParser()
    const header = "diff --git a/big.ts b/big.ts\n--- a/big.ts\n+++ b/big.ts\n@@ -0,0 +1,9 @@\n"
    const line = `+${"y".repeat(1024 * 1024)}\n`
    const files: DiffFile[] = [...parser.push(header)]
    for (let index = 0; index < 9; index++) files.push(...parser.push(line))
    files.push(...parser.finish())
    expect(files.filter((file) => file.path === "big.ts")).toHaveLength(1)
    expect(files[0].hunks).toEqual([])
    expect(files[0].binary).toBe(false)
    expect(parser.notes[0]).toContain("big.ts")
  })

  it("rejects a zero byte limit", () => {
    expect(() => new DiffStreamParser({ maxFileBytes: 0 })).toThrow("maxFileBytes")
  })

  it("names a non-string chunk", () => {
    const parser = new DiffStreamParser()
    expect(() => parser.push(42 as unknown as string)).toThrow("chunk must be a string")
  })
})

describe("chunkReader", () => {
  it("splits a string into chunks of the requested size", async () => {
    const chunks: string[] = []
    for await (const chunk of chunkReader("abcdefg", 3)) chunks.push(chunk)
    expect(chunks).toEqual(["abc", "def", "g"])
  })

  it("decodes a byte stream split inside a multibyte character", async () => {
    const text = "héllo 😀"
    const bytes = new TextEncoder().encode(text)
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte))
        controller.close()
      },
    })
    let decoded = ""
    for await (const chunk of chunkReader(stream, 4)) decoded += chunk
    expect(decoded).toBe(text)
  })

  it("rejects a zero size", () => {
    expect(() => chunkReader("abc", 0)).toThrow("size must be")
  })
})

describe("streamDiff", () => {
  it("streams files in batches and reports numeric timings", async () => {
    const batches: string[][] = []
    const result = await streamDiff({
      read: chunkReader(TWO_FILES, 5),
      onFile: (files, note) => {
        expect(typeof note).toBe("string")
        batches.push(files.map((file) => file.path))
      },
    })
    expect(batches).toEqual([["src/a.ts"], ["src/b.ts"]])
    expect(result.files).toEqual(parsePatch(TWO_FILES))
    expect(result.note).toBe("")
    expect(typeof result.firstFileMs).toBe("number")
    expect(typeof result.totalMs).toBe("number")
    expect(result.firstFileMs).toBeGreaterThanOrEqual(0)
    expect(result.firstFileMs).toBeLessThanOrEqual(result.totalMs)
  })

  it("emits the first file before the reader is exhausted", async () => {
    let reads = 0
    let batchAtRead = -1
    async function* source(): AsyncGenerator<string> {
      for (let index = 0; index < TWO_FILES.length; index += 10) {
        reads++
        yield TWO_FILES.slice(index, index + 10)
      }
    }
    const result = await streamDiff({
      read: source(),
      onFile: () => {
        if (batchAtRead < 0) batchAtRead = reads
      },
    })
    expect(batchAtRead).toBeGreaterThan(0)
    expect(batchAtRead).toBeLessThan(Math.ceil(TWO_FILES.length / 10))
    expect(result.files).toHaveLength(2)
  })

  it("stops reading when the signal aborts", async () => {
    const controller = new AbortController()
    let reads = 0
    async function* source(): AsyncGenerator<string> {
      for (let index = 0; index < TWO_FILES.length; index += 10) {
        reads++
        yield TWO_FILES.slice(index, index + 10)
      }
    }
    const result = await streamDiff({
      read: source(),
      signal: controller.signal,
      onFile: () => controller.abort(),
    })
    expect(result.files.map((file) => file.path)).toEqual(["src/a.ts"])
    expect(reads).toBeLessThan(Math.ceil(TWO_FILES.length / 10))
  })

  it("reads nothing when the signal is already aborted", async () => {
    let reads = 0
    async function* source(): AsyncGenerator<string> {
      reads++
      yield FILE_A
    }
    const result = await streamDiff({ read: source(), signal: AbortSignal.abort() })
    expect(reads).toBe(0)
    expect(result.files).toEqual([])
    expect(result.firstFileMs).toBe(0)
    expect(typeof result.totalMs).toBe("number")
  })

  it("returns empty for no input", async () => {
    const result = await streamDiff({ read: [] })
    expect(result.files).toEqual([])
    expect(result.note).toBe("")
    expect(result.firstFileMs).toBe(0)
    expect(typeof result.totalMs).toBe("number")
  })

  it("streams a real byte stream through the decoder", async () => {
    const result = await streamDiff({ read: chunkReader(byteStream(TWO_FILES), 16) })
    expect(result.files).toEqual(parsePatch(TWO_FILES))
  })

  it("surfaces a guard note and the placeholder file", async () => {
    const result = await streamDiff({ read: asyncChunks(TWO_FILES, 8), maxFileBytes: 64 })
    expect(result.files).toHaveLength(2)
    expect(result.files[0].path).toBe("src/a.ts")
    expect(result.files[0].hunks).toEqual([])
    expect(result.note).toContain("src/a.ts")
    expect(typeof result.firstFileMs).toBe("number")
  })

  it("names a non-string chunk from the reader", async () => {
    const read = [42 as unknown as string]
    await expect(streamDiff({ read })).rejects.toThrow("non-string chunk")
  })
})
