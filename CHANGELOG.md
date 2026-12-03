# Changelog

All notable changes to this project. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-03

First public release.

### Review

- Branch diff in a terminal, one file at a time, with a tree of changed paths.
- Line and range comments with severity and category, suggested replacements,
  re-anchoring after edits, duplicate merge, apply-to-all occurrences.
- Review budget (LOC, elapsed, LOC/hour), repo checklist, guided playlist,
  focus-on-one-hunk mode, risk ranking, missing-test detection, author notes,
  analytics history.
- Search inside the diff, go-to-file picker, path filter, marks, jumplist,
  macros, counts (`5j`), visual selection, quickfix list, outline.
- Commit-by-commit review, file history, blame gutter, import resolver, ticket
  links.

### Reading

- Syntax highlighting for ten languages, word- and character-level diff runs,
  moved-line markers, side-by-side view, wrapping, visible whitespace,
  ignore-whitespace, fold long unchanged runs.
- Dark, light, mono, 16-colour and colourblind-safe palettes; `NO_COLOR`;
  ASCII glyph fallback.

### Delivery

- Local opencode session picker, queued prompt delivery with typed errors and a
  no-double-post retry policy.
- GitHub PR and GitLab MR modes, markdown/JSON/GitHub export, OSC52 clipboard,
  stdin diff input.
- Disk diff cache, streaming reload, atomic state with migration.

### Safety

- Control-sequence stripping, path sanitisation, secret redaction before a
  prompt is sent.

### Packaging

- Compiled binary, zsh/bash/fish completion, man page, CI gate.

[0.1.0]: https://github.com/afifsohaili/gitreview/releases/tag/v0.1.0
