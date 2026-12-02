import type { DiffFile } from "../types"

export type RiskLabel = "low" | "medium" | "high" | "critical"
export type RiskScore = { score: number; reasons: string[] }
export type RiskOptions = {
  /** Every path in the diff. Absent means the test-gap check cannot be made. */
  diffPaths?: readonly string[]
  /** Explicit override for callers that already know whether a test changed. */
  testChanged?: boolean
}
export type TestGap = { source: string; expectedTests: string[] }

export const MAX_RISK = 100

/**
 * Weights are fixed so the same diff always ranks the same way. LOC is bucketed
 * on a log-ish scale because review cost grows with the change, not linearly:
 * 10–49 lines 5, 50–199 10, 200–499 15, 500–1999 20, 2000+ 25, under 10 nothing.
 * A sensitive path is the heaviest signal: auth, payment and crypto 25,
 * migration 20, config 15, CI 10. Deleted 20, binary 15, removed export 15,
 * added export 8, missing test 15. The raw sum can reach 108 and is capped at 100.
 */
export const RISK_WEIGHTS = {
  deleted: 20,
  binary: 15,
  exportRemoved: 15,
  exportAdded: 8,
  missingTest: 15,
} as const

type SensitiveCategory = "auth" | "payment" | "crypto" | "migration" | "config" | "ci"

const SENSITIVE_PATHS: Array<{ category: SensitiveCategory; pattern: RegExp }> = [
  {
    category: "auth",
    pattern: /(^|\/)(auth|oauth|login|signin|session|passport|jwt|password|token)s?(\/|\.|$)/i,
  },
  {
    category: "payment",
    pattern: /(^|\/)(payment|billing|stripe|invoice|checkout|subscription|pricing|price)s?(\/|\.|$)/i,
  },
  {
    category: "crypto",
    pattern: /(^|\/)(crypto|crypt|encryption|encrypt|decrypt|hmac|hash|signing|secrets?)(\/|\.|$)/i,
  },
  {
    category: "migration",
    pattern: /(^|\/)(migrations?|migrate)(\/|\.|$)|\.sql$/i,
  },
  {
    category: "config",
    pattern: /(^|\/)(config|configs|settings|conf)(\/|\.|$)|\.env(\.[^/]*)?$/i,
  },
  {
    category: "ci",
    pattern:
      /(^|\/)\.github\/workflows\/|(^|\/)\.gitlab-ci\.ya?ml$|(^|\/)\.circleci\/|(^|\/)(Jenkinsfile|\.travis\.ya?ml|azure-pipelines\.ya?ml)$|(^|\/)ci\//i,
  },
]

const SENSITIVE_WEIGHTS: Record<SensitiveCategory, number> = {
  auth: 25,
  payment: 25,
  crypto: 25,
  migration: 20,
  config: 15,
  ci: 10,
}

const JS_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".vue", ".svelte"])
const SOURCE_EXTENSIONS = new Set([...JS_EXTENSIONS, ".go", ".py"])

const BINARY_EXTENSIONS =
  /\.(png|jpe?g|gif|webp|ico|bmp|tiff?|avif|pdf|zip|gz|tgz|bz2|xz|7z|rar|tar|woff2?|ttf|otf|eot|mp3|wav|ogg|flac|mp4|webm|mov|avi|mkv|wasm|so|dylib|dll|exe|bin|class|jar|pyc|o|a|lockb)$/i

function extensionOf(path: string): string {
  const slash = path.lastIndexOf("/")
  const dot = path.lastIndexOf(".")
  return dot > slash ? path.slice(dot).toLowerCase() : ""
}

function dirname(path: string): string {
  const slash = path.lastIndexOf("/")
  return slash === -1 ? "" : path.slice(0, slash)
}

function basename(path: string, extension?: string): string {
  const slash = path.lastIndexOf("/")
  const name = slash === -1 ? path : path.slice(slash + 1)
  if (extension === undefined || extension.length === 0) return name
  return name.toLowerCase().endsWith(extension) ? name.slice(0, -extension.length) : name
}

function join(...parts: string[]): string {
  return parts.filter((part) => part.length > 0).join("/")
}

function unique(values: string[]): string[] {
  return [...new Set(values)]
}

export function isBinaryPath(path: string): boolean {
  return BINARY_EXTENSIONS.test(path)
}

