export type TokenKind =
  | "keyword"
  | "string"
  | "number"
  | "comment"
  | "type"
  | "function"
  | "punctuation"
  | "plain"

export type Token = { start: number; end: number; kind: TokenKind }

export type Language =
  | "typescript"
  | "javascript"
  | "json"
  | "css"
  | "markdown"
  | "python"
  | "go"
  | "rust"
  | "shell"
  | "yaml"
  | "plain"

type Rule = { kind: TokenKind; pattern: string } | { kind: TokenKind; open: string; close: string }

const EXTENSIONS: Record<string, Language> = {
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  cts: "typescript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  json: "json",
  jsonc: "json",
  css: "css",
  scss: "css",
  less: "css",
  md: "markdown",
  mdx: "markdown",
  markdown: "markdown",
  py: "python",
  pyi: "python",
  go: "go",
  rs: "rust",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  yml: "yaml",
  yaml: "yaml",
}

const ALIASES: Record<string, Language> = {
  ts: "typescript",
  js: "javascript",
  md: "markdown",
  py: "python",
  sh: "shell",
  bash: "shell",
}

const NUMBER = String.raw`(?<![A-Za-z0-9_$])-?(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d[\d_]*(?:\.[\d_]*)?(?:[eE][+-]?\d+)?)n?(?![A-Za-z0-9_$])`
const STRING_DOUBLE = String.raw`"(?:[^"\\\n]|\\.)*"`
const STRING_SINGLE = String.raw`'(?:[^'\\\n]|\\.)*'`
const FUNCTION = String.raw`[A-Za-z_$][A-Za-z0-9_$]*(?=\s*\()`
const TYPE_NAME = String.raw`\b[A-Z][A-Za-z0-9_$]*\b`
const PUNCTUATION = String.raw`[{}()\[\];,.:?!<>=+\-*/%&|^~@]+`

