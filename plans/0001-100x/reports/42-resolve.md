# 42 — Resolver

Status: complete, gates green, one commit on `wave9/resolve`.

## What shipped

`src/resolve.ts` (new, 339 lines), pure plus one injectable spawn, no JSX, no
filesystem access:

- `parseImports(text)` -> `{ specifier, kind }[]` with
  `kind: "import" | "require" | "dynamic" | "from" | "go" | "use"`.
  Reads TS/JS static imports (including multi-line named imports, type imports
  and relative side-effect imports), `require(...)` and dynamic
  `import(...)` with `"`, `'` or backtick quotes; Python `from x import` and
  `import x[, y as z]`; Go single imports with aliases, dot and blank imports,
  plus `import ( ... )` blocks (backticks included); Rust `use`, `pub use` and
  grouped `use x::{a, b}` trees. Matches keep source order and are deduped by
  specifier, first kind wins.
- `resolveSpecifier(specifier, fromPath, files, options?)` ->
  `{ path, reason: "exact" | "extension" | "index" | "alias" } | null`.
  Handles `./`, `../`, `.`, `..`, `@/`, `~/`, bare diff paths, extensionless
  imports, directory `/index` files and paths already in the diff. Normalises
  against `fromPath`, refuses paths that escape the repository. Aliases default
  to `{ "@": "src", "~": "src" }`; extensions, index names and aliases are
  overridable. Alias wins over extension/index when both apply. Never touches
  the filesystem.
- `importsInFile(file, files)` -> `{ specifier, kind, to }[]`. Reads only
  added and context lines (new side), skips deleted lines, dedupes by
  specifier, and resolves each specifier against the supplied diff paths.
- `editorCommand({ editor, path, line, column? })` -> `{ file, args }`.
  `code` uses `--goto path:line[:col]`; `nvim`, `vim`, `vi` and `emacs` use
  `+line[:col] path`; `hx`, `subl`, `zed` and `mate` use `path:line[:col]`;
  unknown editors get `[path]`. The editor is recognised by basename, so
  `/opt/homebrew/bin/nvim` works. Extra flags on a known editor are preserved.
- `openInEditor({ editor, path, line, column?, run? })` -> typed
  `{ ok: true, command }` or
  `{ ok: false, code: "invalid-path" | "invalid-line" | "failed", message }`.
  Validates input before spawning; the `run` seam defaults to a fire-and-forget
  `Bun.spawn` with `unref()`. Tests never spawn.
- `resolveImportsInDiff(files, options?)` -> `{ from, specifier, to }[]` for
  the whole diff, capped at `IMPORT_LINK_LIMIT` (500) or `options.limit`.

## Tests

`test/resolve.test.ts` (new, 443 lines), 51 tests, 67 assertions:

- `parseImports > reads a default import from double quotes`
- `parseImports > reads a named import across several lines`
- `parseImports > reads side-effect, type and single-quote imports`
- `parseImports > reads require with double, single and backtick quotes`
- `parseImports > reads dynamic import with whitespace`
- `parseImports > reads python from and plain imports`
- `parseImports > reads a single go import with an alias and a dot import`
- `parseImports > reads a go import block with aliases and backticks`
- `parseImports > reads rust use paths and grouped use trees`
- `parseImports > dedupes the same specifier and keeps the first kind`
- `parseImports > returns nothing for empty or import-free text`
- `resolveSpecifier > matches a specifier that already names a diff path`
- `resolveSpecifier > adds a missing TypeScript extension`
- `resolveSpecifier > tries jsx and falls through the extension list`
- `resolveSpecifier > resolves a directory to its index file`
- `resolveSpecifier > resolves an index through a trailing slash`
- `resolveSpecifier > resolves a parent-relative import`
- `resolveSpecifier > resolves the @ alias to src by default`
- `resolveSpecifier > resolves the ~ alias to src by default`
- `resolveSpecifier > takes an alias target from the options`
- `resolveSpecifier > keeps the alias reason when the alias also needs an extension`
- `resolveSpecifier > resolves an exact bare path that is already in the diff`
- `resolveSpecifier > resolves a python extensionless module in the diff`
- `resolveSpecifier > returns null for a package name outside the diff`
- `resolveSpecifier > returns null when the specifier escapes the repository`
- `resolveSpecifier > keeps unicode path segments intact`
- `resolveSpecifier > returns null for an empty specifier`
- `importsInFile > reads added and context lines on the new side`
- `importsInFile > ignores deleted lines`
- `importsInFile > dedupes repeated imports of the same specifier`
- `importsInFile > resolves a directory import to its index`
- `importsInFile > returns nothing for a file with no lines`
- `resolveImportsInDiff > links imports across files`
- `resolveImportsInDiff > caps the number of links`
- `resolveImportsInDiff > returns nothing for an empty diff`
- `editorCommand > uses --goto for code`
- `editorCommand > uses a +line:col argument for nvim`
- `editorCommand > uses a +line:col argument for vim`
- `editorCommand > uses a path:line:col argument for hx`
- `editorCommand > uses a +line:col argument for emacs`
- `editorCommand > uses a path:line:col argument for subl`
- `editorCommand > omits the column when none is given`
- `editorCommand > recognises an editor by its absolute path`
- `editorCommand > passes just the path to an unknown editor`
- `editorCommand > keeps flags that a known editor carries`
- `editorCommand > keeps unicode paths as one argument`
- `openInEditor > runs the editor command through the seam`
- `openInEditor > returns a typed failure when the editor exits non-zero`
- `openInEditor > returns a typed failure when the runner throws`
- `openInEditor > rejects a bad line without calling the runner`
- `openInEditor > rejects an empty path without calling the runner`

