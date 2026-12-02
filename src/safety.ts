const ESC = 0x1b
const BEL = 0x07

export type StripOptions = {
  keepTab?: boolean
  keepNewline?: boolean
}

function isControl(code: number): boolean {
  return code < 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f)
}

/** CSI ends at the first final byte; without one, only the introducer is removed. */
function skipCsi(chars: string[], start: number): number {
  let index = start
  while (index < chars.length) {
    const code = chars[index].codePointAt(0) ?? 0
    if (code >= 0x40 && code <= 0x7e) return index + 1
    if (code < 0x20 || code === 0x7f || code > 0x7e) return start
    index += 1
  }
  return start
}

/** OSC, DCS, APC, PM and SOS end at BEL or ST; without one, the rest belongs to the string. */
function skipString(chars: string[], start: number): number {
  let index = start
  while (index < chars.length) {
    const code = chars[index].codePointAt(0) ?? 0
    if (code === BEL || code === 0x9c) return index + 1
    if (code === ESC && chars[index + 1] === "\\") return index + 2
    index += 1
  }
  return chars.length
}

function skipEscape(chars: string[], start: number): number {
  const next = chars[start + 1]
  if (next === undefined) return start + 1
  if (next === "[") return skipCsi(chars, start + 2)
  if (next === "]") return skipString(chars, start + 2)
  if (next === "P" || next === "X" || next === "^" || next === "_") return skipString(chars, start + 2)

  let index = start + 1
  while (index < chars.length) {
    const code = chars[index].codePointAt(0) ?? 0
    if (code >= 0x20 && code <= 0x2f) {
      index += 1
      continue
    }
    if (code >= 0x30 && code <= 0x7e) return index + 1
    break
  }
  return index
}

/**
 * Remove terminal escape sequences and control characters from untrusted text.
 * Diff text reaches a terminal and an agent prompt unmodified, so a hostile
 * branch could otherwise paint the screen or set the clipboard. Tab and newline
 * are kept by default because they carry the diff's shape. Ordinary unicode is
 * never touched, and the result is never longer than the input.
 */
export function stripControl(text: string, options: StripOptions = {}): string {
  const keepTab = options.keepTab ?? true
  const keepNewline = options.keepNewline ?? true
  const chars = Array.from(text)
  const out: string[] = []
  let index = 0

  while (index < chars.length) {
    const char = chars[index]
    const code = char.codePointAt(0) ?? 0
    if (code === ESC) {
      index = skipEscape(chars, index)
      continue
    }
    if (code === 0x9b) {
      index = skipCsi(chars, index + 1)
      continue
    }
    if (code === 0x9d || code === 0x90 || code === 0x9f || code === 0x9e || code === 0x98) {
      index = skipString(chars, index + 1)
      continue
    }
    if (code === 0x0a && keepNewline) {
      out.push(char)
      index += 1
      continue
    }
    if (code === 0x09 && keepTab) {
      out.push(char)
      index += 1
      continue
    }
    if (isControl(code)) {
      index += 1
      continue
    }
    out.push(char)
    index += 1
  }

  return out.join("")
}

export type PathCheck = {
  ok: boolean
  path: string
  reason: string
}

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/

/**
 * Reject a path that could escape the repository or smuggle a control byte.
 * A rejected path is returned unchanged so the caller can log what it saw.
 */
export function sanitizePath(path: string): PathCheck {
  const reject = (reason: string): PathCheck => ({ ok: false, path, reason })
  if (path.length === 0) return reject("empty path")
  if (path.includes("\u0000")) return reject("embedded NUL")
  if (CONTROL.test(path)) return reject("control character")
  if (path.startsWith("/") || path.startsWith("\\")) return reject("absolute path")
  if (/^[A-Za-z]:/.test(path)) return reject("absolute path")
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(path)) return reject("absolute path")
  if (path === "~" || path.startsWith("~/") || path.startsWith("~\\")) return reject("home path")
  if (path.split(/[\\/]+/).includes("..")) return reject("path traversal")
  return { ok: true, path, reason: "" }
}

export const SECRET_KINDS = [
  "openai",
  "github",
  "slack",
  "aws",
  "google",
  "private-key",
  "bearer",
  "password",
  "token",
  "secret",
  "blob",
] as const

export type SecretKind = (typeof SECRET_KINDS)[number]

export type SecretFinding = {
  kind: SecretKind
  index: number
  length: number
}

export type RedactResult = {
  text: string
  findings: SecretFinding[]
}

type Span = {
  index: number
  length: number
}

type Rule = {
  kind: SecretKind | ((match: RegExpMatchArray) => SecretKind)
  pattern: RegExp
  span: (match: RegExpMatchArray) => Span
  accept?: (match: RegExpMatchArray) => boolean
}

function whole(match: RegExpMatchArray): Span {
  return { index: match.index ?? 0, length: match[0].length }
}

function tail(match: RegExpMatchArray, group: number): Span {
  const value = match[group] ?? ""
  return { index: (match.index ?? 0) + match[0].length - value.length, length: value.length }
}

function credentialKind(match: RegExpMatchArray): SecretKind {
  const label = (match[1] ?? "").toLowerCase()
  if (label.startsWith("pass") || label === "pwd") return "password"
  if (label === "token") return "token"
  return "secret"
}

/** A blob needs evidence of encoding: all hex, base64 punctuation, or mixed case plus a digit. */
function looksLikeBlob(value: string): boolean {
  if (/^[0-9a-fA-F]+$/.test(value)) return true
  if (/[+/=]/.test(value)) return true
  return /[a-z]/.test(value) && /[A-Z]/.test(value) && /[0-9]/.test(value)
}

