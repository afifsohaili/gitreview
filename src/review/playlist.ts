import { fileWeight } from "../diff"
import type { DiffFile } from "../types"

export type PlaylistOrder = "risk" | "size" | "path"

export type PlaylistOptions = {
  maxLoc?: number
  includeReviewed?: boolean
  order?: PlaylistOrder
}

export type PlaylistEntry = {
  index: number
  path: string
  loc: number
  group: number
}

export type PlaylistProgress = {
  done: number
  total: number
  percent: number
  remainingLoc: number
}

export type PlaylistGroup = {
  index: number
  entries: PlaylistEntry[]
  files: number
  loc: number
}

export const DEFAULT_MAX_LOC = 400
export const DEFAULT_LOC_PER_HOUR = 300

const SENSITIVE_PATH =
  /(^|\/)(auth|authn|authz|security|crypto|payments?|billing|migrations?|secrets?|deploy|infra)(\/|$)|\.(pem|key)$/i

type RankedFile = { file: DiffFile; loc: number; riskTier: number }

function byPath(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function riskTierOf(file: DiffFile): number {
  return SENSITIVE_PATH.test(file.path) || file.status === "deleted" ? 0 : 1
}

function resolveMaxLoc(maxLoc: number | undefined): number {
  if (maxLoc === undefined || !Number.isFinite(maxLoc) || maxLoc <= 0) return DEFAULT_MAX_LOC
  return Math.max(1, Math.floor(maxLoc))
}

function compareRanked(order: PlaylistOrder): (left: RankedFile, right: RankedFile) => number {
  if (order === "path") return (left, right) => byPath(left.file.path, right.file.path)
  if (order === "size") {
    return (left, right) => right.loc - left.loc || byPath(left.file.path, right.file.path)
  }
  return (left, right) =>
    left.riskTier - right.riskTier || right.loc - left.loc || byPath(left.file.path, right.file.path)
}

function assignGroups(entries: PlaylistEntry[], maxLoc: number): PlaylistEntry[] {
  let group = 0
  let groupLoc = 0
  let groupHasEntries = false

  for (const entry of entries) {
    if (groupHasEntries && groupLoc + entry.loc > maxLoc) {
      group++
      groupLoc = 0
      groupHasEntries = false
    }
    entry.group = group
    groupLoc += entry.loc
    groupHasEntries = true
    if (groupLoc >= maxLoc) {
      group++
      groupLoc = 0
      groupHasEntries = false
    }
  }

  return entries
}

export function buildPlaylist(
  files: DiffFile[],
  reviewed: ReadonlySet<string>,
  options: PlaylistOptions,
): PlaylistEntry[] {
  const includeReviewed = options.includeReviewed ?? false
  const kept = includeReviewed ? files.slice() : files.filter((file) => !reviewed.has(file.path))

  const ranked: RankedFile[] = kept.map((file) => ({
    file,
    loc: fileWeight(file),
    riskTier: riskTierOf(file),
  }))
  ranked.sort(compareRanked(options.order ?? "risk"))

  const entries = ranked.map((item, index) => ({
    index,
    path: item.file.path,
    loc: item.loc,
    group: 0,
  }))

  return assignGroups(entries, resolveMaxLoc(options.maxLoc))
}

export function playlistProgress(
  playlist: PlaylistEntry[],
  reviewed: ReadonlySet<string>,
): PlaylistProgress {
  let done = 0
  let remainingLoc = 0

  for (const entry of playlist) {
    if (reviewed.has(entry.path)) done++
    else remainingLoc += entry.loc
  }

  const total = playlist.length
  const percent = total === 0 ? 0 : Math.round((done / total) * 100)

  return { done, total, percent, remainingLoc }
}

export function nextInPlaylist(
  playlist: PlaylistEntry[],
  currentPath: string,
  reviewed: ReadonlySet<string>,
): PlaylistEntry | null {
  if (playlist.length === 0) return null
  const found = playlist.findIndex((entry) => entry.path === currentPath)
  const start = found === -1 ? -1 : found

  for (let step = 1; step <= playlist.length; step++) {
    const index = (((start + step) % playlist.length) + playlist.length) % playlist.length
    const entry = playlist[index]
    if (!reviewed.has(entry.path)) return entry
  }

  return null
}

export function previousInPlaylist(
  playlist: PlaylistEntry[],
  currentPath: string,
  reviewed: ReadonlySet<string>,
): PlaylistEntry | null {
  if (playlist.length === 0) return null
  const found = playlist.findIndex((entry) => entry.path === currentPath)
  const start = found === -1 ? 0 : found

  for (let step = 1; step <= playlist.length; step++) {
    const index = (((start - step) % playlist.length) + playlist.length) % playlist.length
    const entry = playlist[index]
    if (!reviewed.has(entry.path)) return entry
  }

  return null
}

export function estimateMinutes(remainingLoc: number, locPerHour?: number): number {
  if (!Number.isFinite(remainingLoc) || remainingLoc <= 0) return 0
  const rate =
    locPerHour !== undefined && Number.isFinite(locPerHour) && locPerHour > 0
      ? locPerHour
      : DEFAULT_LOC_PER_HOUR
  return Math.max(1, Math.ceil((remainingLoc / rate) * 60))
}

export function groupPlaylists(playlist: PlaylistEntry[]): PlaylistGroup[] {
  const groups = new Map<number, PlaylistGroup>()

  for (const entry of playlist) {
    const existing = groups.get(entry.group)
    if (existing) {
      existing.entries.push(entry)
      existing.files++
      existing.loc += entry.loc
      continue
    }
    groups.set(entry.group, {
      index: entry.group,
      entries: [entry],
      files: 1,
      loc: entry.loc,
    })
  }

  return Array.from(groups.values())
}

export function describeProgress(progress: PlaylistProgress, remainingMinutes: number): string {
  const fileWord = progress.total === 1 ? "file" : "files"
  const minutes = Number.isFinite(remainingMinutes) ? Math.round(remainingMinutes) : 0
  const tail = minutes > 0 ? `~${minutes} min left` : "done"
  return `${progress.done}/${progress.total} ${fileWord} · ${progress.percent}% · ${tail}`
}
