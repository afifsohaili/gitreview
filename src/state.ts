import path from "node:path"
import os from "node:os"
import type { Comment } from "./comments"

export type Persisted = {
  version: 1
  repo: string
  sessionId?: string
  sessionTitle?: string
  comments: Comment[]
  reviewed: string[]
  collapsed: string[]
  noiseFilter: boolean
  hideReviewed?: boolean
  pathFilter?: string
}

export function stateFile(repo: string): string {
  const base = path.join(os.homedir(), ".local", "state", "gitreview")
  const slug = repo.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "")
  return path.join(base, `${slug}-${Bun.hash(repo).toString(16)}.json`)
}

export async function loadState(repo: string): Promise<Persisted | null> {
  const file = Bun.file(stateFile(repo))
  if (!(await file.exists())) return null
  try {
    const parsed = (await file.json()) as Persisted
    if (parsed.version !== 1) return null
    return parsed
  } catch {
    return null
  }
}

export async function saveState(state: Persisted): Promise<void> {
  const file = stateFile(state.repo)
  await Bun.write(file, JSON.stringify(state, null, 2))
}
