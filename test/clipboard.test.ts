import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { copyText, detectMultiplexer, osc52 } from "../src/clipboard"
import { readDiffFromStdin, StdinError, isStdinDiff, parseDiffFileArg } from "../src/stdin"

const bin = path.join(import.meta.dir, "..", "bin", "gitreview.ts")
const dirs: string[] = []

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

const PATCH = `diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,4 @@
 one
 two
+three
`

function byteStream(text: string, chunk = 2): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text)
  let at = 0
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (at >= bytes.length) return controller.close()
      controller.enqueue(bytes.slice(at, at + chunk))
      at += chunk
    },
  })
}

function failingStream(error: Error): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.error(error)
    },
  })
}

async function cli(args: string[], cwd: string, input?: string): Promise<{ code: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn(["bun", "run", bin, ...args], {
    cwd,
    stdin: input === undefined ? "ignore" : "pipe",
    stdout: "pipe",
    stderr: "pipe",
  })
  if (input !== undefined && proc.stdin) {
    proc.stdin.write(input)
    await proc.stdin.end()
  }
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ])
  return { code: await proc.exited, stdout, stderr }
}

async function scratch(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

describe("osc52", () => {
  test("wraps the text in a base64 OSC52 sequence", () => {
    expect(osc52("hello")).toBe("\u001b]52;c;aGVsbG8=\u0007")
  })

  test("encodes UTF-8 bytes before base64", () => {
    const sequence = osc52("héllo") ?? ""
    const payload = sequence.slice("\u001b]52;c;".length, -1)
    expect(Buffer.from(payload, "base64").toString("utf8")).toBe("héllo")
  })

  test("returns null for empty text", () => {
    expect(osc52("")).toBeNull()
  })

  test("returns null when the payload is over the default 100 KB cap", () => {
    expect(osc52("a".repeat(100 * 1024 + 1))).toBeNull()
  })

  test("allows a payload exactly at the cap and refuses one byte over", () => {
    expect(osc52("abcd", { maxBytes: 4 })).not.toBeNull()
    expect(osc52("abcde", { maxBytes: 4 })).toBeNull()
  })

  test("wraps the sequence for tmux", () => {
    const sequence = osc52("hi", { tmux: true }) ?? ""
    expect(sequence.startsWith("\u001bPtmux;\u001b\u001b]52;c;")).toBe(true)
    expect(sequence.endsWith("\u001b\\")).toBe(true)
  })

  test("wraps the sequence for screen", () => {
    const sequence = osc52("hi", { screen: true }) ?? ""
    expect(sequence.startsWith("\u001bP\u001b]52;c;")).toBe(true)
    expect(sequence.endsWith("\u001b\\")).toBe(true)
  })

  test("tmux wins when both multiplexers are set", () => {
    const sequence = osc52("hi", { tmux: true, screen: true }) ?? ""
    expect(sequence.startsWith("\u001bPtmux;")).toBe(true)
  })
})

describe("copyText", () => {
  test("writes the sequence through the seam and reports the byte count", () => {
    const written: string[] = []
    const result = copyText("hello", { write: (sequence) => written.push(sequence) })
    expect(result).toEqual({ ok: true, bytes: 5, reason: "" })
    expect(written).toEqual(["\u001b]52;c;aGVsbG8=\u0007"])
  })

  test("names the missing writer as a fallback reason", () => {
    const result = copyText("hello")
    expect(result.ok).toBe(false)
    expect(result.bytes).toBe(5)
    expect(result.reason).toContain("not a TTY")
  })

  test("never throws when the writer throws", () => {
    const result = copyText("hello", {
      write: () => {
        throw new Error("EIO: broken pipe")
      },
    })
    expect(result.ok).toBe(false)
    expect(result.reason).toContain("write failed")
    expect(result.reason).toContain("EIO: broken pipe")
  })

  test("refuses an empty payload", () => {
    const result = copyText("", { write: () => undefined })
    expect(result).toEqual({ ok: false, bytes: 0, reason: "copy: empty text" })
  })

  test("refuses a payload over the cap and names both sizes", () => {
    const result = copyText("x".repeat(200), { maxBytes: 100, write: () => undefined })
    expect(result.ok).toBe(false)
    expect(result.bytes).toBe(200)
    expect(result.reason).toContain("200 B")
    expect(result.reason).toContain("100 B")
  })
})

describe("detectMultiplexer", () => {
  test("reads TMUX as tmux", () => {
    expect(detectMultiplexer({ TMUX: "/tmp/tmux-501/default,123,0", TERM: "screen-256color" })).toEqual({
      tmux: true,
      screen: false,
    })
  })

  test("reads STY as screen", () => {
    expect(detectMultiplexer({ STY: "1234.pts-0.host" })).toEqual({ tmux: false, screen: true })
  })

  test("reads a screen TERM as screen", () => {
    expect(detectMultiplexer({ TERM: "screen-256color" })).toEqual({ tmux: false, screen: true })
  })

  test("reads a tmux TERM as tmux", () => {
    expect(detectMultiplexer({ TERM: "tmux-256color" })).toEqual({ tmux: true, screen: false })
  })

  test("reads a plain terminal as neither", () => {
    expect(detectMultiplexer({ TERM: "xterm-256color" })).toEqual({ tmux: false, screen: false })
    expect(detectMultiplexer({})).toEqual({ tmux: false, screen: false })
  })
})

describe("stdin argv", () => {
  test("isStdinDiff accepts --diff-file - and a bare -", () => {
    expect(isStdinDiff(["--diff-file", "-"])).toBe(true)
    expect(isStdinDiff(["--diff-file=-"])).toBe(true)
    expect(isStdinDiff(["-"])).toBe(true)
    expect(isStdinDiff(["origin/main", "-"])).toBe(true)
  })

  test("isStdinDiff rejects a named file and a plain review", () => {
    expect(isStdinDiff(["--diff-file", "change.patch"])).toBe(false)
    expect(isStdinDiff(["origin/main"])).toBe(false)
    expect(isStdinDiff([])).toBe(false)
  })

  test("parseDiffFileArg takes a named patch out of argv and keeps the rest", () => {
    expect(parseDiffFileArg(["--json", "--diff-file", "change.patch", "--stat"])).toEqual({
      ok: true,
      source: { kind: "file", path: "change.patch" },
      rest: ["--json", "--stat"],
    })
  })

  test("parseDiffFileArg accepts the inline form", () => {
    expect(parseDiffFileArg(["--diff-file=change.patch"])).toEqual({
      ok: true,
      source: { kind: "file", path: "change.patch" },
      rest: [],
    })
  })

  test("parseDiffFileArg reads a bare - as stdin and leaves the base in place", () => {
    expect(parseDiffFileArg(["origin/main", "-"])).toEqual({
      ok: true,
      source: { kind: "stdin" },
      rest: ["origin/main"],
    })
  })

  test("parseDiffFileArg keeps - as a value of --base", () => {
    expect(parseDiffFileArg(["--base", "-"])).toEqual({ ok: true, source: null, rest: ["--base", "-"] })
  })

  test("parseDiffFileArg rejects a missing value", () => {
    const parsed = parseDiffFileArg(["--diff-file"])
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.error).toContain("--diff-file")
  })

  test("parseDiffFileArg rejects two sources", () => {
    const parsed = parseDiffFileArg(["--diff-file", "a.patch", "-"])
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.error).toContain("--diff-file")
  })
})

