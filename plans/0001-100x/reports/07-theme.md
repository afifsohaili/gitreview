# 07 — Theme and accessibility

Status: complete, gates green, one commit on `wave2/theme`.

Commit: `feat(ui): add light, mono and 16-colour palettes with safe glyphs`.

## What shipped

- `src/ui/theme.ts` keeps `C` as one mutable object with the same 18 keys and
  the same semantics. Five new keys carry severity colour: `blocking`, `major`,
  `minor`, `nit`, `praise`.
- `applyPalette(palette)` writes every palette value into `C` in place, so every
  existing `import { C }` sees the new colours. It iterates `PALETTE_KEYS`, never
  the incoming object: no key is added or removed, and applying twice is a
  no-op.
- `STATUS_COLOR` became five getters over `C`. The record shape and every
  `STATUS_COLOR[status]` call site are unchanged; status marks now follow a
  palette swap instead of freezing at module load.
- `src/ui/theme-builtin.ts`: `dark`, `light`, `mono`, `ansi16`, all four with
  the identical 23-key shape. `mono` is greyscale-only (`r == g == b` proven by
  test). `ansi16` uses only the 16 ANSI hex values.
- `resolvePalette({ mode, noColor, colorDepth })`, precedence
  `noColor > colorDepth === 16 > mode`; unknown mode falls back to dark.
  `256` and `truecolor` use the hex palettes (a hex value is valid in both).
- `src/ui/theme-detect.ts`:
  - `detectBackground(env)`: `COLORFGBG` last field (`0`–`6`, `8` dark; `7`,
    `9`–`15` light), then `TERM_BACKGROUND`, then `dark`.
  - `detectColorDepth(env)`: `TERM=dumb` → 16, `COLORTERM` truecolor/24bit →
    `truecolor`, `TERM` `-direct`/`truecolor` → `truecolor`, `256color` → 256,
    anything else → 16. `dumb` wins over every other signal.
  - `resolveGlyphs(env)`: ascii when `TERM=dumb`, `NO_COLOR` is present (empty
    string counts), or the locale is not UTF-8; otherwise unicode.
- `glyphs("unicode" | "ascii")` with `treeOpen`, `treeClosed`, `added`,
  `removed`, `comment`, `cursor`, `checked`. Every glyph is one cell wide;
  ascii fallback is plain 7-bit.
- `contrastRatio(a, b)` and `relativeLuminance(colour)` implement WCAG relative
  luminance; a non-hex input throws naming the input.

## Colourblind-safe choices

- Added and removed differ in relative luminance by at least 0.05 in every
  palette (dark 0.100, light 0.072, mono 0.422, ansi16 0.503). The diff is
  readable with red/green discrimination removed.
- Severity colours are five distinct hex values per palette and `blocking` vs
  `praise` differ in luminance by at least 0.05, so severity never rides on hue
  alone. `comments.ts` already paints a distinct glyph per severity
  (`■ ▲ ● · ★`).
- Every fg/bg pair the components actually paint reaches WCAG AA (4.5:1) in all
  four palettes: 35 pairs × 4 palettes, including `text` over `addBg`,
  `delBg`, `addChangedBg`, `delChangedBg`, `selected`, and `dim` line numbers
  over tinted rows.

## Divergences

- `dark` is not byte-identical to the old `C`. `muted` `#8b949e` → `#a5b0bb`,
  `dim` `#6e7681` → `#949ea9`, `reviewed` `#484f58` → `#8b949e`, `selected`
  `#1f2a37` → `#151d27`, `addChangedBg` `#1f6f3f` → `#0f4425`, `delChangedBg`
  `#8b2a2f` → `#431316`, `delBg` `#3a1416` → `#2d1013`. Reason: the old
  `dim`/`reviewed`/changed-row pairs were 1.6–2.5:1, far below AA. `C` itself
  is unchanged until `applyPalette` runs, so an unwired app looks exactly as it
  does today.
- `ansi16` has no tinted backgrounds. No 16-colour background keeps bright
  green and bright red text at 4.5:1, so `addBg`/`delBg`/`changed` are black and
  additions/removals stay distinct by bright fg colour and glyph. `selected` is
  also black for the same reason; selection in 16-colour mode is marked by the
  cursor glyph.
- `256`-colour uses the same hex palette as `truecolor`. No separate xterm-256
  ramp was added; the brief only specifies `16`.
- `C` gained the five severity keys (additive, no rename, no removal).
  `comments.ts` still owns `severityColor` with its own hex map; wiring it to
  `C.blocking` … `C.praise` is a one-line integrator change and was left alone
  so wave 2 stays inside the file list.
- `detectBackground` defaults to `dark`; `detectColorDepth` defaults to `16` for
  an unknown or missing `TERM` (conservative floor).

## Tests

`test/theme.test.ts`, 19 new tests, 354 expect calls; suite 190 → 209.

