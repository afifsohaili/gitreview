import { posix } from "node:path"
import fs from "node:fs"
import type { FoldedRow } from "./review/model"
import type { DiffFile } from "./types"

export type ImportKind = "import" | "require" | "dynamic" | "from" | "go" | "use"

export type Import = { specifier: string; kind: ImportKind }

export type ResolveReason = "exact" | "extension" | "index" | "alias"

export type ResolvedPath = { path: string; reason: ResolveReason }

export type ResolveOptions = {
  aliases?: Record<string, string>
  extensions?: readonly string[]
  indexes?: readonly string[]
}

export type ImportHit = Import & { to: string | null }

export type ImportLink = { from: string; specifier: string; to: string }

export type EditorCommand = { file: string; args: string[] }

export type EditorRunResult = { code: number; stderr: string }

export type EditorRun = (command: EditorCommand) => Promise<EditorRunResult>

export type EditorRequest = { editor: string; path: string; line: number; column?: number }

export type OpenInEditorResult =
  | { ok: true; command: EditorCommand }
  | { ok: false; code: "invalid-path" | "invalid-line" | "failed"; message: string }

export type EditorSource = "GITREVIEW_EDITOR" | "VISUAL" | "EDITOR" | "fallback"

export type EditorChoice =
  | { ok: true; editor: string; source: EditorSource }
  | { ok: false; code: "empty-editor"; message: string }

export type EditorTarget = { path: string; line: number }

const EDITOR_VARIABLES = ["GITREVIEW_EDITOR", "VISUAL", "EDITOR"] as const

export const IMPORT_LINK_LIMIT = 500

const DEFAULT_ALIASES: Record<string, string> = { "@": "src", "~": "src" }
const DEFAULT_EXTENSIONS = [
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".mts",
  ".cts",
  ".py",
  ".go",
  ".rs",
]
const DEFAULT_INDEXES = [
  "index.ts",
  "index.tsx",
  "index.js",
  "index.jsx",
  "index.mjs",
  "index.py",
  "index.go",
  "index.rs",
]

const GOTO_EDITORS = new Set(["code", "code-insiders", "codium"])
const PLUS_EDITORS = new Set(["nvim", "vim", "vi", "emacs"])
const LOCATION_EDITORS = new Set(["hx", "subl", "zed", "mate"])

type Located = Import & { index: number }

