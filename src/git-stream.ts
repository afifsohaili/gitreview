import { parsePatch } from "./patch"
import type { DiffFile } from "./types"

/**
 * A single file block larger than this is cut off and replaced by a
 * placeholder. A 200 MB branch can hold one giant generated file; buffering it
 * to the end just to discover it is one file is what makes the first frame wait.
 */
export const MAX_STREAM_FILE_BYTES = 8 * 1024 * 1024

const BOUNDARY = "\ndiff --git "
const BOUNDARY_LOOKBEHIND = BOUNDARY.length - 1

function byteLength(value: string): number {
  return Buffer.byteLength(value, "utf8")
}

function megabytes(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1)
}

export type DiffStreamParserOptions = {
  maxFileBytes?: number
}

/**
 * Splits a `git diff` byte stream into complete file blocks as they arrive.
 *
 * Chunks are strings, so the caller's decoder owns UTF-8 boundaries: a byte
 * split inside a multibyte sequence must be repaired by a streaming
 * `TextDecoder` before it reaches `push`. Splitting a string between the two
 * halves of a surrogate pair is safe, because `push` concatenates before it
 * parses.
 *
 * `push` returns only the files completed by that chunk; `finish` returns the
 * block still open. A block is complete once the `diff --git` line of the next
 * file has arrived.
 */
export class DiffStreamParser {
  private buffer = ""
  private bufferedBytes = 0
  private skipping = false
  private skipCarry = ""
  private readonly maxFileBytes: number
  readonly notes: string[] = []

  constructor(options: DiffStreamParserOptions = {}) {
    const max = options.maxFileBytes ?? MAX_STREAM_FILE_BYTES
    if (!Number.isFinite(max) || max < 1) {
      throw new Error(
        `DiffStreamParser: maxFileBytes must be a finite number >= 1, got ${String(options.maxFileBytes)}`,
      )
    }
    this.maxFileBytes = max
  }

  /** Bytes held for the file block that has no closing boundary yet. */
  get pendingBytes(): number {
    return this.bufferedBytes
  }

  push(chunk: string): DiffFile[] {
    if (typeof chunk !== "string") {
      throw new Error(
        `DiffStreamParser.push: chunk must be a string, got ${typeof chunk}; decode bytes with chunkReader or TextDecoder first`,
      )
    }
    const emitted: DiffFile[] = []
    const rest = this.skipping ? this.resume(chunk) : chunk
    if (rest === null) return emitted

    this.buffer += rest
    this.bufferedBytes += byteLength(rest)
    this.drain(emitted)
    this.guard(emitted)
    return emitted
  }

  finish(): DiffFile[] {
    if (this.skipping) {
      this.skipping = false
      this.skipCarry = ""
      this.buffer = ""
      this.bufferedBytes = 0
      return []
    }
    const block = this.buffer
    this.buffer = ""
    this.bufferedBytes = 0
    if (block.length === 0) return []
    const emitted: DiffFile[] = []
    this.emitBlock(block, emitted)
    return emitted
  }

  /**
   * While a block is being skipped, only the tail can hold the start of the
   * next boundary. Keeping the last eleven characters means a marker split
   * across two chunks is still found.
   */
  private resume(chunk: string): string | null {
    const text = this.skipCarry + chunk
    this.skipCarry = ""
    const index = text.indexOf(BOUNDARY)
    if (index >= 0) {
      this.skipping = false
      return text.slice(index + 1)
    }
    this.skipCarry = text.slice(-BOUNDARY_LOOKBEHIND)
    return null
  }

  private drain(emitted: DiffFile[]): void {
    let cut = false
    for (;;) {
      const index = this.buffer.indexOf(BOUNDARY)
      if (index < 0) break
      const block = this.buffer.slice(0, index + 1)
      this.buffer = this.buffer.slice(index + 1)
      cut = true
      this.emitBlock(block, emitted)
    }
    if (cut) this.bufferedBytes = byteLength(this.buffer)
  }

  private guard(emitted: DiffFile[]): void {
    if (this.bufferedBytes <= this.maxFileBytes) return
    this.emitPlaceholder(this.buffer, emitted)
    this.skipCarry = this.buffer.slice(-BOUNDARY_LOOKBEHIND)
    this.buffer = ""
    this.bufferedBytes = 0
    this.skipping = true
  }

  private emitBlock(block: string, emitted: DiffFile[]): void {
    if (byteLength(block) > this.maxFileBytes) {
      this.emitPlaceholder(block, emitted)
      return
    }
    emitted.push(...parsePatch(block))
  }

