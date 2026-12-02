import { describe, expect, it } from "bun:test"
import { buildPrompt, makeComment } from "../src/comments"
import {
  isProbablySecretFile,
  redactSecrets,
  safePrompt,
  safeQuote,
  sanitizePath,
  stripControl,
  type SecretFinding,
} from "../src/safety"

const openaiKey = "sk-" + "a".repeat(24)
const githubKey = "ghp_" + "B".repeat(36)
const slackKey = "xoxb-" + "1234567890-abcdef"
const awsKey = "AKIAIOSFODNN7EXAMPLE"
const googleKey = "AIza" + "c".repeat(35)
const rsaKey = "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----"
const hexBlob = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"
const b64Blob = "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo+/"

const kinds = (findings: SecretFinding[]): string[] => findings.map((finding) => finding.kind)

describe("stripControl", () => {
  it("removes SGR colour codes", () => {
    expect(stripControl("\x1b[31mred\x1b[0m")).toBe("red")
  })

  it("removes cursor and screen control sequences", () => {
    expect(stripControl("\x1b[2J\x1b[H\x1b[1;1Hx")).toBe("x")
  })

  it("keeps the label of an OSC 8 hyperlink", () => {
    expect(stripControl("\x1b]8;;https://evil.example\x1b\\click\x1b]8;;\x1b\\")).toBe("click")
  })

  it("removes an OSC 52 clipboard payload", () => {
    expect(stripControl("\x1b]52;c;SGVsbG8gV29ybGQ=\x07tail")).toBe("tail")
  })

  it("removes an OSC window title", () => {
    expect(stripControl("\x1b]0;pwned\x07prompt")).toBe("prompt")
  })

  it("removes DCS, APC, PM and SOS strings", () => {
    expect(stripControl("\x1bPq#0;2;0;0;0\x1b\\a")).toBe("a")
    expect(stripControl("\x1b_Gf=100\x1b\\b")).toBe("b")
    expect(stripControl("\x1b^private\x1b\\c")).toBe("c")
    expect(stripControl("\x1bXpayload\x1b\\d")).toBe("d")
  })

  it("removes two-byte escapes", () => {
    expect(stripControl("a\x1b7b\x1b8c\x1b=d")).toBe("abcd")
  })

  it("removes C0 controls, DEL and C1 controls", () => {
    expect(stripControl("\x00a\x01b\x07c\x08d\x0be\x0cf")).toBe("abcdef")
    expect(stripControl("a\x7fb\x85c")).toBe("abc")
  })

  it("removes the 8-bit CSI introducer and its sequence", () => {
    expect(stripControl("\x9b31mred")).toBe("red")
    expect(stripControl("\x9d0;title\x07x")).toBe("x")
    expect(stripControl("\x9fapc\x9cy")).toBe("y")
  })

  it("strips nested sequences", () => {
    const hostile = "\x1b[1m\x1b[38;5;196mred\x1b[0m \x1b]8;;https://x\x1b\\link\x1b]8;;\x1b\\\x1b[0m"
    expect(stripControl(hostile)).toBe("red link")
  })

  it("drops only the introducer of an unterminated CSI", () => {
    expect(stripControl("a\x1b[31")).toBe("a31")
    expect(stripControl("a\x1b[31\nb")).toBe("a31\nb")
  })

  it("drops the remainder of an unterminated OSC", () => {
    expect(stripControl("a\x1b]0;title")).toBe("a")
    expect(stripControl("a\x1b]8;;https://x")).toBe("a")
  })

  it("removes a lone escape", () => {
    expect(stripControl("abc\x1b")).toBe("abc")
    expect(stripControl("\x1b")).toBe("")
  })

  it("preserves ordinary unicode", () => {
    const text = "héllo 世界 🎉 مرحبا e\u0301 日本語"
    expect(stripControl(text)).toBe(text)
  })

  it("does not split surrogate pairs", () => {
    expect(stripControl("🎉\x1b[31m🎉")).toBe("🎉🎉")
  })

  it("keeps tab and newline by default", () => {
    expect(stripControl("a\tb\nc")).toBe("a\tb\nc")
  })

  it("drops tab when keepTab is false", () => {
    expect(stripControl("a\tb\nc", { keepTab: false })).toBe("ab\nc")
  })

  it("drops newline when keepNewline is false", () => {
    expect(stripControl("a\tb\nc", { keepNewline: false })).toBe("a\tbc")
  })

  it("drops both controls when both options are false", () => {
    expect(stripControl("a\tb\nc", { keepTab: false, keepNewline: false })).toBe("abc")
  })

  it("drops carriage return even when newline is kept", () => {
    expect(stripControl("a\r\nb")).toBe("a\nb")
  })

  it("leaves plain diff text unchanged", () => {
    const plain = "const x = 1\n\tif (x) { return \"\\n\" }\n"
    expect(stripControl(plain)).toBe(plain)
  })

  it("is deterministic", () => {
    const hostile = "\x1b[31m\x1b]8;;u\x1b\\x\x1b]8;;\x1b\\\x07"
    expect(stripControl(hostile)).toBe(stripControl(hostile))
  })

  it("never returns more characters than it received", () => {
    const samples = ["", "\x1b[31m", "\x1b]8;;u\x1b\\x", "\x9b31m", "a\x1bP", "héllo"]
    for (const sample of samples) {
      expect(stripControl(sample).length).toBeLessThanOrEqual(sample.length)
    }
  })

  it("handles empty input", () => {
    expect(stripControl("")).toBe("")
  })
})