## Red output

Before `src/resolve.ts` existed:

```
bun test v1.3.14 (0d9b296a)

test/resolve.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/resolve' from '/Users/afifsohaili/Projects/gitreview/.worktrees/w9-resolve/test/resolve.test.ts'
-------------------------------


 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [11.00ms]
```

The first implemented pass caught a real parser bug: the Python plain-import
regex also matched the JS forms `import b from "./b"`, producing `b` as a
Python import. 8 tests went red:

```
(fail) parseImports > reads python from and plain imports
(fail) parseImports > reads a single go import with an alias and a dot import
(fail) importsInFile > reads added and context lines on the new side
(fail) importsInFile > ignores deleted lines
(fail) importsInFile > dedupes repeated imports of the same specifier
(fail) importsInFile > resolves a directory import to its index
 43 pass
 8 fail
```

Anchoring the Python form to a whole line fixed it. A second bug surfaced: the
TS side-effect regex classified Go's `import "fmt"` as a JS import, so the
dedupe kept the wrong kind. Bare side-effect imports are now left to the Go
parser.

## Mutation checks

1. Extension candidate changed from `${base}${extension}` to
   `${base}${extension}x`. 10 tests red, including
   `resolveSpecifier > adds a missing TypeScript extension`,
   `resolveSpecifier > resolves a parent-relative import`,
   `importsInFile > reads added and context lines on the new side`,
   `resolveImportsInDiff > caps the number of links`.
2. Code editor flag changed from `--goto` to `--open`. 4 tests red:
   `editorCommand > uses --goto for code`,
   `editorCommand > omits the column when none is given`,
   `editorCommand > keeps flags that a known editor carries`,
   `openInEditor > runs the editor command through the seam`.
3. New-side filter removed (`hunk.lines.map` instead of filtering `del`). 1 test
   red: `importsInFile > ignores deleted lines`.

All three restored; the suite is green again.

## Gates

- `bun run typecheck`: clean.
- `bun test`: 1379 pass, 0 fail, 6623 assertions, 47 files.
- `bun run test/bench/bench.ts --check`: all inside budget.
  - parse 3.6 MB patch: 3.68 ms / 40 ms
  - rows: one file with 20 comments: 0.19 ms / 8 ms
  - row set: every file: 22.01 ms / 60 ms
  - keystroke: cached rebuild, 48k lines: 0.00 ms / 4 ms
  - rows: every file with 2 comments: 0.08 ms / 80 ms
  - maxLineWidth: every file: 0.16 ms / 20 ms
  - commentIndex: 2,000 comments: 0.08 ms / 5 ms
  - fuzzy: 1,000 paths, 3 chars: 0.37 ms / 12 ms
  - tree: every file: 0.17 ms / 10 ms

## Divergences

- `parseImports` returns `{ specifier, kind }` but dedupes by specifier, first
  kind wins. The brief only required dedupe for `importsInFile`; doing it at
  parse time keeps `importsInFile` and `resolveImportsInDiff` simple. A file
  that both requires and imports the same specifier reports the first form.
- A bare side-effect import (`import "react"`) is skipped by the TS parser so
  Go's `import "fmt"` can keep `kind: "go"`. Relative side-effect imports
  (`import "./side"`) stay `kind: "import"`. Parsing is language-agnostic, so
  this is the only way to disambiguate without a language hint.