Test names:

- `theme palettes > built-in palettes keep exactly the C keys`
- `theme palettes > every palette value is a six-digit hex colour`
- `theme palettes > mono uses foreground variants only, with no hue`
- `resolvePalette > precedence is noColor, then 16-colour, then mode`
- `resolvePalette > an unknown mode falls back to dark`
- `detectBackground > COLORFGBG wins, then TERM_BACKGROUND, then dark`
- `detectColorDepth > COLORTERM and TERM map to a depth, dumb and unknown to 16`
- `glyphs > every glyph in every set is one cell wide`
- `glyphs > the ascii fallback holds no non-ASCII characters`
- `glyphs > the two sets cover the same glyph names`
- `resolveGlyphs > dumb terminals, NO_COLOR and non-UTF-8 locales fall back to ascii`
- `applyPalette > mutates C in place, keeps its keys and is idempotent`
- `applyPalette > STATUS_COLOR follows the palette because it reads C lazily`
- `applyPalette > a palette missing a key is rejected by name`
- `contrast > contrastRatio follows the WCAG formula`
- `contrast > contrastRatio rejects a colour that is not hex`
- `contrast > every text pair reaches WCAG AA on its background`
- `contrast > added and removed differ in luminance, not only in hue`
- `contrast > severity colours are distinct and do not rely on red and green alone`

### Red 1 — the modules did not exist

```
$ bun test test/theme.test.ts
test/theme.test.ts:
# Unhandled error between tests
error: Cannot find module '../src/ui/theme-builtin' from
'/Users/afifsohaili/Projects/gitreview/.worktrees/w2-theme/test/theme.test.ts'

 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [8.00ms]
```

### Mutation checks

Removed `if (opts.noColor) return mono`:

```
(fail) resolvePalette > precedence is noColor, then 16-colour, then mode [0.38ms]
 18 pass
 1 fail
```

Set light `del` to the light `add` green (`#0a4d1c`):

```
(fail) contrast > added and removed differ in luminance, not only in hue [0.22ms]
 18 pass
 1 fail
```

Set mono `add` to `#00ff00`:

```
(fail) theme palettes > mono uses foreground variants only, with no hue [1.55ms]
 19 pass
 1 fail
```

All three restored; suite green again.

## Gates

From the worktree root, in order:

- `bun run typecheck`: clean, no output.
- `bun test`: 209 pass, 0 fail, 887 expect calls, 12 files, 1.80 s.
- `bun run test/bench/bench.ts --check`:

| benchmark | median | budget |
|---|---|---|
| parse 3.6 MB patch | 3.59 ms | 40 ms |
| rows: one file with 20 comments | 0.22 ms | 8 ms |
| row set: every file | 22.64 ms | 60 ms |
| keystroke: cached rebuild, 48k lines | 0.00 ms | 4 ms |
| rows: every file with 2 comments | 0.07 ms | 80 ms |
| maxLineWidth: every file | 0.17 ms | 20 ms |
| commentIndex: 2,000 comments | 0.08 ms | 5 ms |
| fuzzy: 1,000 paths, 3 chars | 0.42 ms | 12 ms |
| tree: every file | 0.18 ms | 10 ms |

## App wiring required (hand-off)

One block in `App`, next to the other `onMount` work in `src/app.tsx`:

```ts
import { applyPalette, glyphs, resolvePalette } from "./ui/theme"
import { detectBackground, detectColorDepth, resolveGlyphs } from "./ui/theme-detect"

onMount(() => {
  applyPalette(
    resolvePalette({
      mode: props.theme ?? detectBackground(process.env),
      noColor: props.noColor,
      colorDepth: detectColorDepth(process.env),
    }),
  )
})
```

- `props.noColor` should also be true when `NO_COLOR` is set; the CLI owns that
  mapping. `applyPalette` must run before the first frame, or the first paint
  uses `C`'s dark defaults.
- `components.tsx` still hard-codes `"▸ "` / `"▾ "`, `"●"`, `"✕"`, `"✓"`. Swap
  them for `glyphs("unicode" | "ascii")` / `resolveGlyphs(process.env)` to get
  the ASCII fallback. Not done here; `components.tsx` is out of scope.
- `comments.ts` `severityColor` can read `C.blocking` … `C.praise` to pick up
  the palette; today it has an independent hex map.
- `src/main.tsx` may pass `theme` from config; nothing in this workstream reads
  config.

## Not done

- Did not touch `src/app.tsx`, `src/ui/components.tsx`, `src/ui/overlays.tsx`,
  `src/comments.ts`, `src/main.tsx`, `src/cli.ts` or `PLAN.md`.
- Did not add a 256-colour ramp, an explicit light/dark toggle key, or a
  renderer-level background query (OSC 11). Detection is env-only and pure.
- Did not wire the glyph set into any component.