describe("sanitizePath", () => {
  const allowed = [
    "src/a.ts",
    "a/b/c.txt",
    "file with spaces.ts",
    "üñî/文件.ts",
    "a/./b",
    "src/deep/nested/path/file.go",
    ".gitreview/notes.md",
  ]

  const rejected: [string, string][] = [
    ["", "empty path"],
    ["\x00etc/passwd", "embedded NUL"],
    ["a/\x00b", "embedded NUL"],
    ["a/\x1bb", "control character"],
    ["a/\tb", "control character"],
    ["a/\x7fb", "control character"],
    ["/etc/passwd", "absolute path"],
    ["\\windows\\system32", "absolute path"],
    ["\\\\server\\share", "absolute path"],
    ["C:\\Users\\me", "absolute path"],
    ["C:/Users/me", "absolute path"],
    ["c:", "absolute path"],
    ["~/secrets", "home path"],
    ["~", "home path"],
    ["file:///etc/passwd", "absolute path"],
    ["../etc/passwd", "path traversal"],
    ["a/../../etc/passwd", "path traversal"],
    ["a/..", "path traversal"],
    ["..\\..\\win.ini", "path traversal"],
    ["a/b/../c", "path traversal"],
  ]

  it("accepts ordinary repository paths", () => {
    for (const path of allowed) {
      const result = sanitizePath(path)
      expect(result.ok).toBe(true)
      expect(result.path).toBe(path)
      expect(result.reason).toBe("")
    }
  })

  it("rejects hostile paths with a reason", () => {
    for (const [path, reason] of rejected) {
      const result = sanitizePath(path)
      expect(result.ok).toBe(false)
      expect(result.reason).toBe(reason)
      expect(result.path).toBe(path)
    }
  })

  it("does not grow the path", () => {
    for (const path of allowed) {
      expect(sanitizePath(path).path.length).toBeLessThanOrEqual(path.length)
    }
  })
})

