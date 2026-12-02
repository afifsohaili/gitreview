import type { DiffFile } from "./types"

const NOISE = [
  /(^|\/)package-lock\.json$/,
  /(^|\/)bun\.lockb?$/,
  /(^|\/)pnpm-lock\.yaml$/,
  /(^|\/)yarn\.lock$/,
  /(^|\/)Cargo\.lock$/,
  /\.min\.(js|css)$/,
  /\.snap$/,
  /\.md$/,
]

/** Files that cost reading time and rarely carry a decision. Toggle with `f`. */
export function isNoise(path: string): boolean {
  return NOISE.some((pattern) => pattern.test(path))
}

export function applyNoiseFilter(files: DiffFile[], hide: boolean): DiffFile[] {
  return hide ? files.filter((file) => !isNoise(file.path)) : files
}

export function applyReviewedFilter(files: DiffFile[], reviewed: Set<string>, hide: boolean): DiffFile[] {
  return hide ? files.filter((file) => !reviewed.has(file.path)) : files
}

/** A path regex as the user typed it, or null when it does not compile. */
export function compilePathFilter(source: string): RegExp | null {
  if (!source) return null
  try {
    return new RegExp(source, "i")
  } catch {
    return null
  }
}

/** Match against the whole path, directory included. A broken or empty pattern shows everything. */
export function applyPathFilter(files: DiffFile[], source: string): DiffFile[] {
  const pattern = compilePathFilter(source)
  if (!source || !pattern) return files
  return files.filter((file) => pattern.test(file.path))
}