export function isTestPath(path: string): boolean {
  const name = basename(path)
  if (/(^|\/)(__tests__|test|tests|spec|specs)\//.test(path)) return true
  if (/\.(test|spec)\.[^./]+$/i.test(name)) return true
  if (/_test\.(go|py)$/i.test(name)) return true
  return /^test_.*\.py$/i.test(name)
}

function isDocsPath(path: string): boolean {
  const name = basename(path)
  if (/\.(md|mdx|rst|txt)$/i.test(name)) return true
  if (/(^|\/)(docs?|documentation)\//i.test(path)) return true
  return /^(LICENSE|LICENCE|CHANGELOG|NOTICE|AUTHORS)$/i.test(name)
}

function isConfigPath(path: string): boolean {
  if (/(^|\/)\.github\//.test(path)) return true
  if (/(^|\/)\.(gitlab-ci|travis)\.ya?ml$/i.test(path)) return true
  if (/(^|\/)(Dockerfile|Makefile|Jenkinsfile|Procfile)$/.test(path)) return true

  const name = basename(path)
  if (/\.(ya?ml|toml|ini|lock|lockb)$/i.test(name)) return true
  if (/\.config\.[^/]+$/i.test(name)) return true
  if (/^\.env/.test(name)) return true
  return /^(package|package-lock|tsconfig|jsconfig|bunfig|biome|deno)\.(json|jsonc|toml)$/.test(name)
}

/** True for a changed path where a matching test is expected. */
export function isSourceFile(path: string): boolean {
  if (isBinaryPath(path) || isTestPath(path) || isDocsPath(path) || isConfigPath(path)) return false
  return SOURCE_EXTENSIONS.has(extensionOf(path))
}

/**
 * Candidate test paths, most likely first. TS/JS mirrors `src/` under `test/`,
 * then tries a sibling, then `__tests__`. Go uses `_test.go` and Python
 * `test_*.py`, both beside the source and under `tests/` or `test/`.
 */
export function expectedTestPaths(path: string): string[] {
  const extension = extensionOf(path)
  if (isTestPath(path)) return []

  if (extension === ".go") {
    return [`${path.slice(0, -extension.length)}_test.go`]
  }

  if (extension === ".py") {
    const directory = dirname(path)
    const name = basename(path, extension)
    return unique([
      join(directory, `test_${name}.py`),
      join(directory, `${name}_test.py`),
      join("tests", `test_${name}.py`),
      join("test", `test_${name}.py`),
    ])
  }

  if (!JS_EXTENSIONS.has(extension)) return []

  const directory = dirname(path)
  const name = basename(path, extension)
  const mirror = path.startsWith("src/") ? path.slice("src/".length) : path
  const mirrorDirectory = dirname(mirror)
  const mirrorName = basename(mirror, extension)

  return unique([
    join("test", mirrorDirectory, `${mirrorName}.test${extension}`),
    join("test", mirrorDirectory, `${mirrorName}.spec${extension}`),
    join(directory, `${name}.test${extension}`),
    join(directory, `${name}.spec${extension}`),
    join(directory, "__tests__", `${name}.test${extension}`),
    join(directory, "__tests__", `${name}.spec${extension}`),
  ])
}

function locWeight(loc: number): number {
  if (loc >= 2000) return 25
  if (loc >= 500) return 20
  if (loc >= 200) return 15
  if (loc >= 50) return 10
  if (loc >= 10) return 5
  return 0
}

function sensitiveCategory(path: string): SensitiveCategory | null {
  for (const entry of SENSITIVE_PATHS) {
    if (entry.pattern.test(path)) return entry.category
  }
  return null
}

function isBinary(file: DiffFile): boolean {
  return file.binary || file.status === "binary" || isBinaryPath(file.path)
}

function exportNames(text: string): string[] {
  const names: string[] = []

  const declaration =
    /^\s*export\s+(?:default\s+)?(?:declare\s+)?(?:async\s+)?(?:function|class|const|let|var|interface|type|enum|namespace)\s+([A-Za-z_$][\w$]*)/.exec(
      text,
    )
  if (declaration) names.push(declaration[1])

  const braces = /^\s*export\s+(?:type\s+)?\{([^}]*)\}/.exec(text)
  if (braces) {
    for (const entry of braces[1].split(",")) {
      const cleaned = entry.trim().replace(/^type\s+/, "")
      if (cleaned.length === 0) continue
      const alias = cleaned.split(/\s+as\s+/).pop() ?? cleaned
      const name = alias.trim()
      if (/^[A-Za-z_$][\w$]*$/.test(name)) names.push(name)
    }
  }

  const commonjs = /^\s*(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=/.exec(text)
  if (commonjs) names.push(commonjs[1])

  const defaultRef = /^\s*export\s+default\s+([A-Za-z_$][\w$]*)\s*;?\s*$/.exec(text)
  if (defaultRef) names.push(defaultRef[1])

  return names
}

function apiChanges(file: DiffFile): { removed: string[]; added: string[] } {
  const removedNames: string[] = []
  const addedNames: string[] = []

  for (const hunk of file.hunks) {
    for (const line of hunk.lines) {
      if (line.kind === "del") removedNames.push(...exportNames(line.text))
      else if (line.kind === "add") addedNames.push(...exportNames(line.text))
    }
  }

  const addedSet = new Set(addedNames)
  const removedSet = new Set(removedNames)
  return {
    removed: unique(removedNames.filter((name) => !addedSet.has(name))),
    added: unique(addedNames.filter((name) => !removedSet.has(name))),
  }
}

function nameList(names: string[]): string {
  const shown = names.slice(0, 3).join(", ")
  const rest = names.length - 3
  return rest > 0 ? `${shown} and ${rest} more` : shown
}

function hasTestGap(file: DiffFile, options: RiskOptions): boolean {
  if (!isSourceFile(file.path) || isBinary(file)) return false
  if (options.testChanged !== undefined) return !options.testChanged
  if (options.diffPaths === undefined) return false
  const changed = new Set(options.diffPaths)
  return !expectedTestPaths(file.path).some((candidate) => changed.has(candidate))
}

/**
 * Risk for one changed file: 0–100, the capped sum of the documented weights.
 * Each reason ends with the weight it added so the score stays auditable.
 */
export function riskScore(file: DiffFile, options: RiskOptions = {}): RiskScore {
  const reasons: string[] = []
  let total = 0
  const add = (reason: string, weight: number): void => {
    if (weight <= 0) return
    reasons.push(`${reason} +${weight}`)
    total += weight
  }

  const loc = Math.max(0, file.additions + file.deletions)
  add(`${loc} changed lines`, locWeight(loc))

  const sensitive = sensitiveCategory(file.path)
  if (sensitive) add(`sensitive path: ${sensitive}`, SENSITIVE_WEIGHTS[sensitive])

  if (file.status === "deleted") add("file deleted", RISK_WEIGHTS.deleted)
  if (isBinary(file)) add("binary file", RISK_WEIGHTS.binary)

  const api = apiChanges(file)
  if (api.removed.length > 0) add(`export removed: ${nameList(api.removed)}`, RISK_WEIGHTS.exportRemoved)
  if (api.added.length > 0) add(`export added: ${nameList(api.added)}`, RISK_WEIGHTS.exportAdded)

  if (hasTestGap(file, options)) add("no test change", RISK_WEIGHTS.missingTest)

  return { score: Math.min(MAX_RISK, total), reasons }
}

/** Changed source files with no matching test in the same diff, in input order. */
export function testGaps(files: DiffFile[]): TestGap[] {
  const changed = new Set(files.map((file) => file.path))
  const gaps: TestGap[] = []

  for (const file of files) {
    if (!isSourceFile(file.path) || isBinary(file)) continue
    const expectedTests = expectedTestPaths(file.path)
    if (expectedTests.length === 0) continue
    if (expectedTests.some((candidate) => changed.has(candidate))) continue
    gaps.push({ source: file.path, expectedTests })
  }

  return gaps
}

/** Highest risk first. Ties keep input order; the input array is not touched. */
export function rankByRisk(files: DiffFile[], options: RiskOptions = {}): DiffFile[] {
  const diffPaths = options.diffPaths ?? files.map((file) => file.path)
  return files
    .map((file, index) => ({ file, index, score: riskScore(file, { ...options, diffPaths }).score }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.file)
}

/** Low under 25, medium 25–49, high 50–74, critical 75+. */
export function riskLabel(score: number): RiskLabel {
  if (!Number.isFinite(score)) return "low"
  const value = Math.max(0, Math.min(MAX_RISK, score))
  if (value < 25) return "low"
  if (value < 50) return "medium"
  if (value < 75) return "high"
  return "critical"
}
