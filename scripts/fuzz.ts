import { changeRuns, charRuns, type Run } from "../src/highlight"
import { buildIndex, fuzzyMatch, rankFiles, rankIndex, type FuzzyMatch } from "../src/fuzzy"
import { parsePatch } from "../src/patch"
import { highlight, type TokenKind } from "../src/syntax"
import type { DiffFile, LineKind } from "../src/types"

export type Rng = {
  next: () => number
  int: (min: number, max: number) => number
  pick: <T>(items: readonly T[]) => T
  chance: (probability: number) => boolean
}

export function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

export function createRng(seed: number): Rng {
  const next = mulberry32(seed)
  return {
    next,
    int(min, max) {
      return min + Math.floor(next() * (max - min + 1))
    },
    pick(items) {
      return items[Math.floor(next() * items.length)]
    },
    chance(probability) {
      return next() < probability
    },
  }
}

/** One seed per iteration, so a failing printed seed reproduces the case on its own. */
export function seedFor(base: number, index: number): number {
  return (base + Math.imul(index, 0x9e3779b9)) >>> 0
}

const TEXT_WORDS = [
  "const",
  "let",
  "value",
  "return",
  "if",
  "else",
  "run",
  "x",
  "y",
  "0",
  "42",
  "true",
  "null",
  "",
  "",
  "  ",
  "\t",
  "日本語",
  "👋",
  "a = b",
  "// note",
  "/* block",
  "*/",
  '"quoted"',
  "'single'",
  "`template`",
  "#hash",
  "@@ -1 +1 @@",
  "diff --git",
  "+",
  "-",
  "\\",
  "No newline at end of file",
]

function generateText(rng: Rng): string {
  const count = rng.int(0, 4)
  const parts: string[] = []
  for (let index = 0; index < count; index++) parts.push(rng.pick(TEXT_WORDS))
  const text = parts.join(" ")
  return rng.chance(0.15) ? ` ${text}` : text
}

const DIRECTORIES = ["src", "lib", "ui", "test", "prisma", "a", "b", "mod 1", "dir with space"]
const NAMES = ["a", "b", "index", "main", "patch", "file", "with space", 'quote"name', "back\\slash", "ünicode", "x-y_z"]
const EXTENSIONS = ["ts", "tsx", "js", "json", "css", "md", "py", "go", "rs", "sh", "yml", "txt", ""]

export function generatePath(rng: Rng): string {
  const depth = rng.int(0, 3)
  const parts: string[] = []
  for (let index = 0; index < depth; index++) parts.push(rng.pick(DIRECTORIES))
  const name = rng.pick(NAMES)
  const extension = rng.pick(EXTENSIONS)
  parts.push(extension ? `${name}.${extension}` : name)
  return parts.join("/")
}

