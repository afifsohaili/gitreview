# 08 — Syntax highlighting

Status: shipped on `wave2/syntax`, awaiting integration.
Date: 2026-12-02.

## What shipped

- `src/syntax.ts`: dependency-free, regex-based tokenizer for TypeScript,
  JavaScript, JSON, CSS, Markdown, Python, Go, Rust, shell and YAML, selected by
  file extension. `highlight(text, language)` returns `Token[]` of
  `{ start, end, kind }` with `kind` limited to `keyword | string | number |
  comment | type | function | punctuation | plain`.
- The token list is a full partition of the input: every code unit belongs to
  exactly one token, including plain gaps. Concatenating the token spans
  reproduces the input byte-for-byte, including unicode, emoji, CRLF, empty
  strings and unterminated strings/comments/fences.
- `src/ui/line-runs.ts`: `composeLine(text, syntaxTokens | null, changeRuns | null,
  left, width)` merges syntax kinds with word-diff runs into
  `{ text, changed, kind }[]`. Both flags survive horizontal slicing, so the
  changed background can win over the syntax foreground at render time.
- `languageForPath` is case-insensitive and returns `plain` for unknown,
  extensionless and dotfile paths. `highlight` returns one `plain` token for an
  unknown language.
- Block constructs (block comments, template literals, Python triple-quoted
  strings, Go raw strings, Markdown fences) are consumed with `indexOf` jumps
  rather than lazy `[\s\S]*?` regexes, so worst-case input stays linear.

## Tests added — `test/syntax.test.ts`, 30 tests

`languageForPath`:

1. `detects the language from the extension`
2. `falls back to plain for unknown, extensionless and dotfiles`
3. `matches the extension case-insensitively`

`highlight token kinds`:

4. `typescript: keyword, type, number, comment and punctuation`
5. `typescript: function names and strings`
6. `javascript: function names and keywords`
7. `json: strings, literals, numbers and punctuation`
8. `css: selectors, properties, colours and units`
9. `css: comments and at-rules`
10. `markdown: headings, emphasis and inline code`
11. `python: def, calls, strings and comments`
12. `go: func, calls, types and numbers`
13. `rust: fn, let, types and numbers`
14. `shell: keywords, strings and comments`
15. `yaml: keys, numbers and comments`
16. `treats an unknown language as one plain token`

`highlight concatenation invariant`:

17. `covers every character exactly once for every language` (10 languages plus
    `plain` and `unknown`, 10 inputs: empty, unicode, CRLF, unterminated string,
    unterminated block comment, unterminated template, unterminated fence, quote
    soup, lone backslash, mixed)
18. `returns no tokens for an empty string`

`composeLine`:

19. `returns plain text when there is no syntax and no change`
20. `uses syntax kinds`
21. `marks changed runs without syntax`
22. `keeps syntax and change on the same segment`

`composeLine slicing`:

23. `matches sliceText at every window and keeps text exact` (8 windows,
    including left past end, negative left, zero width, width past end)
24. `keeps change flags and syntax kinds inside the window`
25. `returns nothing for an empty window`
26. `treats a change list shorter than the text as unchanged outside it`
27. `is deterministic across repeated calls`

`highlight performance`:

28. `tokenizes a 5,000-character line in linear time for every language`
29. `tokenizes a 5,000-line file under budget`
30. `cannot be made to backtrack on pathological input` (8 adversarial inputs
    × 11 languages: slashes, quotes, backticks, `/*` repeats, `#` repeats,
    newlines, `=` repeats)

### Red output before implementation

```text
bun test v1.3.14 (0d9b296a)

test/syntax.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/syntax' from '/Users/afifsohaili/Projects/gitreview/.worktrees/w2-syntax/test/syntax.test.ts'
-------------------------------

 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [80.00ms]
```

### Mutation checks

Removed the plain-gap token from the tokenizer (pushed gap end as `start + 1`):

```text
(fail) highlight concatenation invariant > covers every character exactly once for every language [0.29ms]
 29 pass
 1 fail
Ran 30 tests across 1 file. [183.00ms]
```

Forced `changed: false` in `composeLine`'s segment output:

```text
(fail) composeLine > marks changed runs without syntax [0.21ms]
(fail) composeLine > keeps syntax and change on the same segment [0.07ms]
(fail) composeLine slicing > keeps change flags and syntax kinds inside the window [0.06ms]
(fail) composeLine slicing > treats a change list shorter than the text as unchanged outside it [0.05ms]
 26 pass
 4 fail
Ran 30 tests across 1 file. [177.00ms]
```

Both restored; suite green.

## Gates

`bun run typecheck`: clean.

`bun test`: 220 pass, 0 fail, 1,684 `expect()` calls, 12 files, 1.91 s.
Baseline was 190 (wave 1); +30 from this workstream.

`bun run test/bench/bench.ts --check`: all nine benchmarks inside budget.

