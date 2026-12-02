import type { BinaryDescription } from "./binary"
import type { SubmoduleInfo } from "./submodule"

export type LineKind = "context" | "add" | "del"
export type Side = "new" | "old"

export type DiffLine = {
  kind: LineKind
  text: string
  oldNo: number | null
  newNo: number | null
}

export type Hunk = {
  header: string
  oldStart: number
  newStart: number
  lines: DiffLine[]
}

export type FileStatus = "added" | "deleted" | "modified" | "renamed" | "binary"

export type DiffMeta = {
  note?: string
  binary?: BinaryDescription
  submodule?: SubmoduleInfo
}

export type DiffFile = {
  path: string
  oldPath: string
  status: FileStatus
  additions: number
  deletions: number
  hunks: Hunk[]
  binary: boolean
  meta?: DiffMeta
}

/** One rendered row of a file's diff: a hunk header, a diff line, or a comment. */
export type Row =
  | { type: "hunk"; file: string; header: string }
  | { type: "line"; file: string; line: DiffLine }
  | { type: "comment"; file: string; id: string; body: string; sent: boolean; detached: boolean }
