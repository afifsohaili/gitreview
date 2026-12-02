# 48 — Safety

Status: complete, gates green, one commit on `wave10/safety`.

## What shipped

`src/safety.ts` (new, 355 lines), pure, no JSX, no dependency, no clock or
randomness:

- `stripControl(text, { keepTab = true, keepNewline = true }) -> string`.
  - C0, DEL, C1 and lone `ESC` removed.
  - CSI (`ESC [`, 8-bit `0x9B`) ended by its final byte `0x40..0x7E`.
  - OSC (`ESC ]`, 8-bit `0x9D`) ended by `BEL` or ST, so OSC 8 keeps the link
    label and OSC 52 drops the clipboard payload.
  - DCS, APC, PM, SOS (`ESC P`, `ESC _`, `ESC ^`, `ESC X`, 8-bit forms) ended by
    `BEL` or ST.
  - Two-byte and nF escapes (intermediates `0x20..0x2F`, final `0x30..0x7E`).
  - Iterates code points, so surrogate pairs and combining marks survive.
  - Result length never exceeds input length.
- `sanitizePath(path) -> { ok, path, reason }`. Rejects empty, NUL, control
  characters, POSIX/Windows/UNC/scheme-absolute paths, home paths, and any `..`
  segment. Never rewrites; a rejected path comes back unchanged.
- `redactSecrets(text) -> { text, findings }`, `findings: { kind, index, length }[]`
  - `openai` `sk-…` (16+), `github` `gh[pousr]_…` (20+), `slack` `xox[baprs]-…`,
    `aws` `AKIA…`, `google` `AIza…`.
  - `private-key` from `-----BEGIN … PRIVATE KEY-----` to its `END`, or to the
    end of the text when unterminated.
  - `bearer` token after `Bearer`, label kept.
  - `password` / `token` / `secret` after `label=`, `label:` or `label: `;
    `pwd`, `api_key`, `apikey`, `access_key`, `client_secret` included.
  - `blob` for quoted 32+ character hex, base64 with `+/=`, or mixed case plus a
    digit.
  - Indexes point at the secret span in the original text, ascending. Overlaps
    resolve to the earliest, longest match.
  - Replacement is `***` (`*`/`**` for a 1–2 character value), so output length
    never exceeds input length.
- `safePrompt(text) -> { text, redacted }` = `stripControl` then `redactSecrets`.
- `safeQuote(text, limit = 300) -> string`. Tab/newline runs become one space,
  escapes stripped, secrets redacted, trimmed, capped on code points with `…`.
- `isProbablySecretFile(path) -> boolean`. `.env*`, `*.env`, `.envrc`, `.npmrc`,
  `.netrc`, `.pgpass`, `.htpasswd`, `credentials*`, `secrets.*`, `id_rsa` and
  peers (not `.pub`), `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.jks`, `*.keystore`,
  `*.kdbx`, `*.p8`.

## Tests

`test/safety.test.ts` (new, 567 lines), 76 tests, 285 assertions:

