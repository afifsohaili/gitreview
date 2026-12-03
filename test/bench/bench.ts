import { buildTree } from "../../src/tree"
import { parsePatch } from "../../src/patch"
import { commentIndex, createRowCache, maxLineWidth, rowsForFile } from "../../src/review/model"
import { rankFiles } from "../../src/fuzzy"
import type { Comment } from "../../src/comments"
import type { DiffFile } from "../../src/types"

const check = process.argv.includes("--check")
const toleranceArg = process.argv.findIndex((arg) => arg === "--tolerance" || arg.startsWith("--tolerance="))
const tolerance =
  toleranceArg === -1
    ? 1
    : (() => {
        const raw = process.argv[toleranceArg].includes("=")
          ? process.argv[toleranceArg].split("=")[1]
          : process.argv[toleranceArg + 1]
        const value = Number(raw)
        return Number.isFinite(value) && value >= 1 ? value : 1
      })()
const asJson = process.argv.includes("--json")

type Result = { name: string; ms: number; budget: number; detail: string }
const results: Result[] = []

function measure(name: string, budget: number, detail: string, fn: () => void): void {
  fn()
  const runs = 5
  const samples: number[] = []
  for (let i = 0; i < runs; i++) {
    const start = performance.now()
    fn()
    samples.push(performance.now() - start)
  }
  samples.sort((a, b) => a - b)
  results.push({ name, ms: samples[Math.floor(runs / 2)], budget, detail })
}

export function syntheticPatch(files = 200, hunks = 8, lines = 30): string {
  let patch = ""
  for (let f = 0; f < files; f++) {
    patch += `diff --git a/src/mod${f}/file${f}.ts b/src/mod${f}/file${f}.ts\n`
    patch += `--- a/src/mod${f}/file${f}.ts\n+++ b/src/mod${f}/file${f}.ts\n`
    for (let h = 0; h < hunks; h++) {
      patch += `@@ -${h * lines + 1},${lines} +${h * lines + 1},${lines} @@ function run${h}()\n`
      for (let l = 0; l < lines; l++) {
        const sign = l % 5 === 0 ? "-" : l % 5 === 1 ? "+" : " "
        patch += `${sign}  const value${l} = compute(${f}, ${h}, ${l}) // realistic source line text\n`
      }
    }
  }
  return patch
}

const patch = syntheticPatch()
const parsed: DiffFile[] = parsePatch(patch)

const comments: Comment[] = Array.from({ length: 2000 }, (_v, i) => ({
  id: `c${i}`,
  path: parsed[i % parsed.length].path,
  side: "new",
  line: (i % 40) + 1,
  quote: "x",
  note: "note",
  status: i % 7 === 0 ? "sent" : i % 11 === 0 ? "detached" : "queued",
}))

const paths = Array.from({ length: 1000 }, (_v, i) => `src/mod${i % 40}/file${i}.ts`)

measure("parse 3.6 MB patch", 40, `${(patch.length / 1024 / 1024).toFixed(2)} MB, ${parsed.length} files`, () => {
  parsePatch(patch)
})
measure("rows: one file with 20 comments", 8, `${parsed[0].hunks.length} hunks`, () => {
  rowsForFile(parsed[0], comments.slice(0, 20))
})
measure("row set: every file", 100, `${parsed.length} files`, () => {
  for (const file of parsed) rowsForFile(file, [])
})

const everyFileComments: Comment[] = parsed.flatMap((file, index) => [
  { id: `t${index}a`, path: file.path, side: "new", line: 1, quote: "x", note: "first", status: "queued" },
  { id: `t${index}b`, path: file.path, side: "new", line: 3, quote: "y", note: "second", status: "queued" },
])
const lineCount = parsed.reduce(
  (total, file) => total + file.hunks.reduce((count, hunk) => count + hunk.lines.length, 0),
  0,
)

const keystrokeCache = createRowCache()
keystrokeCache.rowsForFile(parsed[0], everyFileComments)
measure("keystroke: cached rebuild, 48k lines", 4, `${lineCount} lines, one file`, () => {
  keystrokeCache.rowsForFile(parsed[0], everyFileComments)
})

const everyFileCache = createRowCache()
measure("rows: every file with 2 comments", 80, `${parsed.length} files`, () => {
  for (const file of parsed) everyFileCache.rowsForFile(file, everyFileComments)
})
measure("maxLineWidth: every file", 20, `${parsed.length} files`, () => {
  for (const file of parsed) maxLineWidth(file)
})
measure("commentIndex: 2,000 comments", 5, "one pass", () => {
  commentIndex(comments)
})
measure("fuzzy: 1,000 paths, 3 chars", 12, "rankFiles", () => {
  rankFiles("bt", paths, 40)
})
measure("tree: every file", 10, `${parsed.length} files`, () => {
  buildTree(parsed, new Set())
})

if (tolerance !== 1 && !asJson) {
  console.log(`tolerance x${tolerance} applied to every budget\n`)
}

if (asJson) {
  process.stdout.write(JSON.stringify(results, null, 2) + "\n")
} else {
  const pad = (value: string, width: number) => value.padEnd(width)
  console.log(pad("benchmark", 42) + pad("median", 10) + pad("budget", 10) + "detail")
  for (const result of results) {
    const flag = result.ms > result.budget * tolerance ? "OVER" : "ok"
    console.log(
      pad(result.name, 42) +
        pad(`${result.ms.toFixed(2)} ms`, 10) +
        pad(`${result.budget} ms ${flag}`, 10) +
        result.detail,
    )
  }
}

if (check) {
  const over = results.filter((result) => result.ms > result.budget * tolerance)
  if (over.length > 0) {
    console.error(`\n${over.length} benchmark(s) over budget: ${over.map((o) => o.name).join(", ")}`)
    process.exit(1)
  }
}