function quotePath(path: string): string {
  if (!/[ "\\]/.test(path)) return path
  return `"${path.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`
}

function quoteBoth(path: string): string {
  return `"${path.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`
}

function headerPair(oldPath: string, path: string): [string, string] {
  const first = `a/${oldPath}`
  const second = `b/${path}`
  if (!/[ "\\]/.test(first) && !/[ "\\]/.test(second)) return [first, second]
  return [quoteBoth(first), quoteBoth(second)]
}

export type GeneratedPatch = { patch: string; wellFormed: boolean; label: string }

type GeneratedLine = { kind: LineKind; text: string }
type GeneratedHunk = { header: string; oldStart: number; newStart: number; lines: GeneratedLine[] }

const FILE_STATUSES = ["modified", "added", "deleted", "renamed", "binary"] as const
type GeneratedStatus = (typeof FILE_STATUSES)[number]

function formatRange(start: number, count: number): string {
  return count === 1 && start !== 0 ? String(start) : `${start},${count}`
}

function generateHunk(
  rng: Rng,
  status: GeneratedStatus,
  honest: boolean,
  oldStart: number,
  newStart: number,
): GeneratedHunk {
  const count = rng.int(1, 10)
  const lines: GeneratedLine[] = []
  for (let index = 0; index < count; index++) {
    const roll = rng.next()
    if (status === "added") lines.push({ kind: roll < 0.9 ? "add" : "context", text: generateText(rng) })
    else if (status === "deleted") lines.push({ kind: roll < 0.9 ? "del" : "context", text: generateText(rng) })
    else lines.push({ kind: roll < 0.45 ? "context" : roll < 0.7 ? "add" : "del", text: generateText(rng) })
  }
  let oldCount = lines.filter((line) => line.kind !== "add").length
  let newCount = lines.filter((line) => line.kind !== "del").length
  if (!honest) {
    if (rng.chance(0.5)) oldCount = Math.max(0, oldCount + rng.int(-2, 3))
    else newCount = Math.max(0, newCount + rng.int(-2, 3))
  }
  const name = rng.chance(0.4) ? ` ${rng.pick(["run()", "export function boot()", "class Row", "fn main"])}` : ""
  const header = `@@ -${formatRange(oldStart, oldCount)} +${formatRange(newStart, newCount)} @@${name}`
  return { header, oldStart, newStart, lines }
}

type GeneratedFile = { text: string; label: string; honest: boolean }

function generateFile(rng: Rng, status: GeneratedStatus): GeneratedFile {
  const path = generatePath(rng)
  const oldPath = status === "renamed" ? generatePath(rng) : path
  let text = `diff --git ${quotePath(`a/${oldPath}`)} ${quotePath(`b/${path}`)}\n`
  let honest = true

  if (status === "renamed") {
    text += `similarity index ${rng.int(60, 99)}%\nrename from ${quotePath(oldPath)}\nrename to ${quotePath(path)}\n`
  }
  if (status === "binary") {
    text += `index 1111111..2222222 100644\nBinary files a/${oldPath} and b/${path} differ\n`
    return { text, label: `binary ${path}`, honest }
  }
  if (status === "added") text += "new file mode 100644\n"
  if (status === "deleted") text += "deleted file mode 100644\n"

  text += `--- ${status === "added" ? "/dev/null" : quotePath(`a/${oldPath}`)}\n`
  text += `+++ ${status === "deleted" ? "/dev/null" : quotePath(`b/${path}`)}\n`

  const hunkCount = rng.int(0, 3)
  let oldStart = status === "added" ? 0 : rng.int(1, 80)
  let newStart = status === "deleted" ? 0 : rng.int(1, 80)
  for (let index = 0; index < hunkCount; index++) {
    const isHonest = rng.chance(0.8)
    if (!isHonest) honest = false
    const hunk = generateHunk(rng, status, isHonest, oldStart, newStart)
    text += `${hunk.header}\n`
    for (const line of hunk.lines) {
      const sign = line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "
      text += `${sign}${line.text}\n`
    }
    oldStart += hunk.lines.filter((line) => line.kind !== "add").length + rng.int(0, 5)
    newStart += hunk.lines.filter((line) => line.kind !== "del").length + rng.int(0, 5)
  }

  return { text, label: `${status} ${path}`, honest }
}

const MALFORMED = [
  "@@ not a hunk @@\n",
  "diff --git onlyone\n",
  "\\ No newline at end of file\n",
  "--- \n",
  "+++ \n",
  "?odd sign\n",
]

export function generatePatch(seed: number): GeneratedPatch {
  const rng = createRng(seed)
  const fileCount = rng.int(1, 3)
  let patch = ""
  let wellFormed = true
  const labels: string[] = []

  for (let index = 0; index < fileCount; index++) {
    const status = rng.pick(FILE_STATUSES)
    const file = generateFile(rng, status)
    patch += file.text
    if (!file.honest) wellFormed = false
    labels.push(file.label)
  }

  if (rng.chance(0.35)) {
    patch += "this header is not known\n"
    patch += rng.pick(MALFORMED)
    wellFormed = false
  }
  if (rng.chance(0.25)) patch = patch.replace(/\n/g, "\r\n")
  if (rng.chance(0.2)) patch = patch.replace(/\r?\n$/, "")

  return { patch, wellFormed, label: labels.join(", ") }
}

export function serializeFiles(files: readonly DiffFile[]): string {
  let patch = ""
  for (const file of files) {
    const [oldHeader, newHeader] = headerPair(file.oldPath, file.path)
    patch += `diff --git ${oldHeader} ${newHeader}\n`
    if (file.status === "renamed") {
      patch += `rename from ${quotePath(file.oldPath)}\nrename to ${quotePath(file.path)}\n`
    }
    if (file.binary) {
      patch += `Binary files a/${file.oldPath} and b/${file.path} differ\n`
      continue
    }
    if (file.status === "added") patch += "new file mode 100644\n"
    if (file.status === "deleted") patch += "deleted file mode 100644\n"
    patch += `--- ${file.status === "added" ? "/dev/null" : quotePath(`a/${file.oldPath}`)}\n`
    patch += `+++ ${file.status === "deleted" ? "/dev/null" : quotePath(`b/${file.path}`)}\n`
    for (const hunk of file.hunks) {
      patch += `${hunk.header}\n`
      for (const line of hunk.lines) {
        const sign = line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "
        patch += `${sign}${line.text}\n`
      }
    }
  }
  return patch
}

function readFiles(generated: GeneratedPatch): { files: DiffFile[]; problems: string[] } {
  try {
    return { files: parsePatch(generated.patch), problems: [] }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { files: [], problems: [`parsePatch threw: ${message}`] }
  }
}

export function patchParseProblems(generated: GeneratedPatch): string[] {
  return readFiles(generated).problems
}

export function patchNumberProblems(generated: GeneratedPatch): string[] {
  const { files, problems } = readFiles(generated)
  for (const file of files) {
    for (const hunk of file.hunks) {
      const oldNumbers = hunk.lines.flatMap((line) => (line.oldNo === null ? [] : [line.oldNo]))
      const newNumbers = hunk.lines.flatMap((line) => (line.newNo === null ? [] : [line.newNo]))
      oldNumbers.forEach((value, index) => {
        const expected = hunk.oldStart + index
        if (value !== expected) {
          problems.push(`${file.path} ${hunk.header}: old number ${value} at index ${index}, expected ${expected}`)
        }
      })
      newNumbers.forEach((value, index) => {
        const expected = hunk.newStart + index
        if (value !== expected) {
          problems.push(`${file.path} ${hunk.header}: new number ${value} at index ${index}, expected ${expected}`)
        }
      })
    }
  }
  return problems
}

const HUNK_COUNTS = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/

export function patchCountProblems(generated: GeneratedPatch): string[] {
  const { files, problems } = readFiles(generated)
  for (const file of files) {
    const lines = file.hunks.flatMap((hunk) => hunk.lines)
    const added = lines.filter((line) => line.kind === "add").length
    const deleted = lines.filter((line) => line.kind === "del").length
    if (file.additions !== added) problems.push(`${file.path}: additions ${file.additions}, add lines ${added}`)
    if (file.deletions !== deleted) problems.push(`${file.path}: deletions ${file.deletions}, del lines ${deleted}`)
    if (!generated.wellFormed) continue
    for (const hunk of file.hunks) {
      const match = HUNK_COUNTS.exec(hunk.header)
      if (!match) {
        problems.push(`${file.path}: unparseable hunk header ${hunk.header}`)
        continue
      }
      const oldCount = match[2] === undefined ? 1 : Number(match[2])
      const newCount = match[4] === undefined ? 1 : Number(match[4])
      const oldLines = hunk.lines.filter((line) => line.kind !== "add").length
      const newLines = hunk.lines.filter((line) => line.kind !== "del").length
      if (oldCount !== oldLines) {
        problems.push(`${file.path} ${hunk.header}: header says ${oldCount} old lines, has ${oldLines}`)
      }
      if (newCount !== newLines) {
        problems.push(`${file.path} ${hunk.header}: header says ${newCount} new lines, has ${newLines}`)
      }
    }
  }
  return problems
}

export function patchRoundTripProblems(generated: GeneratedPatch): string[] {
  const { files, problems } = readFiles(generated)
  if (problems.length > 0) return problems
  const serialized = serializeFiles(files)
  let reparsed: DiffFile[]
  try {
    reparsed = parsePatch(serialized)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return [`reparse threw: ${message}\nserialized:\n${serialized}`]
  }
  if (JSON.stringify(files) === JSON.stringify(reparsed)) return []
  return [
    `re-serialized patch parses to a different shape\nserialized:\n${serialized}\nexpected:\n${JSON.stringify(files)}\nactual:\n${JSON.stringify(reparsed)}`,
  ]
}

const PATH_WORDS = [
  "app",
  "lib",
  "billing",
  "button",
  "schema",
  "review",
  "rows",
  "test",
  "spec",
  "util",
  "core",
  "data",
  "日本",
  "é",
]
const PATH_EXTENSIONS = ["ts", "tsx", "js", "json", "css", "md", "py", "go", "rs", "yml"]
const QUERY_CHARACTERS = Array.from("abcdefghijklmnopqrstuvwxyz./_-ABCZ0123 ")

export function generatePaths(rng: Rng, count: number): string[] {
  const paths: string[] = []
  for (let index = 0; index < count; index++) {
    const depth = rng.int(0, 3)
    const parts: string[] = []
    for (let level = 0; level < depth; level++) parts.push(rng.pick(PATH_WORDS))
    parts.push(rng.pick(PATH_WORDS))
    paths.push(`${parts.join("/")}.${rng.pick(PATH_EXTENSIONS)}`)
  }
  return paths
}

function randomQuery(rng: Rng): string {
  const length = rng.int(0, 6)
  let query = ""
  for (let index = 0; index < length; index++) query += rng.pick(QUERY_CHARACTERS)
  return query
}

function pathSubsequence(rng: Rng, path: string): string {
  const step = rng.int(1, 3)
  const chars: string[] = []
  for (let index = rng.int(0, 1); index < path.length; index += step) {
    if (rng.chance(0.7)) chars.push(path[index])
  }
  const query = chars.join("")
  if (query.length === 0) return path.slice(0, 1)
  return rng.chance(0.3) ? query.toUpperCase() : query
}

export function generateQueries(rng: Rng, paths: readonly string[]): string[] {
  const queries = ["", " ", "zzzz"]
  if (paths.length === 0) return queries
  for (let index = 0; index < 4; index++) {
    queries.push(randomQuery(rng))
    queries.push(pathSubsequence(rng, rng.pick(paths)))
  }
  const base = rng.pick(paths)
  for (let length = 1; length <= Math.min(base.length, 4); length++) queries.push(base.slice(0, length))
  return queries
}

export function generateFuzzyCase(seed: number): { queries: string[]; paths: string[] } {
  const rng = createRng(seed)
  const paths = generatePaths(rng, rng.int(1, 24))
  return { queries: generateQueries(rng, paths), paths }
}

function matchProblems(query: string, path: string, match: FuzzyMatch): string[] {
  const problems: string[] = []
  const label = `${JSON.stringify(query)} on ${JSON.stringify(path)}`
  if (!Number.isFinite(match.score)) problems.push(`score ${match.score} is not finite for ${label}`)
  if (match.indices.length !== query.length) {
    problems.push(`indices length ${match.indices.length} for query length ${query.length} on ${label}`)
  }
  let previous = -1
  for (let index = 0; index < match.indices.length; index++) {
    const position = match.indices[index]
    if (!Number.isInteger(position) || position < 0 || position >= path.length) {
      problems.push(`index ${position} is outside 0..${path.length - 1} for ${label}`)
      continue
    }
    if (position <= previous) problems.push(`index ${position} does not ascend past ${previous} for ${label}`)
    const target = path[position].toLowerCase()
    const needle = (query[index] ?? "").toLowerCase()
    if (target !== needle) problems.push(`index ${position} is ${JSON.stringify(path[position])}, not ${JSON.stringify(query[index])} for ${label}`)
    previous = position
  }
  return problems
}

export function fuzzyMatchProblems(query: string, paths: readonly string[]): string[] {
  const problems: string[] = []
  for (const path of paths) {
    const match = fuzzyMatch(query, path)
    if (match) problems.push(...matchProblems(query, path, match))
  }
  return problems
}

export function fuzzyRankProblems(
  queries: readonly string[],
  paths: readonly string[],
  limit = 7,
): string[] {
  const problems: string[] = []
  const all = [...paths]
  const index = buildIndex(all)

  for (const query of queries) {
    const ranked = rankFiles(query, all, limit)
    const repeated = rankFiles(query, all, limit)
    const viaIndex = rankIndex(index, query, limit)

    if (JSON.stringify(ranked) !== JSON.stringify(repeated)) {
      problems.push(`rankFiles is not deterministic for ${JSON.stringify(query)}`)
    }
    if (JSON.stringify(viaIndex) !== JSON.stringify(ranked)) {
      problems.push(`rankIndex disagrees with rankFiles for ${JSON.stringify(query)}`)
    }
    if (ranked.length > limit) problems.push(`rankFiles returned ${ranked.length} for limit ${limit}`)
    if (!query.trim()) {
      const expected = all.slice(0, limit).join("\u0000")
      const actual = ranked.map((entry) => entry.path).join("\u0000")
      if (actual !== expected) problems.push(`empty query reordered paths for ${JSON.stringify(query)}`)
      continue
    }
    for (const entry of ranked) {
      if (!all.includes(entry.path)) problems.push(`ranked path ${JSON.stringify(entry.path)} is not an input`)
      problems.push(...matchProblems(query.trim(), entry.path, { score: entry.score, indices: entry.indices }))
    }
  }
  return problems
}

const CODE_FRAGMENTS = [
  "const x = 1",
  "function run() {",
  "}",
  "// line comment",
  "/* block comment */",
  "/* unterminated",
  'const s = "text"',
  "const t = 'text'",
  "`a ${b} c`",
  '"""docstring"""',
  "'''",
  "# heading",
  "**bold**",
  "[link](url)",
  "- item",
  "> quote",
  "```",
  "key: value",
  "@media screen",
  "#fff",
  "42px",
  "0xFF",
  "1e10",
  "\\",
  "\\n",
  "日本語",
  "👋",
  "a\tb",
  "\r",
  "true",
  "null",
  "fn main()",
  "def run():",
  "$HOME",
  '"unterminated',
  "'unterminated",
  "`unterminated",
  "/*",
  "*/",
  "//",
  "[[[",
  "{{}}",
]
const CODE_LANGUAGES = [
  "typescript",
  "javascript",
  "json",
  "css",
  "markdown",
  "python",
  "go",
  "rust",
  "shell",
  "yaml",
  "plain",
  "unknown",
  "",
]
const RANDOM_CHARACTERS = Array.from("abcXYZ019{}[]()<>\"'`/*#@_-+=.,:;!?\\ \n\t\r日本語👋")

function randomText(rng: Rng): string {
  const length = rng.int(0, 40)
  let text = ""
  for (let index = 0; index < length; index++) text += rng.pick(RANDOM_CHARACTERS)
  return text
}

export function generateCode(seed: number): { code: string; language: string } {
  const rng = createRng(seed)
  const language = rng.pick(CODE_LANGUAGES)
  const fragmentCount = rng.int(0, 7)
  const pieces: string[] = []
  for (let index = 0; index < fragmentCount; index++) {
    pieces.push(rng.pick(CODE_FRAGMENTS))
    if (rng.chance(0.7)) pieces.push(rng.pick([" ", "\n", "\r\n", "\t", ""]))
  }
  if (rng.chance(0.2)) pieces.push(randomText(rng))
  return { code: pieces.join(""), language }
}

const TOKEN_KINDS = new Set<TokenKind>([
  "keyword",
  "string",
  "number",
  "comment",
  "type",
  "function",
  "punctuation",
  "plain",
])

export function syntaxProblemList(code: string, language: string): string[] {
  const tokens = highlight(code, language)
  const problems: string[] = []
  if (code.length === 0) {
    if (tokens.length > 0) problems.push(`empty input produced ${tokens.length} tokens`)
    return problems
  }

  let cursor = 0
  for (const token of tokens) {
    if (!TOKEN_KINDS.has(token.kind)) problems.push(`unknown kind ${JSON.stringify(token.kind)}`)
    if (token.start !== cursor) problems.push(`token starts at ${token.start}, expected ${cursor}`)
    if (token.end <= token.start) problems.push(`empty token [${token.start}, ${token.end})`)
    if (token.end > code.length) problems.push(`token end ${token.end} past length ${code.length}`)
    cursor = token.end
  }
  if (cursor !== code.length) problems.push(`tokens end at ${cursor}, input length ${code.length}`)

  const joined = tokens.map((token) => code.slice(token.start, token.end)).join("")
  if (joined !== code) {
    problems.push(`concatenation produced ${JSON.stringify(joined)} for ${JSON.stringify(code)}`)
  }
  return problems
}

const PAIR_FRAGMENTS = [
  "const value = 1",
  "const value = 2",
  "",
  " ",
  "\t",
  "a b c",
  "a  b  c",
  "日本語",
  "👋 hello",
  "x",
  "// comment",
  "/* block */",
  "same",
  "same text",
  "one",
  "two",
  "a a a b",
  "a a b a",
  "  leading",
  "trailing  ",
  "\\",
  '"quoted"',
  "'single'",
  "line\nbreak",
  "line\r\nbreak",
]

function buildText(rng: Rng): string {
  const count = rng.int(0, 6)
  const parts: string[] = []
  for (let index = 0; index < count; index++) parts.push(rng.pick(PAIR_FRAGMENTS))
  return parts.join(rng.pick([" ", "", "\n", "  "]))
}

export function generatePair(seed: number): { before: string; after: string } {
  const rng = createRng(seed)
  if (rng.chance(0.1)) {
    const prefix = "a".repeat(rng.int(900, 1300))
    const suffix = "b".repeat(rng.int(900, 1300))
    return { before: `${prefix}left${suffix}`, after: `${prefix}right${suffix}` }
  }
  const before = buildText(rng)
  const after = rng.chance(0.25) ? before : buildText(rng)
  return { before, after }
}

function runProblems(name: string, runs: readonly Run[], expected: string): string[] {
  const problems: string[] = []
  const joined = runs.map((run) => run.text).join("")
  if (joined !== expected) {
    problems.push(`concatenation: ${name} runs join to ${JSON.stringify(joined)}, expected ${JSON.stringify(expected)}`)
  }
  let covered = 0
  for (const run of runs) {
    if (typeof run.text !== "string" || run.text.length === 0) {
      problems.push(`run shape: ${name} has an empty run`)
      continue
    }
    if (typeof run.changed !== "boolean") problems.push(`run shape: ${name} has a non-boolean changed`)
    covered += run.text.length
  }
  if (covered !== expected.length) {
    problems.push(`overlap: ${name} runs cover ${covered} of ${expected.length} characters`)
  }
  return problems
}

export function highlightProblemList(before: string, after: string): string[] {
  const problems: string[] = []
  const [beforeRuns, afterRuns] = changeRuns(before, after)
  problems.push(...runProblems("changeRuns.before", beforeRuns, before))
  problems.push(...runProblems("changeRuns.after", afterRuns, after))

  const [charBefore, charAfter] = charRuns(before, after)
  problems.push(...runProblems("charRuns.before", charBefore, before))
  problems.push(...runProblems("charRuns.after", charAfter, after))

  const repeated = changeRuns(before, after)
  if (JSON.stringify(repeated) !== JSON.stringify([beforeRuns, afterRuns])) {
    problems.push(`determinism: changeRuns returned a different result on the second call`)
  }
  const repeatedChar = charRuns(before, after)
  if (JSON.stringify(repeatedChar) !== JSON.stringify([charBefore, charAfter])) {
    problems.push(`determinism: charRuns returned a different result on the second call`)
  }
  return problems
}

export type FuzzTarget = "patch" | "fuzzy" | "syntax" | "highlight"
export const FUZZ_TARGETS: readonly FuzzTarget[] = ["patch", "fuzzy", "syntax", "highlight"]

export type FuzzResult = { seed: number; target: FuzzTarget; input: string; problems: string[] }

export function fuzzCase(target: FuzzTarget, seed: number): FuzzResult {
  if (target === "patch") {
    const generated = generatePatch(seed)
    return {
      seed,
      target,
      input: generated.patch,
      problems: [
        ...patchParseProblems(generated),
        ...patchNumberProblems(generated),
        ...patchCountProblems(generated),
        ...patchRoundTripProblems(generated),
      ],
    }
  }
  if (target === "fuzzy") {
    const { queries, paths } = generateFuzzyCase(seed)
    const problems = [
      ...queries.flatMap((query) => fuzzyMatchProblems(query, paths)),
      ...fuzzyRankProblems(queries, paths),
    ]
    const printed = `paths:\n${paths.join("\n")}\nqueries:\n${queries.map((query) => JSON.stringify(query)).join("\n")}`
    return { seed, target, input: printed, problems }
  }
  if (target === "syntax") {
    const { code, language } = generateCode(seed)
    return {
      seed,
      target,
      input: `language: ${language}\ncode: ${JSON.stringify(code)}`,
      problems: syntaxProblemList(code, language),
    }
  }
  const { before, after } = generatePair(seed)
  return {
    seed,
    target,
    input: `before: ${JSON.stringify(before)}\nafter: ${JSON.stringify(after)}`,
    problems: highlightProblemList(before, after),
  }
}

export type FuzzOptions = { seed: number; iterations: number; targets: FuzzTarget[] }

function parseNumber(flag: string, value: string | undefined): number {
  if (value === undefined) throw new Error(`${flag} needs a number, e.g. ${flag} 25`)
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`${flag} got ${JSON.stringify(value)}; expected a non-negative integer`)
  }
  return parsed
}

