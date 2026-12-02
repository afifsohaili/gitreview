import { describe, expect, it } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {
  NOTE_PATH,
  mergeNotes,
  notesFor,
  notesPrompt,
  parseNotes,
  readNotesFile,
  type Note,
  type NotesWarning,
} from "../src/review/notes"

const note = (over: Partial<Note> = {}): Note => ({ path: null, text: "context", ...over })

describe("parseNotes", () => {
  it("reads an overview, a path heading and a path bullet in file order", () => {
    const notes = parseNotes(`# Overview
This branch moves the parser.

## src/review/notes.ts
Start with the header parser.

- src/a.ts: one line note
`)
    expect(notes).toEqual([
      { path: null, text: "This branch moves the parser." },
      { path: "src/review/notes.ts", text: "Start with the header parser." },
      { path: "src/a.ts", text: "one line note" },
    ])
  })

  it("reads CRLF, blank lines and prose without inventing notes", () => {
    const notes = parseNotes(
      "# Notes from the author\r\n\r\nThis paragraph is not under a heading.\r\n\r\n## src/a.ts\r\nfirst line\r\n\r\nsecond line\r\n\r\n## Unknown section\r\ntext that goes nowhere\r\n",
    )
    expect(notes).toEqual([{ path: "src/a.ts", text: "first line\n\nsecond line" }])
  })

  it("merges a duplicate path in the order the lines appear", () => {
    const notes = parseNotes(`## src/a.ts
first

## src/b.ts
b

## src/a.ts
second
`)
    expect(notes).toEqual([
      { path: "src/a.ts", text: "first\nsecond" },
      { path: "src/b.ts", text: "b" },
    ])
  })

  it("merges a bullet and a heading for the same path", () => {
    expect(
      parseNotes(`- src/a.ts: bullet
## src/a.ts
heading
`),
    ).toEqual([{ path: "src/a.ts", text: "bullet\nheading" }])
  })

  it("keeps a path with spaces and a bullet with a space in its path", () => {
    expect(
      parseNotes(`## docs/my notes.md
the doc

- docs/other notes.md: read this
`),
    ).toEqual([
      { path: "docs/my notes.md", text: "the doc" },
      { path: "docs/other notes.md", text: "read this" },
    ])
  })

  it("keeps unicode paths and unicode prose", () => {
    expect(
      parseNotes(`## src/naïve/文件.ts
the 文件 parses 入力

- src/café.ts: naïve
`),
    ).toEqual([
      { path: "src/naïve/文件.ts", text: "the 文件 parses 入力" },
      { path: "src/café.ts", text: "naïve" },
    ])
  })

  it("splits a heading subtitle into the first line of the note", () => {
    expect(parseNotes("## src/a.ts: start at the end\nbody\n")).toEqual([
      { path: "src/a.ts", text: "start at the end\nbody" },
    ])
  })

  it("leaves a prose bullet and a colon in prose under its section", () => {
    expect(
      parseNotes(`## src/a.ts
- keep the order
Note: this is prose, not a path
`),
    ).toEqual([{ path: "src/a.ts", text: "- keep the order\nNote: this is prose, not a path" }])
  })

  it("skips a malformed heading with a warning and keeps the good notes", () => {
    const warnings: NotesWarning[] = []
    const notes = parseNotes(
      `## src/good.ts
kept
## ../outside.ts
escaped
## /etc/passwd
absolute
##
- src/also.ts: also kept
`,
      { onWarning: (warning) => warnings.push(warning) },
    )
    expect(notes).toEqual([
      { path: "src/good.ts", text: "kept" },
      { path: "src/also.ts", text: "also kept" },
    ])
    expect(warnings.map((warning) => warning.line)).toEqual([3, 5, 7])
    expect(warnings.every((warning) => warning.reason.includes("path"))).toBe(true)
  })

  it("returns no notes for empty input", () => {
    expect(parseNotes("")).toEqual([])
    expect(parseNotes("\r\n\r\n")).toEqual([])
  })
})

describe("notesFor", () => {
  const scoped: Note[] = [
    note(),
    note({ path: "src", text: "src directory" }),
    note({ path: "src/review", text: "review directory" }),
    note({ path: "src/review/notes.ts", text: "the file" }),
    note({ path: "docs", text: "docs directory" }),
  ]

  it("puts the exact note first, then the nearest directory, then general", () => {
    expect(notesFor(scoped, "src/review/notes.ts")).toBe(
      "the file\n\nreview directory\n\nsrc directory\n\ncontext",
    )
  })

  it("falls back from a file note to its directories and general", () => {
    expect(notesFor(scoped, "src/review/other.ts")).toBe("review directory\n\nsrc directory\n\ncontext")
    expect(notesFor(scoped, "docs/a.md")).toBe("docs directory\n\ncontext")
    expect(notesFor(scoped, "test/x.ts")).toBe("context")
  })

  it("does not treat a shared name prefix as a directory match", () => {
    expect(notesFor([note({ path: "src/review", text: "review" })], "src/reviewer/a.ts")).toBe("")
  })

  it("returns an empty string when nothing matches", () => {
    expect(notesFor([], "src/a.ts")).toBe("")
    expect(notesFor([note({ path: "docs" })], "src/a.ts")).toBe("")
  })
})

