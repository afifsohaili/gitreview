/** Bytes of UTF-8 payload a single OSC52 write may carry. */
export const OSC52_MAX_BYTES = 100 * 1024

export type Multiplexer = {
  tmux: boolean
  screen: boolean
}

export type Osc52Options = {
  tmux?: boolean
  screen?: boolean
  maxBytes?: number
}

export type CopyOptions = Osc52Options & {
  write?: (sequence: string) => void
}

export type CopyResult = {
  ok: boolean
  bytes: number
  reason: string
}

function payloadBytes(text: string): number {
  return Buffer.byteLength(text, "utf8")
}

/**
 * The OSC52 clipboard write as an escape sequence, base64 over UTF-8. tmux and
 * screen swallow the raw sequence, so both are wrapped in a device-control
 * string; tmux wins when a tmux session reports `TERM=screen-256color`.
 * Null means the caller should fall back: empty text, or more bytes than the
 * terminal accepts in one sequence.
 */
export function osc52(text: string, options: Osc52Options = {}): string | null {
  const maxBytes = options.maxBytes ?? OSC52_MAX_BYTES
  if (text.length === 0) return null
  const bytes = payloadBytes(text)
  if (bytes === 0 || bytes > maxBytes) return null
  const encoded = Buffer.from(text, "utf8").toString("base64")
  const sequence = `\u001b]52;c;${encoded}\u0007`
  if (options.tmux) return `\u001bPtmux;\u001b${sequence}\u001b\\`
  if (options.screen) return `\u001bP${sequence}\u001b\\`
  return sequence
}

export function detectMultiplexer(env: Record<string, string | undefined>): Multiplexer {
  const term = env.TERM ?? ""
  const tmux = Boolean(env.TMUX) || term.startsWith("tmux")
  return {
    tmux,
    screen: !tmux && (Boolean(env.STY) || term.startsWith("screen")),
  }
}

/**
 * Writes the payload through the injected `write` seam and reports what
 * happened. Never throws: a broken pipe or a closed terminal is a fallback, not
 * a crash, because the caller still has the status line and `yank.txt`.
 */
export function copyText(text: string, options: CopyOptions = {}): CopyResult {
  const bytes = payloadBytes(text)
  if (text.length === 0) return { ok: false, bytes: 0, reason: "copy: empty text" }
  const maxBytes = options.maxBytes ?? OSC52_MAX_BYTES
  if (bytes > maxBytes) {
    return { ok: false, bytes, reason: `copy: ${bytes} B over the ${maxBytes} B cap` }
  }
  const sequence = osc52(text, options)
  if (!sequence) return { ok: false, bytes, reason: "copy: no escape sequence" }
  if (!options.write) return { ok: false, bytes, reason: "copy: stdout is not a TTY" }
  try {
    options.write(sequence)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, bytes, reason: `copy: write failed (${message})` }
  }
  return { ok: true, bytes, reason: "" }
}
