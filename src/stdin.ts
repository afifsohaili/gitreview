/** Largest patch a review will read from stdin or a file, in bytes. */
export const STDIN_MAX_BYTES = 50 * 1024 * 1024

export type StdinErrorKind = "too-large" | "read-failed"

export class StdinError extends Error {
  readonly kind: StdinErrorKind

  constructor(kind: StdinErrorKind, message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = "StdinError"
    this.kind = kind
  }
}

export type DiffSource = { kind: "stdin" } | { kind: "file"; path: string }

export type DiffFileArg = { ok: true; source: DiffSource | null; rest: string[] } | { ok: false; error: string }

const VALUE_FLAGS = new Set(["-b", "-U", "--base", "--context", "--exclude", "--since", "--theme", "--config"])

function takesValue(argv: string[], index: number): boolean {
  const previous = argv[index - 1]
  return previous !== undefined && VALUE_FLAGS.has(previous)
}

/**
 * Splits `--diff-file <path|->` and a bare `-` out of argv before the flag
 * parser sees them. A `-` that is the value of another flag stays put, so
 * `--base -` still parses as a base. The remaining argv goes to `parseArgs`
 * unchanged.
 */
export function parseDiffFileArg(argv: string[]): DiffFileArg {
  const rest: string[] = []
  let source: DiffSource | null = null

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]
    if (arg === "--diff-file" || arg.startsWith("--diff-file=")) {
      if (source) return { ok: false, error: "--diff-file given twice; pass one patch source" }
      const inline = arg.startsWith("--diff-file=") ? arg.slice("--diff-file=".length) : undefined
      if (inline !== undefined) {
        if (inline.length === 0) return { ok: false, error: "--diff-file requires a path or - for stdin" }
        source = inline === "-" ? { kind: "stdin" } : { kind: "file", path: inline }
        continue
      }
      const next = argv[index + 1]
      if (next === undefined) return { ok: false, error: "--diff-file requires a path or - for stdin" }
      source = next === "-" ? { kind: "stdin" } : { kind: "file", path: next }
      index++
      continue
    }
    if (arg === "-" && !takesValue(argv, index)) {
      if (source) return { ok: false, error: "--diff-file already names a source; pass one patch source" }
      source = { kind: "stdin" }
      continue
    }
    rest.push(arg)
  }

  return { ok: true, source, rest }
}

export function isStdinDiff(argv: string[]): boolean {
  const parsed = parseDiffFileArg(argv)
  return parsed.ok && parsed.source?.kind === "stdin"
}

function tooLarge(bytes: number, maxBytes: number): StdinError {
  return new StdinError(
    "too-large",
    `stdin: patch is over ${maxBytes} B; pipe a smaller diff or pass --diff-file <path>`,
  )
}

/**
 * Reads a patch from a string or a byte stream. The cap is checked before the
 * buffer grows, so a runaway pipe stops early instead of eating memory. Bytes
 * are counted, not characters: the limit is on the pipe, not the terminal.
 */
export async function readDiffFromStdin(
  source: ReadableStream<Uint8Array> | string,
  options: { maxBytes?: number } = {},
): Promise<string> {
  const maxBytes = options.maxBytes ?? STDIN_MAX_BYTES
  if (typeof source === "string") {
    const bytes = Buffer.byteLength(source, "utf8")
    if (bytes > maxBytes) throw tooLarge(bytes, maxBytes)
    return source
  }

  const reader = source.getReader()
  const decoder = new TextDecoder()
  let text = ""
  let bytes = 0

  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      bytes += value.byteLength
      if (bytes > maxBytes) throw tooLarge(bytes, maxBytes)
      text += decoder.decode(value, { stream: true })
    }
  } catch (error) {
    await reader.cancel(error).catch(() => undefined)
    if (error instanceof StdinError) throw error
    const message = error instanceof Error ? error.message : String(error)
    throw new StdinError(
      "read-failed",
      `stdin: cannot read the patch (${message}); write it to a file and pass --diff-file <path>`,
      { cause: error },
    )
  }

  text += decoder.decode()
  return text
}