describe("redactSecrets", () => {
  it("redacts an OpenAI key", () => {
    const text = `key ${openaiKey} here`
    const result = redactSecrets(text)
    expect(result.text).toBe("key *** here")
    expect(result.findings).toEqual([
      { kind: "openai", index: text.indexOf(openaiKey), length: openaiKey.length },
    ])
  })

  it("does not redact a short sk- token", () => {
    expect(redactSecrets("sk-short").findings).toEqual([])
    expect(redactSecrets("sk-").findings).toEqual([])
  })

  it("redacts every GitHub token prefix", () => {
    for (const prefix of ["ghp", "gho", "ghu", "ghs", "ghr"]) {
      const token = `${prefix}_${"d".repeat(36)}`
      const result = redactSecrets(`token ${token}`)
      expect(result.text).toBe("token ***")
      expect(kinds(result.findings)).toEqual(["github"])
    }
  })

  it("does not redact a short GitHub token", () => {
    expect(redactSecrets("ghp_shorttoken").findings).toEqual([])
    expect(redactSecrets("xghp_" + "d".repeat(36)).findings).toEqual([])
  })

  it("redacts every Slack token prefix", () => {
    for (const prefix of ["xoxb", "xoxa", "xoxp", "xoxr", "xoxs"]) {
      const token = `${prefix}-1234567890-abcdefgh`
      const result = redactSecrets(`slack ${token}`)
      expect(result.text).toBe("slack ***")
      expect(kinds(result.findings)).toEqual(["slack"])
    }
  })

  it("does not redact an unknown Slack prefix or a short value", () => {
    expect(redactSecrets("xoxz-1234567890-abcdefgh").findings).toEqual([])
    expect(redactSecrets("xoxb-short").findings).toEqual([])
  })

  it("redacts an AWS access key id", () => {
    const result = redactSecrets(`aws ${awsKey}`)
    expect(result.text).toBe("aws ***")
    expect(kinds(result.findings)).toEqual(["aws"])
  })

  it("does not redact a short or ASIA-prefixed id", () => {
    expect(redactSecrets("AKIA1234").findings).toEqual([])
    expect(redactSecrets("ASIAIOSFODNN7EXAMPLE").findings).toEqual([])
  })

  it("redacts a Google API key", () => {
    const result = redactSecrets(`google ${googleKey}`)
    expect(result.text).toBe("google ***")
    expect(kinds(result.findings)).toEqual(["google"])
  })

  it("does not redact a short Google key", () => {
    expect(redactSecrets("AIzashort").findings).toEqual([])
  })

  it("redacts a private key block", () => {
    const text = `before\n${rsaKey}\nafter`
    const result = redactSecrets(text)
    expect(result.text).toBe("before\n***\nafter")
    expect(result.findings).toEqual([
      { kind: "private-key", index: text.indexOf(rsaKey), length: rsaKey.length },
    ])
  })

  it("redacts an unterminated private key block to the end", () => {
    const text = "-----BEGIN OPENSSH PRIVATE KEY-----\nAAAAB3NzaC1yc2E"
    const result = redactSecrets(text)
    expect(result.text).toBe("***")
    expect(result.findings).toEqual([{ kind: "private-key", index: 0, length: text.length }])
  })

  it("does not redact a public key block", () => {
    expect(redactSecrets("-----BEGIN PUBLIC KEY-----\nMIIB\n-----END PUBLIC KEY-----").findings).toEqual([])
  })

  it("redacts only the bearer token", () => {
    const text = "Authorization: Bearer abcdef1234567890"
    const token = "abcdef1234567890"
    const result = redactSecrets(text)
    expect(result.text).toBe("Authorization: Bearer ***")
    expect(result.findings).toEqual([
      { kind: "bearer", index: text.indexOf(token), length: token.length },
    ])
  })

  it("does not redact a short bearer value", () => {
    expect(redactSecrets("Bearer short").findings).toEqual([])
  })

  it("redacts a password assignment, keeping the label and quotes", () => {
    const text = 'password = "s3cr3t"'
    const result = redactSecrets(text)
    expect(result.text).toBe('password = "***"')
    expect(result.findings).toEqual([
      { kind: "password", index: text.indexOf("s3cr3t"), length: "s3cr3t".length },
    ])
  })

  it("redacts a bare password assignment", () => {
    expect(redactSecrets("password=hunter2").text).toBe("password=***")
    expect(redactSecrets("PASSWORD: abc").text).toBe("PASSWORD: ***")
    expect(redactSecrets("pwd: xyz").text).toBe("pwd: ***")
  })

  it("redacts a token assignment", () => {
    const result = redactSecrets("token=abc123")
    expect(result.text).toBe("token=***")
    expect(kinds(result.findings)).toEqual(["token"])
  })

  it("redacts a secret assignment", () => {
    expect(redactSecrets("secret=abc").text).toBe("secret=***")
    expect(redactSecrets("client_secret=zzz").text).toBe("client_secret=***")
    expect(kinds(redactSecrets("api_key: kkk").findings)).toEqual(["secret"])
  })

  it("does not redact labels without a value", () => {
    expect(redactSecrets("password=").findings).toEqual([])
    expect(redactSecrets("token=").findings).toEqual([])
    expect(redactSecrets("secret:").findings).toEqual([])
    expect(redactSecrets('secret=""').findings).toEqual([])
  })

  it("does not redact a word containing the label", () => {
    expect(redactSecrets("passwordless = true").findings).toEqual([])
    expect(redactSecrets("tokens = 5").findings).toEqual([])
    expect(redactSecrets("the secret plan").findings).toEqual([])
  })

  it("redacts a quoted hex blob", () => {
    const text = `hash = "${hexBlob}"`
    const result = redactSecrets(text)
    expect(result.text).toBe('hash = "***"')
    expect(result.findings).toEqual([
      { kind: "blob", index: text.indexOf(hexBlob), length: hexBlob.length },
    ])
  })

  it("redacts a quoted base64 blob", () => {
    const text = `data = '${b64Blob}'`
    const result = redactSecrets(text)
    expect(result.text).toBe("data = '***'")
    expect(kinds(result.findings)).toEqual(["blob"])
  })

  it("does not redact a short blob, a kebab name or a lowercase word", () => {
    expect(redactSecrets('x = "0123456789abcdef0123456789abcde"').findings).toEqual([])
    expect(redactSecrets('x = "my-long-kebab-identifier-name-with-many-words"').findings).toEqual([])
    expect(redactSecrets('x = "abcdefghijklmnopqrstuvwxyzabcdef"').findings).toEqual([])
  })

  it("finds multiple secrets in stable index order", () => {
    const text = `hello ${openaiKey} and ${githubKey} done`
    const result = redactSecrets(text)
    expect(result.text).toBe("hello *** and *** done")
    expect(result.findings).toEqual([
      { kind: "openai", index: text.indexOf(openaiKey), length: openaiKey.length },
      { kind: "github", index: text.indexOf(githubKey), length: githubKey.length },
    ])
  })

  it("keeps the outer match when secrets nest", () => {
    const text = `key: ${rsaKey}`
    const result = redactSecrets(text)
    expect(result.findings.length).toBe(1)
    expect(result.findings[0].kind).toBe("private-key")
  })

  it("never alters non-secret text", () => {
    const text = "const value = compute(1, 2) // stays"
    const result = redactSecrets(text)
    expect(result.text).toBe(text)
    expect(result.findings).toEqual([])
  })

  it("never returns more characters than it received", () => {
    const samples = [
      "password=x",
      `Bearer ${"a".repeat(12)}`,
      openaiKey.slice(0, 17),
      `"${hexBlob}"`,
      "token=a",
    ]
    for (const sample of samples) {
      expect(redactSecrets(sample).text.length).toBeLessThanOrEqual(sample.length)
    }
  })

  it("is deterministic", () => {
    const text = `a ${openaiKey} b token=abc c`
    expect(redactSecrets(text)).toEqual(redactSecrets(text))
  })

  it("returns the input untouched when there is nothing to redact", () => {
    expect(redactSecrets("")).toEqual({ text: "", findings: [] })
    expect(redactSecrets("plain diff line")).toEqual({ text: "plain diff line", findings: [] })
  })
})