describe("notesPrompt", () => {
  it("returns an empty block when there are no notes", () => {
    expect(notesPrompt([])).toBe("")
    expect(notesPrompt([note({ text: "   " })])).toBe("")
  })

  it("prints the general note first and files in path order", () => {
    const prompt = notesPrompt([
      note({ path: "src/b.ts", text: "second file" }),
      note({ path: null, text: "read the overview" }),
      note({ path: "src/a.ts", text: "first file" }),
    ])
    expect(prompt).toBe(`## Author notes

### Overview

read the overview

### src/a.ts

first file

### src/b.ts

second file`)
  })

  it("is deterministic for repeated calls and for a shuffled input", () => {
    const a = [note({ path: "src/b.ts", text: "b" }), note({ path: "src/a.ts", text: "a" })]
    const b = [note({ path: "src/a.ts", text: "a" }), note({ path: "src/b.ts", text: "b" })]
    expect(notesPrompt(a)).toBe(notesPrompt(a))
    expect(notesPrompt(a)).toBe(notesPrompt(b))
  })

  it("keeps only notes that touch the reviewed paths, plus general", () => {
    const notes = [
      note({ path: null, text: "overview" }),
      note({ path: "src/a.ts", text: "a" }),
      note({ path: "src/b.ts", text: "b" }),
      note({ path: "docs/x.md", text: "x" }),
      note({ path: "src/review", text: "directory" }),
    ]
    const prompt = notesPrompt(notes, { paths: ["src/a.ts", "src/review/new.ts"] })
    expect(prompt).toBe(`## Author notes

### Overview

overview

### src/a.ts

a

### src/review

directory`)
  })

  it("caps the block at 4000 characters with a truncation marker", () => {
    const notes = Array.from({ length: 60 }, (_value, index) =>
      note({ path: `src/file${index.toString().padStart(2, "0")}.ts`, text: "x".repeat(200) }),
    )
    const prompt = notesPrompt(notes)
    expect(prompt.length).toBeLessThanOrEqual(4000)
    expect(prompt.startsWith("## Author notes")).toBe(true)
    expect(prompt.endsWith("(notes truncated)")).toBe(true)
  })

  it("caps a single oversized general note without breaking it mid-character", () => {
    const prompt = notesPrompt([note({ text: "é".repeat(5000) })])
    expect(prompt.length).toBeLessThanOrEqual(4000)
    expect(prompt).toContain("(notes truncated)")
  })
})

describe("readNotesFile", () => {
  it("treats a missing file as no notes and no warning", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gitreview-notes-"))
    expect(readNotesFile(path.join(dir, "nope.md"))).toEqual({ notes: [], warnings: [] })
  })

  it("warns instead of throwing when the file cannot be read", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gitreview-notes-"))
    const loaded = readNotesFile(dir)
    expect(loaded.notes).toEqual([])
    expect(loaded.warnings.length).toBe(1)
    expect(loaded.warnings[0]).toContain(dir)
  })

  it("keeps the good notes and warns about a malformed heading", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gitreview-notes-"))
    const file = path.join(dir, "notes.md")
    fs.writeFileSync(file, "## src/a.ts\r\nkept\r\n## ../escape.ts\r\nlost\r\n")
    const loaded = readNotesFile(file)
    expect(loaded.notes).toEqual([{ path: "src/a.ts", text: "kept" }])
    expect(loaded.warnings.length).toBe(1)
    expect(loaded.warnings[0]).toContain(":3:")
    expect(loaded.warnings[0]).toContain("path")
  })
})

describe("mergeNotes", () => {
  it("lets the second list win on the same path and appends new paths", () => {
    const repo = [
      note({ text: "repo overview" }),
      note({ path: "src/a.ts", text: "repo a" }),
      note({ path: "src/b.ts", text: "repo b" }),
    ]
    const pullRequest = [
      note({ path: "src/b.ts", text: "pr b" }),
      note({ path: "src/c.ts", text: "pr c" }),
      note({ text: "pr overview" }),
    ]
    expect(mergeNotes(repo, pullRequest)).toEqual([
      note({ text: "pr overview" }),
      note({ path: "src/a.ts", text: "repo a" }),
      note({ path: "src/b.ts", text: "pr b" }),
      note({ path: "src/c.ts", text: "pr c" }),
    ])
  })

  it("leaves both inputs untouched", () => {
    const repo = [note({ path: "src/a.ts", text: "repo" })]
    const pullRequest = [note({ path: "src/a.ts", text: "pr" })]
    mergeNotes(repo, pullRequest)
    expect(repo).toEqual([note({ path: "src/a.ts", text: "repo" })])
    expect(pullRequest).toEqual([note({ path: "src/a.ts", text: "pr" })])
  })

  it("keeps the first list when the second adds nothing", () => {
    const repo = [note({ path: "src/a.ts", text: "repo" })]
    expect(mergeNotes(repo, [])).toEqual(repo)
  })
})

describe("NOTE_PATH", () => {
  it("is the repo-relative notes file the app reads", () => {
    expect(NOTE_PATH).toBe(".gitreview/notes.md")
  })
})
