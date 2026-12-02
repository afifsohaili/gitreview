import type { FileStatus } from "../types"
import { ansi16, dark, light, mono } from "./theme-builtin"

export const PALETTE_KEYS = [
  "text",
  "muted",
  "dim",
  "border",
  "add",
  "addBg",
  "addChangedBg",
  "del",
  "delBg",
  "delChangedBg",
  "hunk",
  "hunkBg",
  "accent",
  "comment",
  "selected",
  "error",
  "panel",
  "reviewed",
  "blocking",
  "major",
  "minor",
  "nit",
  "praise",
] as const

export type PaletteKey = (typeof PALETTE_KEYS)[number]
export type Palette = Record<PaletteKey, string>
export type PaletteMode = "dark" | "light"
export const TRUECOLOR = "truecolor"
export type ColorDepth = 16 | 256 | typeof TRUECOLOR

/**
 * The palette components read from. It stays a single mutable object on purpose:
 * every component imports `C` by reference, so `applyPalette` swaps colours by
 * assigning values in place. Replacing the object instead would leave every
 * existing import pointing at the old colours.
 */
export const C: Palette = {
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
  blocking: "#f85149",
  major: "#db6d28",
  minor: "#e3b341",
  nit: "#8b949e",
  praise: "#3fb950",
}

/** Live view of `C`, so a status colour changes as soon as a palette is applied. */
export const STATUS_COLOR: Record<FileStatus, string> = {
  get added(): string {
    return C.add
  },
  get deleted(): string {
    return C.del
  },
  get modified(): string {
    return C.accent
  },
  get renamed(): string {
    return C.hunk
  },
  get binary(): string {
    return C.comment
  },
}

export type ResolvePaletteOptions = {
  mode?: PaletteMode
  noColor?: boolean
  colorDepth?: ColorDepth
}

export function resolvePalette(opts: ResolvePaletteOptions = {}): Palette {
  if (opts.noColor) return mono
  if (opts.colorDepth === 16) return ansi16
  return opts.mode === "light" ? light : dark
}

/** Rewrites every `C` value in place. Idempotent, and never adds or drops a key. */
export function applyPalette(palette: Palette): void {
  for (const key of PALETTE_KEYS) {
    const value = palette[key]
    if (typeof value !== "string") {
      throw new Error(
        `applyPalette: palette is missing "${key}"; pass dark, light, mono or ansi16 from theme-builtin`,
      )
    }
    C[key] = value
  }
}

export type GlyphSet = {
  treeOpen: string
  treeClosed: string
  added: string
  removed: string
  comment: string
  cursor: string
  checked: string
}

const GLYPHS: Record<"unicode" | "ascii", GlyphSet> = {
  unicode: {
    treeOpen: "▾",
    treeClosed: "▸",
    added: "+",
    removed: "-",
    comment: "●",
    cursor: "▸",
    checked: "✓",
  },
  ascii: {
    treeOpen: "v",
    treeClosed: ">",
    added: "+",
    removed: "-",
    comment: "*",
    cursor: ">",
    checked: "x",
  },
}

export function glyphs(name: "unicode" | "ascii"): GlyphSet {
  return { ...GLYPHS[name] }
}

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i

function channels(colour: string): [number, number, number] {
  if (!HEX.test(colour)) {
    throw new Error(`contrastRatio: "${colour}" is not a hex colour; pass #rgb or #rrggbb`)
  }
  const body = colour.slice(1).toLowerCase()
  const full = body.length === 3 ? [...body].map((char) => char + char).join("") : body
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255)
  return [r!, g!, b!]
}

export function relativeLuminance(colour: string): number {
  const [r, g, b] = channels(colour).map((value) =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  )
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

export function contrastRatio(a: string, b: string): number {
  const [high, low] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x)
  return (high! + 0.05) / (low! + 0.05)
}