describe("safePrompt", () => {
  it("strips escapes and redacts secrets in one pass", () => {
    const hostile = `\x1b[31mconst key = '${openaiKey}'\x1b[0m\nline two`
    const result = safePrompt(hostile)
    expect(result.redacted).toBe(true)
    expect(result.text).not.toContain("\x1b")
    expect(result.text).not.toContain("sk-")
    expect(result.text).toContain("const key = '***'")
    expect(result.text).toContain("\nline two")
  })

  it("reports no redaction for clean text", () => {
    expect(safePrompt("plain\nprompt")).toEqual({ text: "plain\nprompt", redacted: false })
  })

  it("preserves unicode and indentation", () => {
    const text = "日本語 🎉\n\tindented"
    expect(safePrompt(text)).toEqual({ text, redacted: false })
  })

  it("is idempotent", () => {
    const once = safePrompt(`\x1b[1mtoken=abc123\x1b[0m`).text
    expect(safePrompt(once).text).toBe(once)
  })

  it("sanitizes a review prompt built from hostile comments", () => {
    const comment = makeComment({
      path: "src/a.ts",
      side: "new",
      line: 2,
      quote: `\x1b[31mconst key = '${openaiKey}'\x1b[0m`,
      note: "leaked token=abc123",
    })
    const prompt = buildPrompt([comment], { base: "main", fileCount: 1 })
    const result = safePrompt(prompt)
    expect(result.redacted).toBe(true)
    expect(result.text).toContain("src/a.ts:2")
    expect(result.text).not.toContain("\x1b")
    expect(result.text).not.toContain("sk-")
    expect(result.text).not.toContain("token=abc123")
    expect(result.text.length).toBeLessThanOrEqual(prompt.length)
  })

  it("never returns more characters than it received", () => {
    const samples = ["\x1b[31m", "password=x", "", "héllo"]
    for (const sample of samples) {
      expect(safePrompt(sample).text.length).toBeLessThanOrEqual(sample.length)
    }
  })
})