- `stripControl > removes SGR colour codes`
- `stripControl > removes cursor and screen control sequences`
- `stripControl > keeps the label of an OSC 8 hyperlink`
- `stripControl > removes an OSC 52 clipboard payload`
- `stripControl > removes an OSC window title`
- `stripControl > removes DCS, APC, PM and SOS strings`
- `stripControl > removes two-byte escapes`
- `stripControl > removes C0 controls, DEL and C1 controls`
- `stripControl > removes the 8-bit CSI introducer and its sequence`
- `stripControl > strips nested sequences`
- `stripControl > drops only the introducer of an unterminated CSI`
- `stripControl > drops the remainder of an unterminated OSC`
- `stripControl > removes a lone escape`
- `stripControl > preserves ordinary unicode`
- `stripControl > does not split surrogate pairs`
- `stripControl > keeps tab and newline by default`
- `stripControl > drops tab when keepTab is false`
- `stripControl > drops newline when keepNewline is false`
- `stripControl > drops both controls when both options are false`
- `stripControl > drops carriage return even when newline is kept`
- `stripControl > leaves plain diff text unchanged`
- `stripControl > is deterministic`
- `stripControl > never returns more characters than it received`
- `stripControl > handles empty input`
- `sanitizePath > accepts ordinary repository paths`
- `sanitizePath > rejects hostile paths with a reason`
- `sanitizePath > does not grow the path`
- `redactSecrets > redacts an OpenAI key`
- `redactSecrets > does not redact a short sk- token`
- `redactSecrets > redacts every GitHub token prefix`
- `redactSecrets > does not redact a short GitHub token`
- `redactSecrets > redacts every Slack token prefix`
- `redactSecrets > does not redact an unknown Slack prefix or a short value`
- `redactSecrets > redacts an AWS access key id`
- `redactSecrets > does not redact a short or ASIA-prefixed id`
- `redactSecrets > redacts a Google API key`
- `redactSecrets > does not redact a short Google key`
- `redactSecrets > redacts a private key block`
- `redactSecrets > redacts an unterminated private key block to the end`
- `redactSecrets > does not redact a public key block`
- `redactSecrets > redacts only the bearer token`
- `redactSecrets > does not redact a short bearer value`
- `redactSecrets > redacts a password assignment, keeping the label and quotes`
- `redactSecrets > redacts a bare password assignment`
- `redactSecrets > redacts a token assignment`
- `redactSecrets > redacts a secret assignment`
- `redactSecrets > does not redact labels without a value`
- `redactSecrets > does not redact a word containing the label`
- `redactSecrets > redacts a quoted hex blob`
- `redactSecrets > redacts a quoted base64 blob`
- `redactSecrets > does not redact a short blob, a kebab name or a lowercase word`
- `redactSecrets > finds multiple secrets in stable index order`
- `redactSecrets > keeps the outer match when secrets nest`
- `redactSecrets > never alters non-secret text`
- `redactSecrets > never returns more characters than it received`
- `redactSecrets > is deterministic`
- `redactSecrets > returns the input untouched when there is nothing to redact`
- `safePrompt > strips escapes and redacts secrets in one pass`
- `safePrompt > reports no redaction for clean text`
- `safePrompt > preserves unicode and indentation`
- `safePrompt > is idempotent`
- `safePrompt > sanitizes a review prompt built from hostile comments`
- `safePrompt > never returns more characters than it received`
- `safeQuote > strips colour from a diff line`
- `safeQuote > flattens tabs and newlines to single spaces`
- `safeQuote > redacts a secret on the quoted line`
- `safeQuote > returns one line with no control characters`
- `safeQuote > caps the quote at the default limit`
- `safeQuote > caps the quote at a custom limit`
- `safeQuote > truncates on code points, not code units`
- `safeQuote > handles empty input`
- `safeQuote > never returns more characters than it received`
- `isProbablySecretFile > flags likely secret files`
- `isProbablySecretFile > leaves ordinary source files alone`
- `isProbablySecretFile > is case-insensitive`
- `isProbablySecretFile > handles empty and directory-like input`

## Red output

Before `src/safety.ts` existed:

```
bun test v1.3.14 (0d9b296a)

test/safety.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/safety' from '/Users/afifsohaili/Projects/gitreview/.worktrees/w10-safety/test/safety.test.ts'
-------------------------------


 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [75.00ms]
```

First green run: 75 pass, 0 fail, 279 expect calls. The boundary test added
afterwards makes it 76 / 285.

## Mutation checks

1. OSC branch reduced to introducer-only (`if (next === "]") return start + 2`).
   5 tests red: `stripControl > keeps the label of an OSC 8 hyperlink`,
   `removes an OSC 52 clipboard payload`, `removes an OSC window title`,
   `strips nested sequences`, `drops the remainder of an unterminated OSC`.
2. Blob `accept: looksLikeBlob` removed. 1 test red:
   `redactSecrets > does not redact a short blob, a kebab name or a lowercase word`.

Both restored; the file is green again and byte-identical to the pre-mutation
copy.

## Gates

- `bun run typecheck`: clean, exit 0.
- `bun test`: 1631 pass, 0 fail, 7253 assertions, 52 files. Baseline 1555.
- `bun run test/bench/bench.ts --check`: all inside budget.
  - parse 3.6 MB patch: 3.99 ms / 40 ms
  - rows: one file with 20 comments: 0.23 ms / 8 ms
  - row set: every file: 22.68 ms / 60 ms
  - keystroke: cached rebuild, 48k lines: 0.00 ms / 4 ms
  - rows: every file with 2 comments: 0.07 ms / 80 ms
  - maxLineWidth: every file: 0.16 ms / 20 ms
  - commentIndex: 2,000 comments: 0.08 ms / 5 ms
  - fuzzy: 1,000 paths, 3 chars: 0.39 ms / 12 ms
  - tree: every file: 0.16 ms / 10 ms

