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
