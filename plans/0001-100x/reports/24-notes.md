# 24 — Author notes

Status: done, gates green, one commit on `wave5/notes`.
Commit: `feat(review): read the author's notes before the diff`
Files: `src/review/notes.ts` (new), `test/notes.test.ts` (new), this report.

## What shipped

| Export | Contract |
|---|---|
| `NOTE_PATH` | `.gitreview/notes.md` |
| `parseNotes(markdown, options?)` | Reads `# Overview`, `## path` sections, `- path: note` bullets. CRLF, blank lines and unknown prose tolerated. Duplicate paths append in file order. `onWarning` reports a bad heading. |
| `notesFor(notes, path)` | Merged text for one file: exact note, then directory prefixes longest-first, then overview. `""` when nothing matches. |
| `notesPrompt(notes, opts?)` | Deterministic markdown block. Overview first, then paths sorted by code unit. `opts.paths` keeps only notes that touch the diff; `opts.limit` defaults to 4000. `""` when empty. |
| `readNotesFile(file)` | `{ notes, warnings }`. Missing file is `{ notes: [], warnings: [] }`; unreadable is one warning; a bad heading is one warning and the rest still parse. |
| `mergeNotes(a, b)` | Repo notes plus a PR body, second wins on the same path, new paths appended, inputs untouched. |
| `NOTES_PROMPT_LIMIT` | 4000. |

## Decisions and divergences

- `notesFor` returns the merged text of every applicable scope, not only the nearest one. The brief's "merged note ... nearest match first" reads both ways; merging exact + directory + general is the useful one, and precedence is provable in a test.
- Duplicates inside one document append (`first\nsecond`). `mergeNotes` replaces on the same path. Both are stated in the brief and tested separately.
- A heading is a path when it has a slash, or a dotted root file (`README.md`). A bare word such as `## Background` stays prose. A root directory note must end with `/` (`## src/`); a root file without an extension (`## Makefile`) is not recognised. No diff in this repo has that shape, and loosening it makes `## Security` a file.
- A single-segment bullet path must be dotted too, so `- Note: this is prose` stays prose under the current section.
- Malformed heading means an empty heading, or a path-shaped heading that is absolute (`/etc/passwd`), home-relative (`~/x`) or escapes (`../x`). It warns with the line number. A non-path prose heading is skipped silently, as the brief asks.
- A path bullet flushes the open section first, so a bullet keeps its position relative to the heading prose around it.
- `notesPrompt` caps by UTF-16 code unit with a surrogate guard, appends `(notes truncated)`, and prefers the last newline within 200 characters so it does not cut a heading in half.
- `mergeNotes` ignores an empty second note instead of erasing the first.

## Tests (27, all new)

`parseNotes` (10): overview + heading + bullet order; CRLF and prose; duplicate path merge; bullet plus heading merge; path with spaces; unicode path and prose; heading subtitle; prose bullet and colon line; malformed headings with warnings and kept notes; empty input.

`notesFor` (4): exact then directory then general; file fallback through directories; shared name prefix is not a match; empty result.

`notesPrompt` (6): empty block; overview first and sorted files; deterministic across repeats and shuffles; diff-path filtering; 4000-character cap; oversized general note with unicode.

`readNotesFile` (3): missing file; unreadable directory path; malformed heading keeps the good notes and names line 3.

`mergeNotes` (3): second wins and order; inputs untouched; empty second list.

`NOTE_PATH` (1): `.gitreview/notes.md`.

## Red output (before implementation)

```
$ bun test test/notes.test.ts
bun test v1.3.14 (0d9b296a)

test/notes.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/review/notes' from '/Users/afifsohaili/Projects/gitreview/.worktrees/w5-notes/test/notes.test.ts'
-------------------------------


 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [12.00ms]
```

An intermediate run after the first implementation failed 3 ordering tests because bullets were pushed before the open section flushed:

```
(fail) parseNotes > reads an overview, a path heading and a path bullet in file order
(fail) parseNotes > keeps a path with spaces and a bullet with a space in its path
(fail) parseNotes > keeps unicode paths and unicode prose
 24 pass
 3 fail
Ran 27 tests across 1 file.
```

Fixed by flushing the current section before a path bullet, and by clearing the section on a malformed or unknown heading.

## Mutation check

Replaced the exact-path filter in `notesFor` with a path that never matches. `notesFor > puts the exact note first, then the nearest directory, then general` went red (26 pass, 1 fail). Restored, 27 pass.

## Gates

- `bun run typecheck`: `tsc --noEmit`, exit 0, no output.
- `bun test`: 645 pass, 0 fail, 3368 `expect()` calls, 27 files, 4.47 s. Baseline 618 plus these 27.
- `bun run test/bench/bench.ts --check`: all 9 inside budget. `parse 3.6 MB patch` 4.61/40 ms, `row set: every file` 23.16/60 ms, `keystroke: cached rebuild, 48k lines` 0.00/4 ms. No budget raised.

## App wiring (integrator, by hand)

1. At startup, from the repo root: `const { notes, warnings } = readNotesFile(NOTE_PATH)`. Feed `warnings` to the existing warning line, if any.
2. PR mode: `const merged = mergeNotes(notes, parseNotes(pullRequestBody))`.
3. Header: show `notesFor(merged, currentFile.path)` when non-empty; this already includes the overview, so do not print it twice.
4. Prompt: append `notesPrompt(merged, { paths: diff.files.map((file) => file.path) })` as its own block after `buildPrompt`, separated by a blank line. Do not edit `buildPrompt`.
5. If the repo should ship notes, create `.gitreview/notes.md` separately. This workstream did not create one because the file list is exclusive.

## Deliberately not done

- No JSX, no `src/app.tsx` edit, no new key binding, no overlay.
- No `.gitreview/notes.md` in the repo.
- No caching of the notes file; the app reads it once at startup.
- No GitHub PR body fetch; `mergeNotes` accepts the body whichever source supplies it.

## Unverified

- The 4000 cap is measured in UTF-16 code units, not grapheme clusters. A long run of combining marks counts per code point, not per visible glyph.
- Root files without an extension cannot be named by a heading; named above as a limitation.
