import { describe, expect, test } from "bun:test"
import {
  C,
  PALETTE_KEYS,
  STATUS_COLOR,
  applyPalette,
  contrastRatio,
  glyphs,
  relativeLuminance,
  resolvePalette,
  type Palette,
} from "../src/ui/theme"
import { ansi16, dark, light, mono } from "../src/ui/theme-builtin"
import { detectBackground, detectColorDepth, resolveGlyphs } from "../src/ui/theme-detect"

const PALETTES: [string, Palette][] = [
  ["dark", dark],
  ["light", light],
  ["mono", mono],
  ["ansi16", ansi16],
]

const AA = 4.5

const TEXT_PAIRS: [keyof Palette, keyof Palette][] = [
  ["text", "panel"],
  ["muted", "panel"],
  ["dim", "panel"],
  ["reviewed", "panel"],
  ["add", "panel"],
  ["del", "panel"],
  ["hunk", "panel"],
  ["accent", "panel"],
  ["comment", "panel"],
  ["error", "panel"],
  ["blocking", "panel"],
  ["major", "panel"],
  ["minor", "panel"],
  ["nit", "panel"],
  ["praise", "panel"],
  ["text", "selected"],
  ["muted", "selected"],
  ["dim", "selected"],
  ["reviewed", "selected"],
  ["add", "selected"],
  ["del", "selected"],
  ["accent", "selected"],
  ["comment", "selected"],
  ["error", "selected"],
  ["nit", "selected"],
  ["praise", "selected"],
  ["text", "addBg"],
  ["dim", "addBg"],
  ["add", "addBg"],
  ["text", "delBg"],
  ["dim", "delBg"],
  ["del", "delBg"],
  ["text", "addChangedBg"],
  ["text", "delChangedBg"],
  ["hunk", "hunkBg"],
]

const SEVERITIES: (keyof Palette)[] = ["blocking", "major", "minor", "nit", "praise"]

