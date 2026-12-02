import { describe, expect, it } from "bun:test"
import { highlight, languageForPath } from "../src/syntax"
import type { Token } from "../src/syntax"
import { composeLine } from "../src/ui/line-runs"
import { sliceText } from "../src/text"
import type { Run } from "../src/highlight"

const LANGUAGES = ["typescript", "javascript", "json", "css", "markdown", "python", "go", "rust", "shell", "yaml"]

function tokenText(text: string, token: Token): string {
  return text.slice(token.start, token.end)
}

function kindOf(text: string, language: string, value: string): string {
  const token = highlight(text, language).find((candidate) => tokenText(text, candidate) === value)
  return token ? token.kind : "missing"
}

function joined(text: string, tokens: Token[]): string {
  return tokens.map((token) => tokenText(text, token)).join("")
}

function segmentText(segments: { text: string }[]): string {
  return segments.map((segment) => segment.text).join("")
}

describe("languageForPath", () => {
  it("detects the language from the extension", () => {
    const table: [string, string][] = [
      ["src/app.ts", "typescript"],
      ["src/ui/components.tsx", "typescript"],
      ["scripts/build.mts", "typescript"],
      ["src/main.js", "javascript"],
      ["src/main.jsx", "javascript"],
      ["package.json", "json"],
      ["src/ui/theme.css", "css"],
      ["README.md", "markdown"],
      ["docs/notes.markdown", "markdown"],
      ["tools/run.py", "python"],
      ["cmd/server.go", "go"],
      ["src/lib.rs", "rust"],
      ["scripts/verify.sh", "shell"],
      ["scripts/run.bash", "shell"],
      ["scripts/run.zsh", "shell"],
      [".github/workflows/ci.yml", "yaml"],
      [".github/workflows/ci.yaml", "yaml"],
    ]
    for (const [path, language] of table) expect([path, languageForPath(path)]).toEqual([path, language])
  })

  it("falls back to plain for unknown, extensionless and dotfiles", () => {
    for (const path of ["LICENSE", "Makefile", "notes.txt", ".gitignore", "src/data.xyz", "", "a/b/CONFIG.unknown"]) {
      expect([path, languageForPath(path)]).toEqual([path, "plain"])
    }
  })

  it("matches the extension case-insensitively", () => {
    expect(languageForPath("SRC/APP.TS")).toBe("typescript")
    expect(languageForPath("config.JSON")).toBe("json")
  })
})