describe("readDiffFromStdin", () => {
  test("returns a string patch unchanged", async () => {
    expect(await readDiffFromStdin(PATCH)).toBe(PATCH)
  })

  test("reads a byte stream split through a multibyte character", async () => {
    expect(await readDiffFromStdin(byteStream("héllo — wörld", 3))).toBe("héllo — wörld")
  })

  test("returns an empty string for an empty stream", async () => {
    expect(await readDiffFromStdin(byteStream("", 3))).toBe("")
  })

  test("refuses a string over the cap with a typed error", async () => {
    const error = await readDiffFromStdin("x".repeat(11), { maxBytes: 10 }).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(StdinError)
    expect((error as StdinError).kind).toBe("too-large")
    expect((error as StdinError).message).toContain("10 B")
  })

  test("stops reading a stream that crosses the cap", async () => {
    const error = await readDiffFromStdin(byteStream("x".repeat(40), 8), { maxBytes: 16 }).catch(
      (caught: unknown) => caught,
    )
    expect(error).toBeInstanceOf(StdinError)
    expect((error as StdinError).kind).toBe("too-large")
  })

  test("wraps a stream read error in a typed error that names the next action", async () => {
    const error = await readDiffFromStdin(failingStream(new Error("boom"))).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(StdinError)
    expect((error as StdinError).kind).toBe("read-failed")
    expect((error as StdinError).message).toContain("boom")
    expect((error as StdinError).message).toContain("--diff-file")
  })
})