describe("theme palettes", () => {
  test("built-in palettes keep exactly the C keys", () => {
    for (const [name, palette] of PALETTES) {
      expect({ name, keys: Object.keys(palette).sort() }).toEqual({
        name,
        keys: [...PALETTE_KEYS].sort(),
      })
    }
  })

  test("every palette value is a six-digit hex colour", () => {
    for (const [name, palette] of PALETTES) {
      for (const key of PALETTE_KEYS) {
        expect({ name, key, ok: /^#[0-9a-f]{6}$/.test(palette[key]) }).toEqual({ name, key, ok: true })
      }
    }
  })

  test("mono uses foreground variants only, with no hue", () => {
    for (const key of PALETTE_KEYS) {
      const hex = mono[key].slice(1)
      const [r, g, b] = [0, 2, 4].map((i) => hex.slice(i, i + 2))
      expect({ key, grey: r === g && g === b }).toEqual({ key, grey: true })
    }
  })
})

describe("resolvePalette", () => {
  test("precedence is noColor, then 16-colour, then mode", () => {
    expect(resolvePalette()).toEqual(dark)
    expect(resolvePalette({ mode: "light" })).toEqual(light)
    expect(resolvePalette({ mode: "light", colorDepth: 256 })).toEqual(light)
    expect(resolvePalette({ mode: "dark", colorDepth: "truecolor" })).toEqual(dark)
    expect(resolvePalette({ mode: "light", colorDepth: 16 })).toEqual(ansi16)
    expect(resolvePalette({ mode: "light", noColor: true })).toEqual(mono)
    expect(resolvePalette({ colorDepth: 16, noColor: true })).toEqual(mono)
    expect(resolvePalette({ mode: "light", colorDepth: 16, noColor: true })).toEqual(mono)
  })

  test("an unknown mode falls back to dark", () => {
    expect(resolvePalette({ mode: "sepia" as "dark" })).toEqual(dark)
  })
})

describe("detectBackground", () => {
  const cases: [Record<string, string | undefined>, "dark" | "light"][] = [
    [{}, "dark"],
    [{ COLORFGBG: "15;0" }, "dark"],
    [{ COLORFGBG: "0;15" }, "light"],
    [{ COLORFGBG: "0;7" }, "light"],
    [{ COLORFGBG: "0;8" }, "dark"],
    [{ COLORFGBG: "0;9" }, "light"],
    [{ COLORFGBG: "15" }, "dark"],
    [{ COLORFGBG: "garbage" }, "dark"],
    [{ COLORFGBG: "nonsense;0" }, "dark"],
    [{ TERM_BACKGROUND: "light" }, "light"],
    [{ TERM_BACKGROUND: "LIGHT" }, "light"],
    [{ TERM_BACKGROUND: "dark" }, "dark"],
    [{ TERM_BACKGROUND: "sepia" }, "dark"],
    [{ COLORFGBG: "15;0", TERM_BACKGROUND: "light" }, "dark"],
    [{ COLORFGBG: "nonsense", TERM_BACKGROUND: "light" }, "light"],
    [{ COLORFGBG: "", TERM_BACKGROUND: "light" }, "light"],
  ]

  test("COLORFGBG wins, then TERM_BACKGROUND, then dark", () => {
    for (const [env, expected] of cases) {
      expect({ env, background: detectBackground(env) }).toEqual({ env, background: expected })
    }
  })
})

describe("detectColorDepth", () => {
  const cases: [Record<string, string | undefined>, 16 | 256 | "truecolor"][] = [
    [{}, 16],
    [{ TERM: "" }, 16],
    [{ TERM: "dumb" }, 16],
    [{ TERM: "DUMB" }, 16],
    [{ TERM: "dumb", COLORTERM: "truecolor" }, 16],
    [{ TERM: "xterm-256color" }, 256],
    [{ TERM: "screen-256color" }, 256],
    [{ TERM: "xterm-color" }, 16],
    [{ TERM: "linux" }, 16],
    [{ COLORTERM: "truecolor" }, "truecolor"],
    [{ COLORTERM: "24bit" }, "truecolor"],
    [{ COLORTERM: "24-bit" }, "truecolor"],
    [{ TERM: "xterm-direct" }, "truecolor"],
    [{ TERM: "xterm-256color", COLORTERM: "truecolor" }, "truecolor"],
    [{ COLORTERM: "yes" }, 16],
  ]

  test("COLORTERM and TERM map to a depth, dumb and unknown to 16", () => {
    for (const [env, expected] of cases) {
      expect({ env, depth: detectColorDepth(env) }).toEqual({ env, depth: expected })
    }
  })
})

describe("glyphs", () => {
  test("every glyph in every set is one cell wide", () => {
    for (const name of ["unicode", "ascii"] as const) {
      const set = glyphs(name)
      for (const [key, glyph] of Object.entries(set)) {
        expect({ name, key, width: Bun.stringWidth(glyph) }).toEqual({ name, key, width: 1 })
      }
    }
  })

  test("the ascii fallback holds no non-ASCII characters", () => {
    for (const [key, glyph] of Object.entries(glyphs("ascii"))) {
      expect({ key, ascii: [...glyph].every((char) => char.codePointAt(0)! < 0x7f) }).toEqual({
        key,
        ascii: true,
      })
    }
  })

  test("the two sets cover the same glyph names", () => {
    expect(Object.keys(glyphs("ascii")).sort()).toEqual(Object.keys(glyphs("unicode")).sort())
  })
})

describe("resolveGlyphs", () => {
  const cases: [Record<string, string | undefined>, "unicode" | "ascii"][] = [
    [{ TERM: "xterm-256color", LANG: "en_US.UTF-8" }, "unicode"],
    [{ TERM: "xterm-256color", LC_ALL: "en_US.utf8" }, "unicode"],
    [{ LANG: "de_DE.UTF-8" }, "unicode"],
    [{ TERM: "xterm-256color", LANG: "C" }, "ascii"],
    [{ TERM: "xterm-256color", LANG: "en_US.ISO-8859-1" }, "ascii"],
    [{ TERM: "dumb", LANG: "en_US.UTF-8" }, "ascii"],
    [{ TERM: "xterm-256color", LANG: "en_US.UTF-8", NO_COLOR: "1" }, "ascii"],
    [{ TERM: "xterm-256color", LANG: "en_US.UTF-8", NO_COLOR: "" }, "ascii"],
    [{}, "ascii"],
  ]

  test("dumb terminals, NO_COLOR and non-UTF-8 locales fall back to ascii", () => {
    for (const [env, expected] of cases) {
      expect({ env, set: resolveGlyphs(env) }).toEqual({ env, set: glyphs(expected) })
    }
  })
})

describe("applyPalette", () => {
  test("mutates C in place, keeps its keys and is idempotent", () => {
    const keys = Object.keys(C).sort()
    const reference = C
    applyPalette(light)
    expect(C.text).toBe(light.text)
    applyPalette(light)
    expect({ ...C }).toEqual({ ...light })
    expect(Object.keys(C).sort()).toEqual(keys)
    expect(reference).toBe(C)
  })

  test("STATUS_COLOR follows the palette because it reads C lazily", () => {
    applyPalette(light)
    expect(STATUS_COLOR.added).toBe(light.add)
    expect(STATUS_COLOR.deleted).toBe(light.del)
    applyPalette(dark)
    expect(STATUS_COLOR.added).toBe(dark.add)
  })

  test("a palette missing a key is rejected by name", () => {
    const broken: Partial<Palette> = { ...light }
    delete broken.text
    expect(() => applyPalette(broken as Palette)).toThrow(/text/)
  })
})

describe("contrast", () => {
  test("contrastRatio follows the WCAG formula", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5)
    expect(contrastRatio("#ffffff", "#ffffff")).toBeCloseTo(1, 5)
    expect(contrastRatio("#777777", "#000000")).toBeCloseTo(contrastRatio("#000000", "#777777"), 10)
  })

  test("contrastRatio rejects a colour that is not hex", () => {
    expect(() => contrastRatio("garbage", "#ffffff")).toThrow(/garbage/)
  })

  test("every text pair reaches WCAG AA on its background", () => {
    for (const [name, palette] of PALETTES) {
      for (const [fg, bg] of TEXT_PAIRS) {
        const ratio = contrastRatio(palette[fg], palette[bg])
        expect({ name, pair: `${fg}/${bg}`, ok: ratio >= AA }).toEqual({
          name,
          pair: `${fg}/${bg}`,
          ok: true,
        })
      }
    }
  })

  test("added and removed differ in luminance, not only in hue", () => {
    for (const [name, palette] of PALETTES) {
      const gap = Math.abs(relativeLuminance(palette.add) - relativeLuminance(palette.del))
      expect({ name, ok: gap >= 0.05 }).toEqual({ name, ok: true })
    }
  })

  test("severity colours are distinct and do not rely on red and green alone", () => {
    for (const [name, palette] of PALETTES) {
      const values = SEVERITIES.map((key) => palette[key])
      expect({ name, distinct: new Set(values).size }).toEqual({ name, distinct: SEVERITIES.length })
      const gap = Math.abs(
        relativeLuminance(palette.blocking) - relativeLuminance(palette.praise),
      )
      expect({ name, gap: gap >= 0.05 }).toEqual({ name, gap: true })
    }
  })
})
