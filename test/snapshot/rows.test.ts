import { describe, expect, test } from "bun:test"
import { parsePatch } from "../../src/patch"
import { rowsForFile, type Row } from "../../src/review/model"
import type { Comment } from "../../src/comments"

const DIR = `${import.meta.dir}/fixtures`
const FIXTURES = ["basic", "edge"] as const
const UPDATE = process.env.UPDATE_SNAPSHOTS === "1"

type FileRows = { path: string; rows: Row[] }

async function readText(path: string): Promise<string> {
  const file = Bun.file(path)
  if (!(await file.exists())) {
    throw new Error(
      `missing fixture ${path}: add it, or run UPDATE_SNAPSHOTS=1 bun test test/snapshot to write the snapshot`,
    )
  }
  return file.text()
}

async function build(name: string): Promise<FileRows[]> {
  const patch = await readText(`${DIR}/${name}.patch`)
  const comments = JSON.parse(await readText(`${DIR}/${name}.comments.json`)) as Comment[]
  return parsePatch(patch).map((file) => ({ path: file.path, rows: rowsForFile(file, comments) }))
}

describe("row model snapshots", () => {
  for (const name of FIXTURES) {
    test(`${name}: rows match the checked-in JSON snapshot`, async () => {
      const snapshot = await build(name)
      const json = `${JSON.stringify(snapshot, null, 2)}\n`
      const target = `${DIR}/${name}.rows.json`
      if (UPDATE) {
        await Bun.write(target, json)
        return
      }
      expect(json).toBe(await readText(target))
      expect(json.includes("\u001b")).toBe(false)
    })
  }

  test("basic attaches comments and word runs, so the snapshot is not vacuous", async () => {
    const snapshot = await build("basic")
    const rows = snapshot.flatMap((entry) => entry.rows)
    expect(rows.some((row) => row.kind === "comment")).toBe(true)
    expect(rows.some((row) => row.kind === "line" && row.runs !== null)).toBe(true)
    expect(snapshot.map((entry) => entry.path)).toEqual(["src/review/rows.ts"])
  })
})