describe("main --diff-file", () => {
  test("reviews a patch piped to stdin and prints JSON with base stdin", async () => {
    const dir = await scratch("gitreview-stdin-")
    const config = path.join(dir, "config.json")
    await writeFile(config, "{}")
    const result = await cli(["--diff-file", "-", "--json", "--config", config], dir, PATCH)
    expect(result.code).toBe(0)
    const payload = JSON.parse(result.stdout) as { base: string; files: { path: string; additions: number }[] }
    expect(payload.base).toBe("stdin")
    expect(payload.files).toHaveLength(1)
    expect(payload.files[0].path).toBe("src/a.ts")
    expect(payload.files[0].additions).toBe(1)
  })

  test("reviews a patch file with --stat outside a repository", async () => {
    const dir = await scratch("gitreview-patfile-")
    const config = path.join(dir, "config.json")
    const patch = path.join(dir, "change.patch")
    await writeFile(config, "{}")
    await writeFile(patch, PATCH)
    const result = await cli(["--diff-file", patch, "--stat", "--config", config], dir)
    expect(result.code).toBe(0)
    expect(result.stdout).toContain("+1 -0 src/a.ts")
    expect(result.stdout).toContain("1 file changed")
  })

  test("rejects input that is not a patch with one gitreview line and exit 2", async () => {
    const dir = await scratch("gitreview-garbage-")
    const config = path.join(dir, "config.json")
    await writeFile(config, "{}")
    const result = await cli(["--diff-file", "-", "--json", "--config", config], dir, "not a patch\n")
    expect(result.code).toBe(2)
    expect(result.stderr).toContain("parsed no files")
    expect(result.stderr).not.toContain("    at ")
  })

  test("rejects an empty stdin patch with one gitreview line and exit 2", async () => {
    const dir = await scratch("gitreview-empty-")
    const config = path.join(dir, "config.json")
    await writeFile(config, "{}")
    const result = await cli(["--diff-file", "-", "--json", "--config", config], dir, "")
    expect(result.code).toBe(2)
    expect(result.stderr).toContain("gitreview:")
    expect(result.stderr).toContain("read no patch")
    expect(result.stderr).not.toContain("    at ")
  })

  test("reports a missing patch file without a stack trace", async () => {
    const dir = await scratch("gitreview-missing-")
    const config = path.join(dir, "config.json")
    await writeFile(config, "{}")
    const result = await cli(["--diff-file", path.join(dir, "nope.patch"), "--json", "--config", config], dir)
    expect(result.code).toBe(1)
    expect(result.stderr).toContain("gitreview:")
    expect(result.stderr).toContain("nope.patch")
    expect(result.stderr).not.toContain("    at ")
  })
})