| Benchmark | Median | Budget |
|---|---:|---:|
| parse 3.6 MB patch | 3.35 ms | 40 ms |
| rows: one file with 20 comments | 0.21 ms | 8 ms |
| row set: every file | 22.16 ms | 60 ms |
| keystroke: cached rebuild, 48k lines | 0.00 ms | 4 ms |
| rows: every file with 2 comments | 0.07 ms | 80 ms |
| maxLineWidth: every file | 0.17 ms | 20 ms |
| commentIndex: 2,000 comments | 0.09 ms | 5 ms |
| fuzzy: 1,000 paths, 3 chars | 0.37 ms | 12 ms |
| tree: every file | 0.16 ms | 10 ms |

Tokenizer measurements (Bun 1.3.14, local macOS, median of 5):

| Workload | Time |
|---|---:|
| 5,000-char line, TypeScript | 0.076 ms |
| 5,000-char line, slowest language (Python) | 1.37 ms |
| 5,000-line / 303 KB TypeScript file | 56.4 ms |

No bench budget was raised; `test/bench/bench.ts` is untouched.

## Divergences

- Tokens form a complete partition, not only coloured spans. Plain gaps are
  emitted as `plain` tokens so the concatenation invariant is checkable and
  `composeLine` can index characters directly.
- Block constructs use `indexOf` state rather than regex lazy matching. The
  tokenizer is still regex-based for the per-token rules; this only avoids
  quadratic scanning on unterminated blocks.
- CSS hex colours are `number` tokens: the allowed kind list has no `colour`.
- Markdown fenced blocks are one `string` token; the code inside is not
  tokenized recursively. Same for JS template literals and their `${}` holes.
- Go/Rust raw and nested block comments are not nested; Rust `/* /* */` closes at
  the first `*/`. Approximation accepted for review rendering.
- `languageForPath` has no shebang sniffing: `Makefile`, `Dockerfile` and
  extensionless scripts render plain.
- JS keywords are the TS list minus TS-only words. Python builtin types
  (`int`, `str`, …) are `type` tokens; Go and Rust primitives likewise.
- `composeLine` allocates two `Uint8Array(text.length)` per call. That is O(n)
  time and O(n) bytes per rendered line; with ~40 visible rows it is below the
  keystroke budget. It fills the whole line even when the window is narrow,
  because the brief asks for O(n), not O(width).

## Not done

- No edits to `src/app.tsx`, `src/ui/components.tsx`, `src/ui/theme.ts` or
  `src/text.ts`. The toggle key, the theme colours and the `LineView` rewrite
  are the integrator's.
- No cache for `highlight` by line text. Per-row calls are cheap; a cache would
  need invalidation by line content and is not required by the budget.
- No languages beyond the ten listed (no HTML, SQL, Ruby, Java, C).
- No nested tokenization (Markdown code blocks, template `${}` expressions,
  embedded CSS/JS in HTML).

## Wiring for the integrator

`src/ui/components.tsx` — change imports and `LineView` only:

```tsx
// add
import type { Token, TokenKind } from "../syntax"
import { composeLine } from "./line-runs"

export function LineView(props: {
  line: DiffLine
  runs: Run[] | null
  syntax: Token[] | null
  selected: boolean
  left: number
  width: number
}) {
  const line = props.line
  const background = line.kind === "add" ? C.addBg : line.kind === "del" ? C.delBg : undefined
  const changed = line.kind === "add" ? C.addChangedBg : C.delChangedBg
  const segments = () => composeLine(line.text, props.syntax, props.runs, props.left, props.width)
  return (
    <text wrapMode="none" bg={props.selected ? C.selected : background}>
      {/* gutters unchanged */}
      <For each={segments()}>
        {(segment) => (
          <Span fg={SYNTAX_COLOR[segment.kind]} bg={segment.changed ? changed : undefined}>
            {segment.text}
          </Span>
        )}
      </For>
    </text>
  )
}
```

`SYNTAX_COLOR: Record<TokenKind, string>` belongs to workstream 07's theme. Until
07 lands, use `C.text` for every kind; the changed background still wins because
it is set on the span only when `segment.changed`. Remove the now-unused
`sliceRuns`/`sliceText` imports from `components.tsx`; `src/text.ts` stays exported
and tested.

`src/app.tsx` — one contiguous block:

```tsx
// imports, next to the theme import
import { highlight, languageForPath } from "./syntax"

// with the other signals
const [syntaxOn, setSyntaxOn] = createSignal(true)

// next to the currentFile memo
const language = createMemo(() => languageForPath(currentFile()?.path ?? ""))

// LineView call site (currently line 666), add one prop
syntax={syntaxOn() ? highlight(row.line.text, language()) : null}

// single-key block, before `if (name === "q")`
if (name === "t") {
  const next = !syntaxOn()
  setSyntaxOn(next)
  return setStatus(next ? "syntax on" : "syntax off")
}
```

No layout shift: `composeLine` emits exactly `sliceText(line.text, left, width)`
(test 23 compares all eight windows), so only colours change. Empty lines and a
zero width produce zero segments, which renders the same as the old empty slice.

`highlight` is called per visible row, not per file: ~40 calls of O(line) per
keystroke, measured 0.08 ms for a 5,000-character line. Do not tokenize the whole
file on open; that would cost 56 ms for 303 KB.
