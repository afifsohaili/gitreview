import { TRUECOLOR, glyphs, type ColorDepth, type GlyphSet } from "./theme"

export type Env = Record<string, string | undefined>
export type Background = "dark" | "light"

const DARK_BACKGROUND_CODES = new Set([0, 1, 2, 3, 4, 5, 6, 8])
const ANSI_MAX = 15

export function detectBackground(env: Env): Background {
  const fgbg = env.COLORFGBG?.trim()
  if (fgbg) {
    const parts = fgbg.split(";")
    if (parts.length >= 2) {
      const code = Number.parseInt(parts[parts.length - 1]!.trim(), 10)
      if (Number.isInteger(code) && code >= 0 && code <= ANSI_MAX) {
        return DARK_BACKGROUND_CODES.has(code) ? "dark" : "light"
      }
    }
  }

  const declared = env.TERM_BACKGROUND?.trim().toLowerCase()
  if (declared === "dark" || declared === "light") return declared

  return "dark"
}

export function detectColorDepth(env: Env): ColorDepth {
  const term = (env.TERM ?? "").trim().toLowerCase()
  if (term === "dumb") return 16

  const colorterm = (env.COLORTERM ?? "").trim().toLowerCase()
  if (colorterm === "truecolor" || colorterm === "24bit" || colorterm === "24-bit") return TRUECOLOR

  if (term.includes("truecolor") || term.includes("direct")) return TRUECOLOR
  if (term.includes("256color") || term.includes("256")) return 256

  return 16
}

export function resolveGlyphs(env: Env): GlyphSet {
  if ((env.TERM ?? "").trim().toLowerCase() === "dumb") return glyphs("ascii")
  if (env.NO_COLOR !== undefined) return glyphs("ascii")

  const locale = env.LC_ALL || env.LC_CTYPE || env.LANG || ""
  return /utf-?8/i.test(locale) ? glyphs("unicode") : glyphs("ascii")
}
