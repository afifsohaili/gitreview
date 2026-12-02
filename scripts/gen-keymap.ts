#!/usr/bin/env bun
import fs from "node:fs"
import path from "node:path"
import { helpEntries } from "../src/ui/help-model"

export const KEYMAP_START = "<!-- KEYMAP:START -->"
export const KEYMAP_END = "<!-- KEYMAP:END -->"

function cell(text: string): string {
  return text.replaceAll("|", "\\|")
}

/** One row per action, in `helpEntries` order: KEYMAP first, then extras. */
export function keymapTable(): string {
  const lines = ["| Key | Action | Context |", "| --- | --- | --- |"]
  for (const entry of helpEntries()) {
    const keys = entry.keys.map((key) => `\`${key}\``).join(" / ")
    lines.push(`| ${keys} | ${cell(entry.label)} | ${cell(entry.group)} |`)
  }
  return lines.join("\n")
}

export function keymapBlock(): string {
  return `${KEYMAP_START}\n${keymapTable()}\n${KEYMAP_END}`
}

function fail(message: string): number {
  process.stderr.write(`${message}\n`)
  return 1
}

function main(argv: string[]): number {
  if (!argv.includes("--check")) {
    process.stdout.write(`${keymapTable()}\n`)
    return 0
  }

  const readme = path.join(import.meta.dir, "..", "README.md")
  let text: string
  try {
    text = fs.readFileSync(readme, "utf8")
  } catch (error) {
    return fail(`README.md: cannot read ${readme} (${(error as Error).message}); restore the file and rerun`)
  }

  const start = text.indexOf(KEYMAP_START)
  const end = text.indexOf(KEYMAP_END)
  if (start === -1 || end === -1 || end < start) {
    return fail(`README.md: missing ${KEYMAP_START} / ${KEYMAP_END}; add the block and rerun`)
  }

  const current = text.slice(start + KEYMAP_START.length, end).trim()
  const expected = keymapTable()
  if (current !== expected) {
    return fail("README.md: KEYMAP block is stale; run bun run scripts/gen-keymap.ts and replace the block")
  }

  process.stdout.write("README.md: KEYMAP block matches src/ui/keymap.ts and src/ui/help-model.ts\n")
  return 0
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