function parseTarget(value: string | undefined): FuzzTarget[] {
  if (value === undefined) throw new Error(`--target needs a value: ${FUZZ_TARGETS.join(", ")} or all`)
  if (value === "all") return [...FUZZ_TARGETS]
  if ((FUZZ_TARGETS as readonly string[]).includes(value)) return [value as FuzzTarget]
  throw new Error(`--target got ${JSON.stringify(value)}; expected ${FUZZ_TARGETS.join(", ")} or all`)
}

export function parseArgs(argv: readonly string[]): FuzzOptions {
  let seed = 1
  let iterations = 100
  let targets: FuzzTarget[] = [...FUZZ_TARGETS]
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]
    if (arg === "--seed") seed = parseNumber("--seed", argv[++index])
    else if (arg.startsWith("--seed=")) seed = parseNumber("--seed", arg.slice("--seed=".length))
    else if (arg === "--iterations") iterations = parseNumber("--iterations", argv[++index])
    else if (arg.startsWith("--iterations=")) {
      iterations = parseNumber("--iterations", arg.slice("--iterations=".length))
    } else if (arg === "--target") targets = parseTarget(argv[++index])
    else if (arg.startsWith("--target=")) targets = parseTarget(arg.slice("--target=".length))
    else throw new Error(`unknown argument ${JSON.stringify(arg)}; use --seed, --iterations or --target`)
  }
  return { seed, iterations, targets }
}

function main(): void {
  let options: FuzzOptions
  try {
    options = parseArgs(process.argv.slice(2))
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`fuzz: ${message}`)
    process.exitCode = 2
    return
  }

  const counts = new Map<FuzzTarget, number>()
  for (let iteration = 0; iteration < options.iterations; iteration++) {
    const seed = seedFor(options.seed, iteration)
    for (const target of options.targets) {
      const result = fuzzCase(target, seed)
      counts.set(target, (counts.get(target) ?? 0) + 1)
      if (result.problems.length === 0) continue
      console.error(
        `fuzz failed: target=${target} baseSeed=${options.seed} iteration=${iteration} seed=${seed}`,
      )
      for (const problem of result.problems) console.error(`- ${problem}`)
      console.error("input:")
      console.error(result.input)
      process.exitCode = 1
      return
    }
  }

  const summary = options.targets.map((target) => `${target} ${counts.get(target) ?? 0}`).join(", ")
  console.log(`fuzz: seed ${options.seed}, ${options.iterations} iterations, ${summary}, 0 failures`)
}

if (import.meta.main) main()