describe("highlight token kinds", () => {
  it("typescript: keyword, type, number, comment and punctuation", () => {
    const text = "const answer: number = 42 // note"
    expect(kindOf(text, "typescript", "const")).toBe("keyword")
    expect(kindOf(text, "typescript", "number")).toBe("type")
    expect(kindOf(text, "typescript", "42")).toBe("number")
    expect(kindOf(text, "typescript", "// note")).toBe("comment")
    expect(kindOf(text, "typescript", ":")).toBe("punctuation")
  })

  it("typescript: function names and strings", () => {
    const text = 'function run() { return "hi" }'
    expect(kindOf(text, "typescript", "run")).toBe("function")
    expect(kindOf(text, "typescript", '"hi"')).toBe("string")
  })

  it("javascript: function names and keywords", () => {
    const text = "function run() { return 1 }"
    expect(kindOf(text, "javascript", "function")).toBe("keyword")
    expect(kindOf(text, "javascript", "run")).toBe("function")
    expect(kindOf(text, "javascript", "1")).toBe("number")
  })

  it("json: strings, literals, numbers and punctuation", () => {
    const text = '{"key": true, "n": 3}'
    expect(kindOf(text, "json", '"key"')).toBe("string")
    expect(kindOf(text, "json", "true")).toBe("keyword")
    expect(kindOf(text, "json", "3")).toBe("number")
    expect(kindOf(text, "json", "{")).toBe("punctuation")
  })

  it("css: selectors, properties, colours and units", () => {
    const text = ".foo { color: #fff; margin: 4px }"
    expect(kindOf(text, "css", ".foo")).toBe("type")
    expect(kindOf(text, "css", "color")).toBe("type")
    expect(kindOf(text, "css", "#fff")).toBe("number")
    expect(kindOf(text, "css", "4px")).toBe("number")
    expect(kindOf(text, "css", "{")).toBe("punctuation")
  })

  it("css: comments and at-rules", () => {
    const text = "@media screen { /* note */ }"
    expect(kindOf(text, "css", "@media")).toBe("keyword")
    expect(kindOf(text, "css", "/* note */")).toBe("comment")
  })

  it("markdown: headings, emphasis and inline code", () => {
    const text = "# Title\n\nSome **bold** and `code`\n"
    expect(kindOf(text, "markdown", "# Title")).toBe("keyword")
    expect(kindOf(text, "markdown", "**bold**")).toBe("type")
    expect(kindOf(text, "markdown", "`code`")).toBe("string")
  })

  it("python: def, calls, strings and comments", () => {
    const text = 'def run(x: int) -> str:\n    return "hi"  # note\n'
    expect(kindOf(text, "python", "def")).toBe("keyword")
    expect(kindOf(text, "python", "run")).toBe("function")
    expect(kindOf(text, "python", "int")).toBe("type")
    expect(kindOf(text, "python", '"hi"')).toBe("string")
    expect(kindOf(text, "python", "# note")).toBe("comment")
  })

  it("go: func, calls, types and numbers", () => {
    const text = "func main() { x := 1 }"
    expect(kindOf(text, "go", "func")).toBe("keyword")
    expect(kindOf(text, "go", "main")).toBe("function")
    expect(kindOf(text, "go", "1")).toBe("number")
    expect(kindOf(text, "go", ":=")).toBe("punctuation")
  })

  it("rust: fn, let, types and numbers", () => {
    const text = "fn main() { let x: i32 = 1; }"
    expect(kindOf(text, "rust", "fn")).toBe("keyword")
    expect(kindOf(text, "rust", "let")).toBe("keyword")
    expect(kindOf(text, "rust", "i32")).toBe("type")
    expect(kindOf(text, "rust", "1")).toBe("number")
  })

  it("shell: keywords, strings and comments", () => {
    const text = 'if [ -f file ]; then echo "hi"; fi # note'
    expect(kindOf(text, "shell", "if")).toBe("keyword")
    expect(kindOf(text, "shell", "then")).toBe("keyword")
    expect(kindOf(text, "shell", "fi")).toBe("keyword")
    expect(kindOf(text, "shell", '"hi"')).toBe("string")
    expect(kindOf(text, "shell", "# note")).toBe("comment")
  })

  it("yaml: keys, numbers and comments", () => {
    const text = "name: value\ncount: 42 # note\n"
    expect(kindOf(text, "yaml", "name")).toBe("type")
    expect(kindOf(text, "yaml", "count")).toBe("type")
    expect(kindOf(text, "yaml", "42")).toBe("number")
    expect(kindOf(text, "yaml", "# note")).toBe("comment")
  })

  it("treats an unknown language as one plain token", () => {
    const text = "const x = 1"
    expect(highlight(text, "klingon")).toEqual([{ start: 0, end: text.length, kind: "plain" }])
    expect(highlight(text, "plain")).toEqual([{ start: 0, end: text.length, kind: "plain" }])
  })
})

describe("highlight concatenation invariant", () => {
  const inputs: [string, string][] = [
    ["empty", ""],
    ["unicode", 'const café = "日本" 👋🏽'],
    ["crlf", "const a = 1\r\nconst b = 2\r\n"],
    ["unterminated string", 'const x = "oops'],
    ["unterminated block comment", "/* never closes"],
    ["unterminated template", "const t = `no end"],
    ["unterminated fence", "```\nno close"],
    ["quotes only", `"'` + "`"],
    ["lone backslash", "\\"],
    ["mixed", 'a /* b */ "c" 12 // d\n# e\r\n😀'],
  ]

  it("covers every character exactly once for every language", () => {
    for (const language of [...LANGUAGES, "plain", "unknown"]) {
      for (const [label, text] of inputs) {
        const tokens = highlight(text, language)
        expect([language, label, joined(text, tokens)]).toEqual([language, label, text])
        let cursor = 0
        for (const token of tokens) {
          expect([language, label, token.start]).toEqual([language, label, cursor])
          expect(token.end).toBeGreaterThan(token.start)
          cursor = token.end
        }
        expect([language, label, cursor]).toEqual([language, label, text.length])
      }
    }
  })

  it("returns no tokens for an empty string", () => {
    for (const language of LANGUAGES) expect([language, highlight("", language)]).toEqual([language, []])
  })
})

