# 33 — Binary/image diff

Status: complete, gates green, one commit on `wave7/binary`.

## What shipped

`src/binary.ts` (new, 447 lines), pure, no JSX, no new dependency:

- `detectKind(path, bytes?)` returns `image | pdf | archive | font | audio | video | executable | data | unknown`. Magic bytes are checked first (PNG, JPEG, GIF, WebP, BMP, PDF, ZIP, gzip, wOFF/wOF2, ID3 and MPEG frame sync, MP4 `ftyp`, ELF, all four Mach-O magics plus fat, PE `MZ`); the extension is the fallback. Unrecognised bytes with a NUL are `data`; everything else is `unknown`.
- `imageSize(bytes, kind)` reads dimensions without a dependency: PNG IHDR, GIF logical screen, JPEG SOF scan (skips APP/DQT/DHT segments, stops at SOS), WebP VP8 lossy, VP8L lossless and VP8X canvas, and BMP DIB (folds a top-down negative height). Bounds-checked: every truncated header returns `null`, never throws.
- `describeBinary({ path, before?, after? })` returns `{ kind, beforeBytes, afterBytes, delta, hashBefore, hashAfter, dimensionsBefore, dimensionsAfter, summary }`. Hashes are the first 12 hex chars of sha256; a missing side hashes to `null`, an empty present side hashes to the empty-string digest. `delta = afterBytes - beforeBytes`.
- `summary` names the concrete format and both sizes: `PNG 1200×800 → 1240×800, 1.0 KB → 13.4 KB (+12.4 KB)`. Added and removed files use `added` / `removed`; a missing pair is `<label> no content`.
- `binaryNote(description)` is the one-line footer/status form: `PNG 1200×800 → 1240×800, +12.4 KB`. Unchanged dimensions collapse to one pair; a non-image drops dimensions (`ZIP -1.0 KB`); no known side yields just the label (`PNG`).
- `isProbablyBinary(bytes)` reports a NUL byte in the first 8 KB.
- Every function reads a `Uint8Array` without mutating it. No file I/O happens in this module.

## Tests

`test/binary.test.ts` (new, 417 lines), 62 tests, 110 assertions:

- `detectKind magic bytes > reads <png|jpeg|gif|webp|bmp|pdf|zip|gzip|woff|woff2|mp3|mp4|elf|mach-o 64 little|mach-o 64 big|mach-o fat|pe> from the magic bytes`
- `detectKind magic bytes > prefers the magic bytes over a misleading extension`
- `detectKind extension fallback > reads <hero.PNG|hero.jpeg|logo.webp|manual.pdf|release.zip|bundle.tgz|icons.woff2|track.mp3|clip.mp4|tool.elf|app.exe|lib.dylib|store.sqlite> from the extension`
- `detectKind extension fallback > returns unknown for a text path with no bytes`
- `detectKind extension fallback > falls back to the extension when the magic bytes are truncated`
- `detectKind extension fallback > returns data for binary bytes with no known signature`
- `detectKind extension fallback > returns unknown for empty input and an empty path`
- `imageSize > reads the PNG IHDR`
- `imageSize > reads the GIF logical screen`
- `imageSize > reads a JPEG SOF segment`
- `imageSize > reads a lossy WebP VP8 key frame`
- `imageSize > reads a lossless WebP VP8L header`
- `imageSize > reads an extended WebP VP8X canvas`
- `imageSize > reads a BMP DIB header and folds a top-down height`
- `imageSize > returns null for a non-image kind`
- `imageSize > returns null for truncated headers instead of throwing`
- `imageSize > does not mutate the header it reads`
- `describeBinary > describes an added image with dimensions and a hash`
- `describeBinary > describes a deleted image`
- `describeBinary > signs the delta for growth, shrink and no change`
- `describeBinary > hashes both sides with a stable short sha256 prefix`
- `describeBinary > hashes empty bytes and reports an empty pair`
- `describeBinary > describes a missing pair without hashes`
- `describeBinary > uses singular units for one byte`
- `describeBinary > summarises a resized PNG with both sizes`
- `describeBinary > names the concrete format for non-image binaries`
- `describeBinary > does not mutate either side`
- `binaryNote > writes one status line for a resized image`
- `binaryNote > collapses unchanged dimensions`
- `binaryNote > omits dimensions for a non-image and omits the delta when nothing is known`
- `isProbablyBinary > finds a NUL in the first eight kilobytes`
- `isProbablyBinary > ignores a NUL past the first eight kilobytes`
- `isProbablyBinary > treats text and empty input as text`
- `isProbablyBinary > does not mutate the buffer`

## Red output (before implementation)

```
bun test v1.3.14 (0d9b296a)

test/binary.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/binary' from '/Users/afifsohaili/Projects/gitreview/.worktrees/w7-binary/test/binary.test.ts'
-------------------------------


 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [79.00ms]
```

The first implemented pass ran 60 tests with 58 passing. The two failures were mine, not the product's: one fixture path (`bin/tool`) had no extension, and the summary omitted the comma after dimensions. Both were corrected before the final run.

## Mutation check

Changed `delta = afterBytes - beforeBytes` to `beforeBytes - afterBytes` in `describeBinary`. 9 tests went red, including:

```
Expected: "ZIP -1.0 KB"
Received: "ZIP +1.0 KB"
(fail) binaryNote > omits dimensions for a non-image and omits the delta when nothing is known
```

Restored the line; the suite is green again.

## Gates

- `bun run typecheck`: clean.
- `bun test`: 1046 pass, 0 fail, 4889 assertions, 37 files.
- `bun run test/bench/bench.ts --check`: all inside budget.
  - parse 3.6 MB patch: 3.87 ms / 40 ms
  - row set, every file: 22.23 ms / 60 ms
  - keystroke, cached rebuild: 0.00 ms / 4 ms
  - fuzzy 1,000 paths: 0.38 ms / 12 ms

## Divergences

- `BinaryDescription` keeps the exact shape from the brief and carries no bytes, so `binaryNote` reads the label from the first token of `summary`. Both strings are produced in one module; if the summary shape changes, the note changes with it.
- Hash prefix is 12 hex chars (git short hashes are 7). Chosen to make collisions unlikely in a review header.
- `.svg` is classified `image` by extension even though it is text. `.bin`, `.dat`, `.db`, `.sqlite`, `.wasm` are `data`, not `executable`.
- `imageSize` returns `null` for a zero width or height.
- No file reading, no caching, no UI. `describeBinary` is called by the app owner with bytes they read.

## App wiring (integrator)

1. Tracked binary files have no bytes in the parsed diff. On selecting a binary file, read both sides: `after` from the working tree (`fs.readFile(path.join(cwd, file.path))`, skip on delete) and `before` from the base (`git show <base>:<oldPath>`, binary-safe buffer). Then `describeBinary({ path: file.path, before, after })`.
2. The header in `src/app.tsx` around line 1622 renders `STATUS_MARK` as `B` and no detail. Append `binaryNote(description)` there, e.g. `· PNG 1200×800 → 1240×800, +12.4 KB`.
3. `TreeFileView` in `src/ui/components.tsx` shows `+0 -0` for binary files. Pass the note (or the description) as a prop from the app owner rather than reading files in the row.
4. Cache the description per `path + base + head`; do not read blobs per keystroke.
5. `loadUntracked` in `src/git.ts` drops every untracked binary file at line 126. To describe those, the loader must return the file with `binary: true` instead of skipping, and let the app read the after-side bytes. `isProbablyBinary` is the gate for that read.
6. Do not edit `src/patch.ts`: the parser already marks binary files; the bytes are the missing part.
