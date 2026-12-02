import { describe, expect, test } from "bun:test"
import { KEYMAP, actionFor, hintLine } from "../src/ui/keymap"

describe("keymap", () => {
  test("every key belongs to one action", () => {
    const seen = new Map<string, string>()
    for (const entry of KEYMAP) {
      for (const key of entry.keys) {
        const owner = seen.get(key)
        expect({ key, previous: owner }).toEqual({ key, previous: undefined })
        seen.set(key, entry.action)
      }
    }
  })

  test("actionFor resolves every declared key", () => {
    for (const entry of KEYMAP) for (const key of entry.keys) expect(actionFor(key)).toBe(entry.action)
  })

  test("unknown keys resolve to undefined", () => {
    expect(actionFor("ctrl+alt+shift+z")).toBeUndefined()
  })

  test("every entry has a label", () => {
    for (const entry of KEYMAP) expect(entry.label.length).toBeGreaterThan(0)
  })

  test("the hint line names the core actions", () => {
    const line = hintLine()
    expect(line).toContain("j one row")
    expect(line).toContain("ctrl+o go to")
    expect(line).toContain("q save")
  })
})
