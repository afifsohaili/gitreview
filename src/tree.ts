import type { DiffFile } from "./types"
import { STATUS_MARK } from "./patch"

export type TreeRow =
  | {
      kind: "dir"
      path: string
      name: string
      depth: number
      files: number
      additions: number
      deletions: number
      collapsed: boolean
    }
  | { kind: "file"; depth: number; file: DiffFile }

type Dir = {
  name: string
  path: string
  dirs: Map<string, Dir>
  files: DiffFile[]
}

function emptyDir(name: string, path: string): Dir {
  return { name, path, dirs: new Map(), files: [] }
}

/**
 * A tree of only what the diff contains. Anything the branch did not touch does
 * not exist here, so the tree is the diff's paths, not the repo's.
 */
export function buildTree(files: DiffFile[], collapsed: Set<string>): TreeRow[] {
  const root = emptyDir("", "")

  for (const file of files) {
    const parts = file.path.split("/")
    let dir = root
    for (const part of parts.slice(0, -1)) {
      const next = dir.dirs.get(part) ?? emptyDir(part, dir.path ? `${dir.path}/${part}` : part)
      dir.dirs.set(part, next)
      dir = next
    }
    dir.files.push(file)
  }

  const totals = (dir: Dir): { files: number; additions: number; deletions: number } => {
    let count = dir.files.length
    let additions = dir.files.reduce((sum, file) => sum + file.additions, 0)
    let deletions = dir.files.reduce((sum, file) => sum + file.deletions, 0)
    for (const child of dir.dirs.values()) {
      const sub = totals(child)
      count += sub.files
      additions += sub.additions
      deletions += sub.deletions
    }
    return { files: count, additions, deletions }
  }

  const rows: TreeRow[] = []
  const walk = (dir: Dir, depth: number) => {
    const dirs = [...dir.dirs.values()].sort((a, b) => a.name.localeCompare(b.name))
    const own = [...dir.files].sort((a, b) => a.path.localeCompare(b.path))

    for (const child of dirs) {
      const sum = totals(child)
      const isCollapsed = collapsed.has(child.path)
      rows.push({
        kind: "dir",
        path: child.path,
        name: child.name,
        depth,
        files: sum.files,
        additions: sum.additions,
        deletions: sum.deletions,
        collapsed: isCollapsed,
      })
      if (!isCollapsed) walk(child, depth + 1)
    }

    for (const file of own) {
      rows.push({ kind: "file", depth, file })
    }
  }

  walk(root, 0)
  return rows
}

export const fileMark = (file: DiffFile) => STATUS_MARK[file.status]