describe("composeLine", () => {
  it("returns plain text when there is no syntax and no change", () => {
    expect(composeLine("const x = 1", null, null, 0, 40)).toEqual([
      { text: "const x = 1", changed: false, kind: "plain" },
    ])
  })

  it("uses syntax kinds", () => {
    const text = "const x = 1"
    const tokens = highlight(text, "typescript")
    const segments = composeLine(text, tokens, null, 0, 40)
    expect(segmentText(segments)).toBe(text)
    expect(segments.some((segment) => segment.kind === "keyword" && segment.text.includes("const"))).toBe(true)
    expect(segments.some((segment) => segment.kind === "number" && segment.text === "1")).toBe(true)
  })

  it("marks changed runs without syntax", () => {
    const runs: Run[] = [
      { text: "const ", changed: false },
      { text: "x", changed: true },
      { text: " = 1", changed: false },
    ]
    const segments = composeLine("const x = 1", null, runs, 0, 40)
    expect(segmentText(segments)).toBe("const x = 1")
    expect(segments.filter((segment) => segment.changed).map((segment) => segment.text)).toEqual(["x"])
  })

  it("keeps syntax and change on the same segment", () => {
    const text = "const x = 1"
    const tokens = highlight(text, "typescript")
    const runs: Run[] = [
      { text: "const ", changed: true },
      { text: "x = 1", changed: false },
    ]
    const segments = composeLine(text, tokens, runs, 0, 40)
    const changed = segments.filter((segment) => segment.changed)
    expect(changed.length).toBeGreaterThan(0)
    expect(changed.every((segment) => segment.kind === "keyword" || segment.kind === "plain")).toBe(true)
  })
})

describe("composeLine slicing", () => {
  const text = "abcdefghij"
  const tokens: Token[] = [
    { start: 0, end: 5, kind: "keyword" },
    { start: 5, end: 10, kind: "string" },
  ]
  const runs: Run[] = [
    { text: "abc", changed: false },
    { text: "de", changed: true },
    { text: "fghij", changed: false },
  ]
  const windows: [number, number][] = [
    [0, 4],
    [2, 3],
    [5, 5],
    [8, 10],
    [20, 5],
    [-2, 4],
    [0, 100],
    [4, 0],
  ]

  it("matches sliceText at every window and keeps text exact", () => {
    for (const [left, width] of windows) {
      const segments = composeLine(text, tokens, runs, left, width)
      expect([left, width, segmentText(segments)]).toEqual([left, width, sliceText(text, left, width)])
    }
  })

  it("keeps change flags and syntax kinds inside the window", () => {
    const segments = composeLine(text, tokens, runs, 2, 3)
    expect(segmentText(segments)).toBe("cde")
    expect(segments.filter((segment) => segment.changed).map((segment) => segment.text)).toEqual(["de"])
    expect(segments[0]).toEqual({ text: "c", changed: false, kind: "keyword" })
  })

  it("returns nothing for an empty window", () => {
    expect(composeLine("", null, null, 0, 10)).toEqual([])
    expect(composeLine(text, tokens, runs, 10, 5)).toEqual([])
  })

  it("treats a change list shorter than the text as unchanged outside it", () => {
    const segments = composeLine("abcdef", null, [{ text: "ab", changed: true }], 0, 10)
    expect(segmentText(segments)).toBe("abcdef")
    expect(segments.filter((segment) => segment.changed).map((segment) => segment.text)).toEqual(["ab"])
  })

  it("is deterministic across repeated calls", () => {
    const first = composeLine(text, tokens, runs, 2, 6)
    const second = composeLine(text, tokens, runs, 2, 6)
    expect(first).toEqual(second)
    expect(highlight("const x = 1", "typescript")).toEqual(highlight("const x = 1", "typescript"))
  })
})

describe("highlight performance", () => {
  function elapsed(fn: () => void): number {
    const start = performance.now()
    fn()
    return performance.now() - start
  }

  it("tokenizes a 5,000-character line in linear time for every language", () => {
    const unit = "const value = compute(alpha, beta, gamma) // note "
    const line = `${unit.repeat(Math.ceil(5000 / unit.length))}`.slice(0, 5000)
    for (const language of LANGUAGES) {
      expect([language, line.length]).toEqual([language, 5000])
      const ms = elapsed(() => {
        for (let i = 0; i < 5; i++) highlight(line, language)
      })
      expect([language, ms < 250]).toEqual([language, true])
    }
  })

  it("tokenizes a 5,000-line file under budget", () => {
    const file = Array.from(
      { length: 5000 },
      (_value, index) => `  const value${index} = compute(${index}, "text", ${index}.5) // note ${index}`,
    ).join("\n")
    expect(file.split("\n").length).toBe(5000)
    highlight(file, "typescript")
    const ms = elapsed(() => highlight(file, "typescript"))
    expect(ms < 1000).toBe(true)
  })

  it("cannot be made to backtrack on pathological input", () => {
    const inputs = [
      "/".repeat(5000),
      '"'.repeat(5000),
      "'".repeat(5000),
      "`".repeat(5000),
      "/*".repeat(2500),
      "#".repeat(5000),
      "\n".repeat(5000),
      "=".repeat(5000),
    ]
    for (const language of [...LANGUAGES, "plain"]) {
      for (const input of inputs) {
        const ms = elapsed(() => highlight(input, language))
        expect([language, input.length, ms < 250]).toEqual([language, input.length, true])
      }
    }
  })
})
