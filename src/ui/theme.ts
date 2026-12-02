import type { FileStatus } from "../types"

export const C = {
  text: "#e6edf3",
  muted: "#8b949e",
  dim: "#6e7681",
  border: "#30363d",
  add: "#3fb950",
  addBg: "#0f2f1d",
  addChangedBg: "#1f6f3f",
  del: "#f85149",
  delBg: "#3a1416",
  delChangedBg: "#8b2a2f",
  hunk: "#58a6ff",
  hunkBg: "#101a26",
  accent: "#d29922",
  comment: "#e3b341",
  selected: "#1f2a37",
  error: "#f85149",
  panel: "#0d1117",
  reviewed: "#484f58",
}

export const STATUS_COLOR: Record<FileStatus, string> = {
  added: C.add,
  deleted: C.del,
  modified: C.accent,
  renamed: C.hunk,
  binary: C.comment,
}