describe("safeQuote", () => {
  it("strips colour from a diff line", () => {
    expect(safeQuote("\x1b[32mconst x = 1\x1b[0m")).toBe("const x = 1")
  })

  it("flattens tabs and newlines to single spaces", () => {
    expect(safeQuote("\tif (x) {")).toBe("if (x) {")
    expect(safeQuote("a\nb")).toBe("a b")
    expect(safeQuote("a\r\nb")).toBe("a b")
    expect(safeQuote("a\n\n\tb")).toBe("a b")
  })

  it("redacts a secret on the quoted line", () => {
    const quote = safeQuote(`const key = "${openaiKey}"`)
    expect(quote).not.toContain("sk-")
    expect(quote).toContain("***")
  })

  it("returns one line with no control characters", () => {
    const quote = safeQuote("\x1b[31ma\r\nb\x07c\x1b[0m")
    expect(quote).toBe("a bc")
    expect(quote).not.toContain("\n")
    expect(quote).not.toContain("\x1b")
  })

  it("caps the quote at the default limit", () => {
    const quote = safeQuote("x".repeat(400))
    expect(quote.length).toBe(300)
    expect(quote.endsWith("…")).toBe(true)
  })

  it("caps the quote at a custom limit", () => {
    expect(safeQuote("abcdefghij", 4)).toBe("abc…")
    expect(safeQuote("abc", 4)).toBe("abc")
    expect(safeQuote("abc", 0)).toBe("")
  })

  it("truncates on code points, not code units", () => {
    const quote = safeQuote("🎉".repeat(20), 5)
    expect(Array.from(quote).length).toBe(5)
    expect(quote).toBe("🎉🎉🎉🎉…")
  })

  it("handles empty input", () => {
    expect(safeQuote("")).toBe("")
  })

  it("never returns more characters than it received", () => {
    const samples = ["", "\x1b[31m", "\t\t", "a\nb", "🎉🎉", "x".repeat(400)]
    for (const sample of samples) {
      expect(safeQuote(sample).length).toBeLessThanOrEqual(sample.length)
    }
  })
})

describe("isProbablySecretFile", () => {
  const secret = [
    ".env",
    ".env.local",
    ".env.production",
    "config/.env",
    "app.env",
    ".envrc",
    "server.pem",
    "keys/server.key",
    "id_rsa",
    "id_ed25519",
    "credentials",
    "aws/credentials",
    "credentials.json",
    "secrets.yml",
    "secrets.json",
    "app.keystore",
    "release.jks",
    "cert.p12",
    "cert.pfx",
    ".npmrc",
    ".netrc",
    "keystore",
    "credentials.txt.bak.tmp",
  ]

  const ordinary = [
    "src/a.ts",
    "test/safety.test.ts",
    "README.md",
    "docs/keystore.md",
    "keyboard.ts",
    "env.ts",
    "id_rsa.pub",
    "monkey",
    "secret-plan.md",
  ]

  it("flags likely secret files", () => {
    for (const path of secret) expect(isProbablySecretFile(path)).toBe(true)
  })

  it("leaves ordinary source files alone", () => {
    for (const path of ordinary) expect(isProbablySecretFile(path)).toBe(false)
  })

  it("is case-insensitive", () => {
    expect(isProbablySecretFile("CONFIG/.ENV")).toBe(true)
    expect(isProbablySecretFile("ID_RSA")).toBe(true)
  })

  it("handles empty and directory-like input", () => {
    expect(isProbablySecretFile("")).toBe(false)
    expect(isProbablySecretFile("src/")).toBe(false)
  })
})