  /**
   * Path extraction and header handling stay in `parsePatch`; only the payload
   * is dropped, so a placeholder has the same identity as the real file.
   */
  private emitPlaceholder(block: string, emitted: DiffFile[]): void {
    const newline = block.indexOf("\n")
    const header = newline < 0 ? block : block.slice(0, newline + 1)
    const parsed = parsePatch(header)[0]
    const path = parsed?.path ?? "unknown"
    const file: DiffFile = {
      path,
      oldPath: parsed?.oldPath ?? path,
      status: parsed?.status ?? "modified",
      additions: 0,
      deletions: 0,
      hunks: [],
      binary: false,
    }
    this.notes.push(
      `${megabytes(byteLength(block))} MB file block skipped: ${path}; run git diff -- ${path} to read it in full`,
    )
    emitted.push(file)
  }
}

export type DiffStreamOptions = {
  read: AsyncIterable<string> | Iterable<string>
  onFile?: (files: DiffFile[], note: string) => void
  signal?: AbortSignal
  maxFileBytes?: number
}

export type DiffStreamResult = {
  files: DiffFile[]
  note: string
  firstFileMs: number
  totalMs: number
}

function toAsyncIterator(source: AsyncIterable<string> | Iterable<string>): AsyncIterator<string> {
  const asAsync = source as AsyncIterable<string>
  if (typeof asAsync[Symbol.asyncIterator] === "function") return asAsync[Symbol.asyncIterator]()

  const asSync = source as Iterable<string>
  if (typeof asSync[Symbol.iterator] === "function") {
    const inner = asSync[Symbol.iterator]()
    return {
      next: (): Promise<IteratorResult<string>> => Promise.resolve(inner.next()),
      return: (): Promise<IteratorResult<string>> =>
        Promise.resolve(inner.return?.() ?? { done: true, value: undefined }),
    }
  }

  throw new Error("streamDiff: read must be an async or sync iterable of strings")
}

/**
 * Parses a diff as it arrives. `onFile` fires as soon as one file's block is
 * complete, so the UI can paint the tree before `git diff` exits. `firstFileMs`
 * is zero when no file was emitted (empty input, or aborted before the first
 * boundary).
 */
export async function streamDiff(options: DiffStreamOptions): Promise<DiffStreamResult> {
  const start = performance.now()
  const parser = new DiffStreamParser({ maxFileBytes: options.maxFileBytes })
  const files: DiffFile[] = []
  let firstFileMs = 0
  let sawFile = false

  const emit = (batch: DiffFile[]): void => {
    if (batch.length === 0) return
    files.push(...batch)
    if (!sawFile) {
      sawFile = true
      firstFileMs = performance.now() - start
    }
    options.onFile?.(batch, parser.notes.join("; "))
  }

  if (options.signal?.aborted) {
    return { files, note: "", firstFileMs: 0, totalMs: performance.now() - start }
  }

  const iterator = toAsyncIterator(options.read)
  let exhausted = false
  try {
    while (!options.signal?.aborted) {
      const step = await iterator.next()
      if (step.done) {
        exhausted = true
        break
      }
      if (typeof step.value !== "string") {
        throw new Error(
          `streamDiff: read yielded a non-string chunk (${typeof step.value}); pass chunkReader(stream, size) instead`,
        )
      }
      emit(parser.push(step.value))
    }
  } finally {
    if (!exhausted) await iterator.return?.()
  }

  if (exhausted) emit(parser.finish())
  return { files, note: parser.notes.join("; "), firstFileMs, totalMs: performance.now() - start }
}

export function chunkReader(source: string, size: number): AsyncGenerator<string>
export function chunkReader(source: ReadableStream<Uint8Array>, size: number): AsyncGenerator<string>
export function chunkReader(source: string | ReadableStream<Uint8Array>, size: number): AsyncGenerator<string> {
  if (!Number.isFinite(size) || size < 1) {
    throw new Error(`chunkReader: size must be a finite number >= 1, got ${String(size)}`)
  }
  if (typeof source === "string") return chunksOfString(source, size)
  return chunksOfStream(source, size)
}

async function* chunksOfString(source: string, size: number): AsyncGenerator<string> {
  for (let index = 0; index < source.length; index += size) {
    yield source.slice(index, index + size)
  }
}

/**
 * `size` is a character budget, not a byte budget: the decoder decides where
 * characters end, so a chunk can hold fewer bytes than `size` at worst and the
 * next chunk carries the continuation.
 */
async function* chunksOfStream(source: ReadableStream<Uint8Array>, size: number): AsyncGenerator<string> {
  const reader = source.getReader()
  const decoder = new TextDecoder()
  let pending = ""
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      pending += decoder.decode(value, { stream: true })
      if (pending.length >= size) {
        yield pending
        pending = ""
      }
    }
    pending += decoder.decode()
    if (pending.length > 0) yield pending
  } finally {
    reader.releaseLock()
  }
}