## Divergences

- Unterminated sequences differ by class. CSI has a one-byte terminator that
  cannot contain a newline, so an unterminated CSI loses only its introducer and
  keeps the digits as text (`"a\x1b[31"` -> `"a31"`). OSC, DCS and APC can carry
  arbitrary bytes including newlines, so an unterminated one consumes the rest.
- `keepNewline` keeps `\n` only. `\r` is always dropped, so CRLF becomes LF.
  That is deliberate: carriage return can overwrite a line in a terminal.
- Redaction is `***`, not `[REDACTED:kind]`, because the brief caps the output at
  the input length and a labelled placeholder grows a short value. The kind is
  available in `findings` for the UI.
- `findings` index and length cover the secret span, not the labelled match.
  `password=`, quotes and `Bearer` stay in the text; only the value is starred.
- A `private-key` block wins every overlap, so a `password=` inside its body is
  redacted but not reported as its own finding.
- The blob rule needs evidence: all hex, base64 punctuation, or mixed case plus
  a digit. A quoted lowercase-only base64 token is not caught, and a quoted
  kebab identifier is not caught. This is the price of not flagging every long
  quoted string.
- `sanitizePath` rejects any single letter followed by `:` (so a POSIX file
  named `a:b` is refused) and rejects net-neutral `a/b/../c`. It never
  normalizes; `.` segments are left as-is.
- `safeQuote` returns a string, not `{ text, redacted }`, because it is called
  where `Comment.quote` is built. Callers that need the flag can run
  `redactSecrets` on the same line.
- `safePrompt` is text-idempotent but not findings-idempotent: a second pass
  sees `***` as a token value and reports `redacted: true` again. Gate on the
  first pass.
- `isProbablySecretFile` matches names only, never file contents, and flags any
  basename containing `credential`.

## App wiring (integrator)

`src/safety.ts` is not wired anywhere; the brief forbids edits to
`src/comments.ts`, `src/patch.ts` and `src/app.tsx`.

1. Sanitize on load. In `src/app.tsx` `reload` (line ~1294),
   `const { files: next, note } = await loadDiff(props.options)`.
   - Strip escapes from every line before `setAllFiles(next)`:
     `text: stripControl(line.text, { keepTab: true, keepNewline: false })`,
     and the same for `hunk.header`. Lines are already split, so newline must
     not be kept.
   - Filter paths that fail `sanitizePath(file.path).ok` and append
     `… N unsafe path(s) skipped` to `note`. Downstream git spawns use
     `file.path` (`blameRange` at line 501, history, resolve), so an unsafe path
     must not reach them. If dropping a file is unacceptable, replace the path
     with a placeholder and disable those actions for that file.
   - Best place is `loadDiff` in `src/git.ts:170` so cache, export and streaming
     consumers get the same text; that file belongs to another workstream.
2. Quote a comment line. At `src/app.tsx:1222`, `quote: target.line.text` ->
   `quote: safeQuote(target.line.text)`. Also guard `path: file.path` with
   `sanitizePath`.
3. Redact the prompt. At `src/app.tsx:1246`,
   `const prompt = buildPrompt(list, …)` -> wrap: `const safe = safePrompt(...)`
   and pass `safe.text`. `checklistText`, `notesText` and `gapText` join the
   same payload at line ~1261, so redact once on
   `blocks.join("\n\n")` before `sendPrompt`. When `safe.redacted` is true, set
   the status to `secrets redacted from prompt`.
4. Optional: badge a file when `isProbablySecretFile(file.path)` in the tree or
   header, e.g. `⚠`. No UI file is owned by this workstream.
5. Footer/help: no new key.

## Deliberately not done

- No `src/app.tsx`, `src/comments.ts`, `src/patch.ts`, `src/git.ts` or `src/ui/*`
  change.
- No bidi or zero-width stripping: the brief says never mangle ordinary unicode,
  and those code points are not terminal escapes.
- No entropy scanner for unquoted blobs: it would flag commit SHAs and hashes.
- No `Authorization: Basic` decoding, no high-entropy word detection, no secret
  source lookup.
- No path normalization, no case folding, no filesystem stat: reject, do not
  rewrite.
- No bench entry; the module is not on a keystroke path.