const RULES: Rule[] = [
  {
    kind: "private-key",
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g,
    span: whole,
  },
  {
    kind: "bearer",
    pattern: /\bBearer\s+([A-Za-z0-9._~+/=-]{10,})/gi,
    span: (match) => tail(match, 1),
  },
  {
    kind: credentialKind,
    pattern:
      /\b(password|passwd|pwd|token|secret|api[_-]?key|apikey|access[_-]?key|client[_-]?secret)\b\s*[:=]\s*(["']?)([^\s"'`&,;<>]{1,})/gi,
    span: (match) => tail(match, 3),
  },
  {
    kind: "openai",
    pattern: /(?<![A-Za-z0-9_-])sk-[A-Za-z0-9_-]{16,}/g,
    span: whole,
  },
  {
    kind: "github",
    pattern: /(?<![A-Za-z0-9_])gh[pousr]_[A-Za-z0-9]{20,}/g,
    span: whole,
  },
  {
    kind: "slack",
    pattern: /(?<![A-Za-z0-9_])xox[baprs]-[A-Za-z0-9-]{10,}/g,
    span: whole,
  },
  {
    kind: "aws",
    pattern: /(?<![A-Z0-9])AKIA[0-9A-Z]{16}/g,
    span: whole,
  },
  {
    kind: "google",
    pattern: /(?<![A-Za-z0-9_-])AIza[0-9A-Za-z_-]{35}/g,
    span: whole,
  },
  {
    kind: "blob",
    pattern: /(["'])([A-Za-z0-9+/=]{32,})\1/g,
    span: (match) => ({ index: (match.index ?? 0) + 1, length: (match[2] ?? "").length }),
    accept: (match) => looksLikeBlob(match[2] ?? ""),
  },
]

function redactionFor(length: number): string {
  return length >= 3 ? "***" : "*".repeat(length)
}

/**
 * Replace secrets in untrusted text with stars and report where they were.
 * An agent prompt is an exfiltration path: a diff can carry a key the author
 * forgot was there. Findings point at the secret span in the original text, in
 * ascending index order, and the result is never longer than the input.
 */
export function redactSecrets(text: string): RedactResult {
  if (text.length === 0) return { text, findings: [] }

  const candidates: Array<SecretFinding & { order: number }> = []
  RULES.forEach((rule, order) => {
    const pattern = new RegExp(rule.pattern.source, rule.pattern.flags)
    for (const match of text.matchAll(pattern)) {
      if (match[0].length === 0) continue
      if (rule.accept && !rule.accept(match)) continue
      const span = rule.span(match)
      if (span.length <= 0) continue
      candidates.push({
        kind: typeof rule.kind === "function" ? rule.kind(match) : rule.kind,
        index: span.index,
        length: span.length,
        order,
      })
    }
  })

  if (candidates.length === 0) return { text, findings: [] }

  candidates.sort((a, b) => a.index - b.index || b.length - a.length || a.order - b.order)

  const findings: SecretFinding[] = []
  let cursor = 0
  for (const candidate of candidates) {
    if (candidate.index < cursor) continue
    findings.push({ kind: candidate.kind, index: candidate.index, length: candidate.length })
    cursor = candidate.index + candidate.length
  }

  let out = ""
  let at = 0
  for (const finding of findings) {
    out += text.slice(at, finding.index)
    out += redactionFor(finding.length)
    at = finding.index + finding.length
  }
  out += text.slice(at)

  return { text: out, findings }
}

export type SafePrompt = {
  text: string
  redacted: boolean
}

/** The pipeline an agent prompt must pass: strip escapes, then redact secrets. */
export function safePrompt(text: string): SafePrompt {
  const stripped = stripControl(text, { keepTab: true, keepNewline: true })
  const redacted = redactSecrets(stripped)
  return { text: redacted.text, redacted: redacted.findings.length > 0 }
}

const QUOTE_LIMIT = 300

/**
 * A diff line stored on a comment: one line, no escapes, no secrets, capped.
 * Newlines and tabs become spaces so the quote cannot break out of the
 * `> quoted line` block in the prompt.
 */
export function safeQuote(text: string, limit = QUOTE_LIMIT): string {
  if (limit < 1) return ""
  const flattened = text.replace(/[\t\n\r\v\f]+/g, " ")
  const stripped = stripControl(flattened, { keepTab: false, keepNewline: false }).trim()
  const redacted = redactSecrets(stripped).text
  const chars = Array.from(redacted)
  if (chars.length <= limit) return redacted
  return chars.slice(0, limit - 1).join("") + "…"
}

const SECRET_BASENAMES = new Set([
  ".env",
  ".envrc",
  ".npmrc",
  ".netrc",
  ".pgpass",
  ".htpasswd",
  "credentials",
  "secrets",
  "keystore",
  "id_rsa",
  "id_dsa",
  "id_ecdsa",
  "id_ed25519",
])

const SECRET_EXTENSIONS = [".pem", ".key", ".p12", ".pfx", ".jks", ".keystore", ".kdbx", ".p8"]

/** Whether a changed file is likely to hold credentials and deserves a warning. */
export function isProbablySecretFile(path: string): boolean {
  const base = (path.split(/[\\/]/).pop() ?? "").toLowerCase()
  if (base.length === 0) return false
  if (base === ".env" || base.startsWith(".env.") || base.endsWith(".env")) return true
  if (SECRET_BASENAMES.has(base)) return true
  if (base === "secrets" || base.startsWith("secrets.")) return true
  if (/^id_(rsa|dsa|ecdsa|ed25519)(\.|$)/.test(base)) return !base.endsWith(".pub")
  if (SECRET_EXTENSIONS.some((extension) => base.endsWith(extension))) return true
  return base.includes("credential")
}