function wordsPattern(words: string[]): string {
  const sorted = [...words].sort((a, b) => b.length - a.length)
  return String.raw`\b(?:${sorted.join("|")})\b`
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

const TS_KEYWORDS = [
  "abstract",
  "as",
  "async",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "debugger",
  "declare",
  "default",
  "delete",
  "do",
  "else",
  "enum",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "from",
  "function",
  "get",
  "if",
  "implements",
  "import",
  "in",
  "instanceof",
  "interface",
  "is",
  "keyof",
  "let",
  "new",
  "null",
  "of",
  "private",
  "protected",
  "public",
  "readonly",
  "return",
  "satisfies",
  "set",
  "static",
  "super",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "type",
  "typeof",
  "var",
  "void",
  "while",
  "with",
  "yield",
]

const JS_KEYWORDS = TS_KEYWORDS.filter(
  (word) =>
    !["abstract", "declare", "enum", "implements", "interface", "is", "keyof", "private", "protected", "public", "readonly", "satisfies", "type"].includes(
      word,
    ),
)

const TS_TYPES = ["string", "number", "boolean", "any", "unknown", "never", "void", "object", "symbol", "bigint", "undefined"]

const PYTHON_KEYWORDS = [
  "and",
  "as",
  "assert",
  "async",
  "await",
  "break",
  "case",
  "class",
  "continue",
  "def",
  "del",
  "elif",
  "else",
  "except",
  "False",
  "finally",
  "for",
  "from",
  "global",
  "if",
  "import",
  "in",
  "is",
  "lambda",
  "match",
  "None",
  "nonlocal",
  "not",
  "or",
  "pass",
  "raise",
  "return",
  "True",
  "try",
  "while",
  "with",
  "yield",
]

const PYTHON_TYPES = ["bool", "bytes", "dict", "float", "int", "list", "set", "str", "tuple"]

const GO_KEYWORDS = [
  "break",
  "case",
  "chan",
  "const",
  "continue",
  "default",
  "defer",
  "else",
  "fallthrough",
  "for",
  "func",
  "go",
  "goto",
  "if",
  "import",
  "interface",
  "map",
  "package",
  "range",
  "return",
  "select",
  "struct",
  "switch",
  "type",
  "var",
]

const GO_TYPES = [
  "any",
  "bool",
  "byte",
  "complex64",
  "complex128",
  "error",
  "float32",
  "float64",
  "int",
  "int8",
  "int16",
  "int32",
  "int64",
  "rune",
  "string",
  "uint",
  "uint8",
  "uint16",
  "uint32",
  "uint64",
  "uintptr",
]

const RUST_KEYWORDS = [
  "as",
  "async",
  "await",
  "break",
  "const",
  "continue",
  "crate",
  "dyn",
  "else",
  "enum",
  "extern",
  "false",
  "fn",
  "for",
  "if",
  "impl",
  "in",
  "let",
  "loop",
  "match",
  "mod",
  "move",
  "mut",
  "pub",
  "ref",
  "return",
  "self",
  "Self",
  "static",
  "struct",
  "super",
  "trait",
  "true",
  "type",
  "unsafe",
  "use",
  "where",
  "while",
  "yield",
]

const RUST_TYPES = ["bool", "char", "f32", "f64", "i8", "i16", "i32", "i64", "i128", "isize", "str", "u8", "u16", "u32", "u64", "u128", "usize"]

const SHELL_KEYWORDS = [
  "alias",
  "case",
  "coproc",
  "declare",
  "do",
  "done",
  "elif",
  "else",
  "esac",
  "eval",
  "exec",
  "exit",
  "export",
  "false",
  "fi",
  "for",
  "function",
  "if",
  "in",
  "local",
  "readonly",
  "return",
  "select",
  "set",
  "shift",
  "source",
  "then",
  "time",
  "trap",
  "true",
  "typeset",
  "unset",
  "until",
  "wait",
  "while",
]

const YAML_KEYWORDS = ["true", "false", "null", "True", "False", "NULL", "yes", "no", "Yes", "No", "YES", "NO", "on", "off", "On", "Off"]

const TS_RULES: Rule[] = [
  { kind: "comment", pattern: String.raw`\/\/[^\n]*` },
  { kind: "comment", open: "/*", close: "*/" },
  { kind: "string", open: "`", close: "`" },
  { kind: "string", pattern: STRING_DOUBLE },
  { kind: "string", pattern: STRING_SINGLE },
  { kind: "number", pattern: NUMBER },
  { kind: "keyword", pattern: wordsPattern(TS_KEYWORDS) },
  { kind: "type", pattern: wordsPattern(TS_TYPES) },
  { kind: "function", pattern: FUNCTION },
  { kind: "type", pattern: TYPE_NAME },
  { kind: "punctuation", pattern: PUNCTUATION },
]

const JS_RULES: Rule[] = [
  { kind: "comment", pattern: String.raw`\/\/[^\n]*` },
  { kind: "comment", open: "/*", close: "*/" },
  { kind: "string", open: "`", close: "`" },
  { kind: "string", pattern: STRING_DOUBLE },
  { kind: "string", pattern: STRING_SINGLE },
  { kind: "number", pattern: NUMBER },
  { kind: "keyword", pattern: wordsPattern(JS_KEYWORDS) },
  { kind: "function", pattern: FUNCTION },
  { kind: "type", pattern: TYPE_NAME },
  { kind: "punctuation", pattern: PUNCTUATION },
]

const JSON_RULES: Rule[] = [
  { kind: "string", pattern: STRING_DOUBLE },
  { kind: "keyword", pattern: wordsPattern(["true", "false", "null"]) },
  { kind: "number", pattern: String.raw`-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?` },
  { kind: "punctuation", pattern: String.raw`[{}\[\],:]` },
]

const CSS_RULES: Rule[] = [
  { kind: "comment", open: "/*", close: "*/" },
  { kind: "string", pattern: STRING_DOUBLE },
  { kind: "string", pattern: STRING_SINGLE },
  { kind: "keyword", pattern: String.raw`@[a-zA-Z-]+` },
  { kind: "keyword", pattern: String.raw`![a-zA-Z-]+` },
  { kind: "number", pattern: String.raw`#[0-9a-fA-F]{3,8}\b` },
  { kind: "number", pattern: String.raw`(?<![A-Za-z0-9_$-])\d+(?:\.\d+)?(?:px|em|rem|%|s|ms|vh|vw|fr|deg|ch|pt)?` },
  { kind: "type", pattern: String.raw`[.#][A-Za-z_-][A-Za-z0-9_-]*` },
  { kind: "type", pattern: String.raw`[a-zA-Z-]+(?=\s*:)` },
  { kind: "punctuation", pattern: PUNCTUATION },
]

const MARKDOWN_RULES: Rule[] = [
  { kind: "string", open: "```", close: "```" },
  { kind: "keyword", pattern: String.raw`^#{1,6}[ \t][^\n]*` },
  { kind: "string", pattern: "`[^`\\n]*`" },
  { kind: "type", pattern: String.raw`\*\*[^*\n]+\*\*` },
  { kind: "type", pattern: String.raw`__[^_\n]+__` },
  { kind: "type", pattern: String.raw`\*[^*\n]+\*` },
  { kind: "type", pattern: String.raw`_[^_\n]+_` },
  { kind: "string", pattern: String.raw`!?\[[^\]\n]*\]\([^)\n]*\)` },
  { kind: "punctuation", pattern: String.raw`^[ \t]*(?:[-*+]|\d+\.)[ \t]` },
  { kind: "punctuation", pattern: String.raw`^>[ \t]?` },
]

const PYTHON_RULES: Rule[] = [
  { kind: "string", open: '"""', close: '"""' },
  { kind: "string", open: "'''", close: "'''" },
  { kind: "comment", pattern: String.raw`#[^\n]*` },
  { kind: "string", pattern: STRING_DOUBLE },
  { kind: "string", pattern: STRING_SINGLE },
  { kind: "number", pattern: NUMBER },
  { kind: "keyword", pattern: wordsPattern(PYTHON_KEYWORDS) },
  { kind: "type", pattern: wordsPattern(PYTHON_TYPES) },
  { kind: "function", pattern: FUNCTION },
  { kind: "type", pattern: TYPE_NAME },
  { kind: "punctuation", pattern: PUNCTUATION },
]

const GO_RULES: Rule[] = [
  { kind: "comment", pattern: String.raw`\/\/[^\n]*` },
  { kind: "comment", open: "/*", close: "*/" },
  { kind: "string", open: "`", close: "`" },
  { kind: "string", pattern: STRING_DOUBLE },
  { kind: "string", pattern: STRING_SINGLE },
  { kind: "number", pattern: NUMBER },
  { kind: "keyword", pattern: wordsPattern(GO_KEYWORDS) },
  { kind: "type", pattern: wordsPattern(GO_TYPES) },
  { kind: "function", pattern: FUNCTION },
  { kind: "type", pattern: TYPE_NAME },
  { kind: "punctuation", pattern: PUNCTUATION },
]

const RUST_RULES: Rule[] = [
  { kind: "comment", pattern: String.raw`\/\/[^\n]*` },
  { kind: "comment", open: "/*", close: "*/" },
  { kind: "string", pattern: STRING_DOUBLE },
  { kind: "string", pattern: String.raw`'(?:[^'\\\n]|\\.)'` },
  { kind: "number", pattern: NUMBER },
  { kind: "keyword", pattern: wordsPattern(RUST_KEYWORDS) },
  { kind: "type", pattern: wordsPattern(RUST_TYPES) },
  { kind: "function", pattern: FUNCTION },
  { kind: "type", pattern: TYPE_NAME },
  { kind: "punctuation", pattern: PUNCTUATION },
]

const SHELL_RULES: Rule[] = [
  { kind: "comment", pattern: String.raw`#[^\n]*` },
  { kind: "string", pattern: STRING_DOUBLE },
  { kind: "string", pattern: STRING_SINGLE },
  { kind: "number", pattern: NUMBER },
  { kind: "keyword", pattern: wordsPattern(SHELL_KEYWORDS) },
  { kind: "function", pattern: FUNCTION },
  { kind: "punctuation", pattern: PUNCTUATION },
]

const YAML_RULES: Rule[] = [
  { kind: "comment", pattern: String.raw`#[^\n]*` },
  { kind: "string", pattern: STRING_DOUBLE },
  { kind: "string", pattern: STRING_SINGLE },
  { kind: "keyword", pattern: wordsPattern(YAML_KEYWORDS) },
  { kind: "number", pattern: NUMBER },
  { kind: "type", pattern: String.raw`[A-Za-z_][A-Za-z0-9_.-]*(?=[ \t]*:)` },
  { kind: "punctuation", pattern: String.raw`[-:\[\]{},]` },
]

const RULES: Record<Language, Rule[] | null> = {
  typescript: TS_RULES,
  javascript: JS_RULES,
  json: JSON_RULES,
  css: CSS_RULES,
  markdown: MARKDOWN_RULES,
  python: PYTHON_RULES,
  go: GO_RULES,
  rust: RUST_RULES,
  shell: SHELL_RULES,
  yaml: YAML_RULES,
  plain: null,
}

type Compiled = { regex: RegExp; rules: Rule[]; groups: string[] }

const compiled = new Map<string, Compiled | null>()

function compile(rules: Rule[]): Compiled {
  const groups = rules.map((_rule, index) => `g${index}`)
  const parts = rules.map((rule, index) => {
    const source = "pattern" in rule ? rule.pattern : escapeRegExp(rule.open)
    return `(?<${groups[index]}>${source})`
  })
  return { regex: new RegExp(parts.join("|"), "gm"), rules, groups }
}

function compiledFor(language: string): Compiled | null {
  const key = language.toLowerCase()
  if (compiled.has(key)) return compiled.get(key) ?? null
  const name = (ALIASES[key] ?? key) as Language
  const rules = RULES[name]
  const result = rules ? compile(rules) : null
  compiled.set(key, result)
  return result
}

function push(tokens: Token[], start: number, end: number, kind: TokenKind): void {
  if (end <= start) return
  const last = tokens[tokens.length - 1]
  if (last && last.end === start && last.kind === kind) last.end = end
  else tokens.push({ start, end, kind })
}

function tokenize(text: string, spec: Compiled): Token[] {
  const tokens: Token[] = []
  const length = text.length
  let pos = 0

  while (pos < length) {
    spec.regex.lastIndex = pos
    const match = spec.regex.exec(text)
    if (!match) {
      push(tokens, pos, length, "plain")
      break
    }
    const start = match.index
    let ruleIndex = -1
    for (let index = 0; index < spec.groups.length; index++) {
      if (match.groups?.[spec.groups[index]] !== undefined) {
        ruleIndex = index
        break
      }
    }
    if (ruleIndex < 0) {
      push(tokens, pos, Math.max(start + 1, pos + 1), "plain")
      pos = Math.max(start + 1, pos + 1)
      continue
    }
    const rule = spec.rules[ruleIndex]
    if (start > pos) push(tokens, pos, start, "plain")
    if ("open" in rule) {
      const openEnd = start + match[0].length
      const closeAt = text.indexOf(rule.close, openEnd)
      const end = closeAt < 0 ? length : closeAt + rule.close.length
      push(tokens, start, end, rule.kind)
      pos = end > start ? end : start + 1
    } else {
      const end = start + match[0].length
      push(tokens, start, end, rule.kind)
      pos = end > start ? end : start + 1
    }
  }

  return tokens
}

export function languageForPath(path: string): Language {
  const name = path.slice(path.lastIndexOf("/") + 1)
  const dot = name.lastIndexOf(".")
  if (dot <= 0) return "plain"
  return EXTENSIONS[name.slice(dot + 1).toLowerCase()] ?? "plain"
}

export function highlight(text: string, language: string): Token[] {
  if (text.length === 0) return []
  const spec = compiledFor(language)
  if (!spec) return [{ start: 0, end: text.length, kind: "plain" }]
  return tokenize(text, spec)
}