- `importsInFile(file, files)` treats the second argument as the list of diff
  paths and returns `{ specifier, kind, to }`, not bare imports. `to` is the
  resolved path or `null`. `resolveImportsInDiff` maps the non-null hits to
  `{ from, specifier, to }`.
- `@/` and `~/` both default to `src/`. `options.aliases` replaces both
  defaults wholesale; it does not merge with them.
- `reason` is `alias` whenever an alias prefix was used, even if the target
  also needed an extension or an index file. Without that, the caller cannot
  tell an alias hit from a plain relative hit.
- Extensions are a fixed list (`.ts .tsx .js .jsx .mjs .cjs .mts .cts .py .go
  .rs`) and index names a fixed list; both are overridable. `.js` imports that
  actually live in `.ts` files are not rewritten.
- Rust `use` returns the path before a `{`, so `use std::{fmt, io}` yields
  `std`. `crate::` and `super::` are parsed literally and do not resolve; the
  resolver only knows repo-relative, `./`, `../`, `@/` and `~/` paths.
- Python relative imports use dots (`.pkg`), not `./`; they are parsed but the
  resolver returns `null` for them. `from . import x` yields `.`, also null.
- `editorCommand` recognises editors by basename. Known editors keep extra
  flags (`code --wait`); unknown editors get exactly `[path]`, per the brief,
  so an unknown editor's flags are dropped.
- `openInEditor`'s default runner resolves as soon as the process spawns and
  calls `unref()`. A non-zero exit from a GUI editor after detach is not
  observed. A missing executable comes back as `code: 127` and is reported as a
  typed `failed`.
- The cap is 500 links by default. `options.limit` may lower or raise it;
  `limit: 0` returns no links.

## App wiring (integrator)

The `g` prefix block already exists at `src/app.tsx:1633`. Add two arms there;
`currentLine()` (line 913) and `allFiles()` are already defined.

1. Import the module near the other `src/` imports:
   ```ts
   import { openInEditor, parseImports, resolveSpecifier } from "./resolve"
   ```
2. `g d` jumps to the imported file when it is in the diff:
   ```ts
   const jumpImport = () => {
     const line = currentLine()
     if (!line) return setStatus("cursor is not on a source line")
     const paths = allFiles().map((file) => file.path)
     for (const entry of parseImports(line.text)) {
       const target = resolveSpecifier(entry.specifier, currentPath(), paths)
       if (target === null) continue
       if (!files().some((file) => file.path === target.path)) setPathFilter("")
       if (hideReviewed()) setHideReviewed(false)
       if (noise()) setNoise(false)
       selectFile(target.path)
       return setStatus(`import → ${target.path}`)
     }
     return setStatus("no import here resolves inside the diff")
   }
   ```
   Add `if (name === "d") { setPending(""); return jumpImport() }` inside the
   `pending() === "g"` block. The existing `gg` arm stays.
3. `g e` opens the current line in `$EDITOR`:
   ```ts
   const openEditor = async () => {
     const line = currentLine()
     if (!line) return setStatus("cursor is not on a source line")
     if (line.newNo === null) return setStatus("deleted line — open the file at a new-side line")
     const result = await openInEditor({
       editor: process.env.VISUAL ?? process.env.EDITOR ?? "vi",
       path: currentPath(),
       line: line.newNo,
     })
     setStatus(result.ok ? `opened ${currentPath()}:${line.newNo}` : result.message)
   }
   ```
   Add `if (name === "e") { setPending(""); void openEditor(); return }`.
4. `src/ui/keymap.ts` is shared and outside this workstream. Add `g d` /
   `g e` to the help table or footer by hand if the wave's app owner wants them
   visible; the handler above works without a keymap entry because `g` is
   dispatched before the keymap lookup.
5. The TUI does not suspend while a terminal editor runs. `openInEditor` only
   spawns and returns; if `$EDITOR` is `nvim` or `vim`, the integrator should
   stop rendering or let the editor take the terminal, then repaint on return.

## Deliberately not done

- No `src/app.tsx`, `src/ui/*` or `src/config.ts` change. `$EDITOR` is read by
  the wiring, not stored in config.
- No filesystem existence check. Resolution is limited to the diff path list,
  so an import outside the diff never resolves; `g e` is the fallback for those.
- No tsconfig-paths, `go.mod`, `Cargo.toml`, `package.json` or Python package
  root parsing. Aliases are explicit options with two defaults.
- No comment stripping before parsing; an `import` inside a `//` or `#` comment
  can be reported.
- No Rust `crate::` / `super::` resolution and no Python dot-relative
  resolution.
- No Windows path handling beyond normalising `\` to `/`.