function cleanSpecifier(specifier: string): string {
  return specifier.trim().replace(/\\/g, "/").replace(/[?#].*$/, "")
}

function normalize(input: string): string | null {
  const normalized = posix.normalize(input)
  if (normalized === "." || normalized === "./") return ""
  if (normalized === ".." || normalized.startsWith("../")) return null
  return normalized.startsWith("./") ? normalized.slice(2) : normalized
}

function candidateReason(aliasUsed: boolean, fallback: ResolveReason): ResolveReason {
  return aliasUsed ? "alias" : fallback
}

function pushPythonImports(text: string, out: Located[]): void {
  const from = /^[ \t]*from[ \t]+(\.[\w.]*|[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)[ \t]+import\b/gm
  for (const match of text.matchAll(from)) out.push({ specifier: match[1], kind: "from", index: match.index })

  const plain = /^[ \t]*import[ \t]+([^#\n"'{}();]+?)[ \t]*(?:#.*)?$/gm
  for (const match of text.matchAll(plain)) {
    for (const part of match[1].split(",")) {
      const specifier = part.trim().split(/\s+as\s+/)[0]
      if (/^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?$/.test(specifier)) {
        out.push({ specifier, kind: "import", index: match.index })
      }
    }
  }
}

function pushGoImports(text: string, out: Located[]): void {
  const single = /^[ \t]*import[ \t]+(?:[._A-Za-z]\w*[ \t]+)?(["'`])([^"'`\n]+)\1/gm
  for (const match of text.matchAll(single)) {
    out.push({ specifier: match[2], kind: "go", index: match.index })
  }

  const block = /^[ \t]*import[ \t]*\(([\s\S]*?)^[ \t]*\)/gm
  for (const outer of text.matchAll(block)) {
    const start = outer.index + outer[0].indexOf("(") + 1
    const inner = /(?:^|\n)[ \t]*(?:[._A-Za-z]\w*[ \t]+)?(["'`])([^"'`\n]+)\1/g
    for (const match of outer[1].matchAll(inner)) {
      out.push({ specifier: match[2], kind: "go", index: start + match.index })
    }
  }
}

function pushRustImports(text: string, out: Located[]): void {
  const use = /^[ \t]*(?:pub(?:\([^)]*\))?[ \t]+)?use[ \t]+([^;]+);/gm
  for (const match of text.matchAll(use)) {
    let specifier = match[1].trim()
    const brace = specifier.indexOf("{")
    if (brace >= 0) specifier = specifier.slice(0, brace)
    specifier = specifier.replace(/::\s*\*?\s*$/, "").trim()
    if (specifier !== "") out.push({ specifier, kind: "use", index: match.index })
  }
}

export function parseImports(text: string): Import[] {
  const found: Located[] = []

  const staticImport = /\bimport\s+(?:type\s+)?(?:[^;"'`]*?\s+from\s+)?(["'])([^"'\n]+)\1/g
  for (const match of text.matchAll(staticImport)) {
    const sideEffect = /^import\s+["']/.test(match[0])
    if (sideEffect && !/^[.@~/]/.test(match[2])) continue
    found.push({ specifier: match[2], kind: "import", index: match.index })
  }

  const require = /\brequire\s*\(\s*(["'`])([^"'`\n]+)\1\s*\)/g
  for (const match of text.matchAll(require)) {
    found.push({ specifier: match[2], kind: "require", index: match.index })
  }

  const dynamic = /\bimport\s*\(\s*(["'`])([^"'`\n]+)\1\s*\)/g
  for (const match of text.matchAll(dynamic)) {
    found.push({ specifier: match[2], kind: "dynamic", index: match.index })
  }

  pushPythonImports(text, found)
  pushGoImports(text, found)
  pushRustImports(text, found)

  found.sort((a, b) => a.index - b.index)
  const seen = new Set<string>()
  const out: Import[] = []
  for (const entry of found) {
    if (seen.has(entry.specifier)) continue
    seen.add(entry.specifier)
    out.push({ specifier: entry.specifier, kind: entry.kind })
  }
  return out
}

export function resolveSpecifier(
  specifier: string,
  fromPath: string,
  files: readonly string[],
  options: ResolveOptions = {},
): ResolvedPath | null {
  const cleaned = cleanSpecifier(specifier)
  if (cleaned === "") return null

  const aliases = options.aliases ?? DEFAULT_ALIASES
  const extensions = options.extensions ?? DEFAULT_EXTENSIONS
  const indexes = options.indexes ?? DEFAULT_INDEXES

  let base: string | null
  let aliasUsed = false

  const aliasKey = Object.keys(aliases).find((key) => cleaned === key || cleaned.startsWith(`${key}/`))
  if (aliasKey !== undefined) {
    const rest = cleaned === aliasKey ? "" : cleaned.slice(aliasKey.length + 1)
    base = normalize(posix.join(aliases[aliasKey], rest))
    aliasUsed = true
  } else if (cleaned.startsWith("./") || cleaned.startsWith("../") || cleaned === "." || cleaned === "..") {
    base = normalize(posix.join(posix.dirname(fromPath), cleaned))
  } else {
    base = normalize(cleaned.replace(/^\/+/, ""))
  }
  if (base === null) return null

  const known = new Set(files)
  if (base !== "" && known.has(base)) {
    return { path: base, reason: candidateReason(aliasUsed, "exact") }
  }

  for (const extension of extensions) {
    const candidate = `${base}${extension}`
    if (known.has(candidate)) {
      return { path: candidate, reason: candidateReason(aliasUsed, "extension") }
    }
  }

  for (const index of indexes) {
    const candidate = posix.join(base, index)
    if (known.has(candidate)) {
      return { path: candidate, reason: candidateReason(aliasUsed, "index") }
    }
  }

  return null
}

export function importsInFile(file: DiffFile, files: readonly string[] = []): ImportHit[] {
  const text = file.hunks
    .flatMap((hunk) => hunk.lines.filter((line) => line.kind !== "del").map((line) => line.text))
    .join("\n")

  return parseImports(text).map((entry) => ({
    ...entry,
    to: resolveSpecifier(entry.specifier, file.path, files)?.path ?? null,
  }))
}

export function resolveImportsInDiff(
  files: readonly DiffFile[],
  options: { limit?: number } = {},
): ImportLink[] {
  const limit = Math.max(0, Math.trunc(options.limit ?? IMPORT_LINK_LIMIT))
  if (limit === 0) return []

  const paths = files.map((file) => file.path)
  const links: ImportLink[] = []
  const seen = new Set<string>()

  for (const file of files) {
    for (const hit of importsInFile(file, paths)) {
      if (hit.to === null) continue
      const key = `${file.path}\u0000${hit.specifier}`
      if (seen.has(key)) continue
      seen.add(key)
      links.push({ from: file.path, specifier: hit.specifier, to: hit.to })
      if (links.length >= limit) return links
    }
  }

  return links
}

function location(path: string, line: number, column?: number): string {
  return column === undefined ? `${path}:${line}` : `${path}:${line}:${column}`
}

/**
 * Picks the editor in precedence order. An empty value is rejected rather than
 * skipped: `GITREVIEW_EDITOR=` means the user cleared it on purpose, and
 * silently opening `vi` over it hides the mistake.
 */
export function editorFromEnv(env: Record<string, string | undefined>): EditorChoice {
  for (const name of EDITOR_VARIABLES) {
    const raw = env[name]
    if (raw === undefined) continue
    const editor = raw.trim()
    if (editor === "") {
      return {
        ok: false,
        code: "empty-editor",
        message: `editorFromEnv: ${name} is empty; set an editor command or unset ${name}`,
      }
    }
    return { ok: true, editor, source: name }
  }
  return { ok: true, editor: "vi", source: "fallback" }
}

/**
 * The line a row can be opened at, on the new side. A deleted line has no file
 * line to land on, and a fold row stands for lines that are not painted.
 */
export function editorTarget(
  file: Pick<DiffFile, "path"> | undefined,
  row: FoldedRow | undefined,
): EditorTarget | null {
  if (!file || !row || row.kind !== "line") return null
  if (row.line.newNo === null) return null
  return { path: file.path, line: row.line.newNo }
}

export function editorCommand(request: EditorRequest): EditorCommand {
  const tokens = request.editor.trim().split(/\s+/).filter((token) => token !== "")
  const file = tokens[0] ?? process.env.VISUAL ?? process.env.EDITOR ?? "vi"
  const flags = tokens.slice(1)
  const name = posix.basename(file).replace(/\.(exe|cmd|bat)$/i, "")
  const at = location(request.path, request.line, request.column)

  if (GOTO_EDITORS.has(name)) return { file, args: [...flags, "--goto", at] }
  if (PLUS_EDITORS.has(name)) {
    const atLine = request.column === undefined ? `${request.line}` : `${request.line}:${request.column}`
    return { file, args: [...flags, `+${atLine}`, request.path] }
  }
  if (LOCATION_EDITORS.has(name)) return { file, args: [...flags, at] }
  return { file, args: [request.path] }
}

function resolveExecutable(file: string): string | null {
  if (file.includes("/")) return fs.existsSync(file) ? file : null
  return Bun.which(file, { PATH: process.env.PATH })
}

async function spawnEditor(command: EditorCommand): Promise<EditorRunResult> {
  const executable = resolveExecutable(command.file)
  if (executable === null) {
    return { code: 127, stderr: `${command.file} is not installed or not on PATH` }
  }

  try {
    const proc = Bun.spawn([executable, ...command.args], {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    })
    proc.unref()
    return { code: 0, stderr: "" }
  } catch (error) {
    return { code: 1, stderr: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Hands the terminal to the editor and waits for it to exit. The TUI must be
 * suspended first: two programs writing to the same tty at once corrupt the
 * frame, and stdin raw mode must be off before the editor reads keys.
 */
export async function spawnInheritedEditor(command: EditorCommand): Promise<EditorRunResult> {
  const executable = resolveExecutable(command.file)
  if (executable === null) {
    return { code: 127, stderr: `${command.file} is not installed or not on PATH` }
  }

  try {
    const proc = Bun.spawn([executable, ...command.args], {
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
    })
    const code = await proc.exited
    return { code, stderr: "" }
  } catch (error) {
    return { code: 1, stderr: error instanceof Error ? error.message : String(error) }
  }
}

export async function openInEditor(
  request: EditorRequest & { run?: EditorRun },
): Promise<OpenInEditorResult> {
  if (request.path.trim() === "") {
    return {
      ok: false,
      code: "invalid-path",
      message: "openInEditor: path is empty; pass the file to open",
    }
  }
  if (!Number.isInteger(request.line) || request.line < 1) {
    return {
      ok: false,
      code: "invalid-line",
      message: `openInEditor: line ${String(request.line)} is not a positive integer; pass 1 or greater`,
    }
  }
  if (request.column !== undefined && (!Number.isInteger(request.column) || request.column < 1)) {
    return {
      ok: false,
      code: "invalid-line",
      message: `openInEditor: column ${String(request.column)} is not a positive integer; omit it or pass 1 or greater`,
    }
  }

  const command = editorCommand({
    editor: request.editor,
    path: request.path,
    line: request.line,
    ...(request.column === undefined ? {} : { column: request.column }),
  })
  const run = request.run ?? spawnEditor

  let result: EditorRunResult
  try {
    result = await run(command)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    return {
      ok: false,
      code: "failed",
      message: `openInEditor: ${command.file} could not open ${request.path}: ${detail}; check $EDITOR and the file`,
    }
  }

  if (result.code !== 0) {
    const detail = result.stderr.trim().split("\n")[0] || "no stderr"
    return {
      ok: false,
      code: "failed",
      message: `openInEditor: ${command.file} exited ${result.code} opening ${request.path}: ${detail}; check $EDITOR and retry`,
    }
  }

  return { ok: true, command }
}
