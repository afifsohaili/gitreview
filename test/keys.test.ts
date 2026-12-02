import { afterEach, describe, expect, it } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { ConfigError, loadConfig, resolveConfig } from "../src/config"
import { KEYMAP } from "../src/ui/keymap"
import {
  COUNTED_ACTIONS,
  KeymapError,
  actionForKey,
  applyCount,
  bindingTable,
  countDigit,
  defaultKeymap,
  escapeAction,
  formatKey,
  loadKeymap,
  parseKeymapFile,
  prefixStarts,
  resolveSequence,
  type Keymap,
  type SequenceState,
  type EscapeAction,
} from "../src/ui/keys"

const step = (state: SequenceState) => resolveSequence(defaultKeymap(), state)

describe("defaultKeymap", () => {
  it("covers every action in KEYMAP with its declared keys", () => {
    const keymap = defaultKeymap()
    expect(Object.keys(keymap)).toHaveLength(KEYMAP.length)
    for (const entry of KEYMAP) expect(keymap[entry.action]).toEqual(entry.keys)
  })

  it("hands out copies, so a caller cannot mutate the next result", () => {
    defaultKeymap()["move-down"].push("x")
    expect(defaultKeymap()["move-down"]).toEqual(["j", "down"])
  })
})

describe("loadKeymap", () => {
  it("remaps one action and keeps every other default", () => {
    const { keymap, warnings } = loadKeymap({ "move-down": ["n"] })
    expect(keymap["move-down"]).toEqual(["n"])
    expect(keymap["move-up"]).toEqual(["k", "up"])
    expect(warnings).toEqual([])
  })

  it("reads the base keymap instead of KEYMAP when one is passed", () => {
    const base = defaultKeymap()
    base["move-down"] = ["x"]
    const { keymap } = loadKeymap({}, base)
    expect(keymap["move-down"]).toEqual(["x"])
    keymap["move-down"].push("y")
    expect(base["move-down"]).toEqual(["x"])
  })

  it("names both actions when one key is bound twice", () => {
    let message = ""
    try {
      loadKeymap({ "move-up": ["j"] })
    } catch (error) {
      expect(error).toBeInstanceOf(KeymapError)
      message = (error as Error).message
    }
    expect(message).toContain('"j"')
    expect(message).toContain('"move-down"')
    expect(message).toContain('"move-up"')
  })

  it("names both actions when two remapped actions share a new key", () => {
    expect(() => loadKeymap({ "move-down": ["x"], "move-up": ["x"] })).toThrow(/move-down.*move-up|move-up.*move-down/)
  })

  it("rejects a duplicate inside one action", () => {
    expect(() => loadKeymap({ "move-down": ["n", "n"] })).toThrow(/move-down/)
    expect(() => loadKeymap({ "move-down": ["n", "n"] })).toThrow(/twice/)
  })

  it("warns about an unknown action and ignores it", () => {
    const { keymap, warnings } = loadKeymap({ jump: ["ctrl+j"], "move-down": ["n"] })
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain("jump")
    expect(warnings[0]).toContain("ignored")
    expect(keymap["move-down"]).toEqual(["n"])
    expect(Object.keys(keymap)).toHaveLength(KEYMAP.length)
  })

  it("rejects empty and blank key strings", () => {
    expect(() => loadKeymap({ "move-down": [""] })).toThrow(KeymapError)
    expect(() => loadKeymap({ "move-down": [""] })).toThrow(/move-down/)
    expect(() => loadKeymap({ "move-down": ["   "] })).toThrow(/empty/)
  })

  it("rejects a key with whitespace inside", () => {
    expect(() => loadKeymap({ "move-down": ["ctrl p"] })).toThrow(/ctrl p/)
  })

  it("rejects an action with no keys", () => {
    expect(() => loadKeymap({ "move-down": [] })).toThrow(/move-down/)
  })

  it("rejects a value that is not a list of strings", () => {
    expect(() => loadKeymap({ "move-down": "j" })).toThrow(/move-down/)
    expect(() => loadKeymap({ "move-down": [1] })).toThrow(/move-down/)
  })

  it("rejects a root that is not an object", () => {
    for (const value of [[], "j", null, 42]) {
      expect(() => loadKeymap(value)).toThrow(KeymapError)
    }
  })

  it("canonicalises case so a remap cannot sneak a duplicate in", () => {
    const { keymap } = loadKeymap({ "move-down": ["CTRL+G"] })
    expect(keymap["move-down"]).toEqual(["ctrl+g"])
    expect(() => loadKeymap({ "move-down": ["CTRL+G"] })).not.toThrow()
    expect(() => loadKeymap({ "move-down": ["CTRL+J"] })).toThrow(/move-down.*move-file-down|move-file-down.*move-down/)
  })
})

describe("parseKeymapFile", () => {
  const dirs: string[] = []
  const tempFile = (body: string): string => {
    const dir = mkdtempSync(join(tmpdir(), "gitreview-keys-"))
    dirs.push(dir)
    const path = join(dir, "keys.json")
    writeFileSync(path, body)
    return path
  }

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  it("reads a valid file and surfaces unknown actions as warnings", () => {
    const path = tempFile(JSON.stringify({ jump: ["ctrl+j"], "move-down": ["n"] }))
    const loaded = parseKeymapFile(path)
    expect(loaded.error).toBeNull()
    expect(loaded.path).toBe(path)
    expect(loaded.keymap["move-down"]).toEqual(["n"])
    expect(loaded.warnings).toHaveLength(1)
    expect(loaded.warnings[0]).toContain("jump")
  })

  it("returns the default keymap and an error for malformed JSON", () => {
    const path = tempFile("{ nope")
    const loaded = parseKeymapFile(path)
    expect(loaded.error).toContain(path)
    expect(loaded.error).toContain("JSON")
    expect(loaded.keymap["move-down"]).toEqual(["j", "down"])
  })

  it("returns the default keymap and an error for a missing file", () => {
    const path = join(tmpdir(), "gitreview-keys-absent", "keys.json")
    const loaded = parseKeymapFile(path)
    expect(loaded.error).toContain(path)
    expect(loaded.keymap["move-down"]).toEqual(["j", "down"])
    expect(loaded.warnings).toEqual([])
  })

  it("never throws on a duplicate binding", () => {
    const path = tempFile(JSON.stringify({ "move-up": ["j"] }))
    const loaded = parseKeymapFile(path)
    expect(loaded.error).toContain("move-down")
    expect(loaded.error).toContain("move-up")
    expect(loaded.keymap["move-up"]).toEqual(["k", "up"])
  })
})

describe("resolveSequence", () => {
  it("resolves a single key with no count", () => {
    expect(step({ key: "j" })).toEqual({ action: "move-down", count: 1, pending: "", consumed: true })
  })

  it("multiplies 1j, 2j and 10j", () => {
    expect(step({ key: "j", count: 1 }).count).toBe(1)
    const two = step({ key: "2" })
    expect(two).toEqual({ action: null, count: 2, pending: "", consumed: true })
    expect(step({ key: "j", count: two.count }).count).toBe(2)

    const ten = step({ key: "0", count: step({ key: "1" }).count })
    expect(ten.count).toBe(10)
    expect(step({ key: "j", count: ten.count })).toEqual({
      action: "move-down",
      count: 10,
      pending: "",
      consumed: true,
    })
  })

  it("treats a bare 0 as scroll-start, not a count", () => {
    expect(step({ key: "0" })).toEqual({ action: "scroll-start", count: 1, pending: "", consumed: true })
  })

  it("holds a prefix and finishes the sequence", () => {
    expect(step({ key: "]" })).toEqual({ action: null, count: 0, pending: "]", consumed: true })
    expect(step({ key: "f", pending: "]" })).toEqual({
      action: "move-file-down",
      count: 1,
      pending: "",
      consumed: true,
    })
  })

  it("applies a count typed before a prefix to the final action", () => {
    expect(step({ key: "g", count: 2 })).toEqual({ action: null, count: 2, pending: "g", consumed: true })
    expect(step({ key: "g", pending: "g", count: 2 })).toEqual({
      action: "top",
      count: 2,
      pending: "",
      consumed: true,
    })
  })

  it("still resolves gg without a count", () => {
    expect(step({ key: "g", pending: "g" })).toEqual({ action: "top", count: 1, pending: "", consumed: true })
  })

  it("clears a pending prefix on an unknown key and consumes nothing", () => {
    expect(step({ key: "x", pending: "g", count: 5 })).toEqual({
      action: null,
      count: 0,
      pending: "",
      consumed: false,
    })
    expect(step({ key: "j" })).toEqual({ action: "move-down", count: 1, pending: "", consumed: true })
  })

  it("clears a pending count on an unknown key", () => {
    expect(step({ key: "Q", count: 9 })).toEqual({ action: null, count: 0, pending: "", consumed: false })
  })
})

describe("applyCount", () => {
  it("multiplies a base step by 1, 2 and 10", () => {
    expect(applyCount(1, 1)).toBe(1)
    expect(applyCount(1, 2)).toBe(2)
    expect(applyCount(1, 10)).toBe(10)
    expect(applyCount(12, 3)).toBe(36)
  })

  it("never returns a zero or negative step", () => {
    expect(applyCount(1, 0)).toBe(1)
    expect(applyCount(1, -4)).toBe(1)
    expect(applyCount(1, Number.NaN)).toBe(1)
    expect(applyCount(1, 2.7)).toBe(2)
  })

  it("counts only the three move actions", () => {
    expect(COUNTED_ACTIONS.has("move-down")).toBe(true)
    expect(COUNTED_ACTIONS.has("move-file-down")).toBe(true)
    expect(COUNTED_ACTIONS.has("page-down")).toBe(true)
    expect(COUNTED_ACTIONS.has("move-up")).toBe(false)
    expect(COUNTED_ACTIONS.has("scroll-down")).toBe(false)
    expect(COUNTED_ACTIONS.has("quit")).toBe(false)
  })
})

describe("bindingTable", () => {
  const defaults = bindingTable(defaultKeymap())

  it("maps every key in the keymap to its action", () => {
    expect(defaults.get("j")).toBe("move-down")
    expect(defaults.get("down")).toBe("move-down")
    expect(defaults.get("ctrl+o")).toBe("go-to-file")
    expect(defaults.get("ctrl+p")).toBe("move-file-up")
    expect(defaults.get("gg")).toBe("top")
    expect(defaults.size).toBe(KEYMAP.reduce((total, entry) => total + entry.keys.length, 0))
  })

  it("keeps multi-key sequences whole and records their starts", () => {
    expect(defaults.has("g")).toBe(false)
    expect(prefixStarts(defaults).has("g")).toBe(true)
    expect(prefixStarts(defaults).has("]")).toBe(true)
    expect(prefixStarts(defaults).has("z")).toBe(true)
    expect(prefixStarts(defaults).has("c")).toBe(false)
    expect(prefixStarts(defaults).has("p")).toBe(false)
  })

  it("normalises modifier aliases to their canonical token", () => {
    const keymap = { ...defaultKeymap(), "go-to-file": ["control+p"] } as Keymap
    expect(bindingTable(keymap).get("ctrl+p")).toBe("go-to-file")
  })

  it("does not crash when a key appears twice, and names one owner", () => {
    const keymap = { ...defaultKeymap(), "move-down": ["j"], "move-up": ["j"] } as Keymap
    const table = bindingTable(keymap)
    expect(table.get("j")).toBe("move-up")
  })

  it("tolerates an action with no keys", () => {
    const keymap = { ...defaultKeymap(), "move-down": [] } as Keymap
    const table = bindingTable(keymap)
    expect(table.has("j")).toBe(false)
    expect(table.has("down")).toBe(false)
    expect(table.get("k")).toBe("move-up")
  })
})

describe("actionForKey", () => {
  const defaults = bindingTable(defaultKeymap())

  it("resolves a remapped key to the new action", () => {
    const table = bindingTable(loadKeymap({ "move-down": ["n"] }).keymap)
    expect(actionForKey("n", table, defaults)).toBe("move-down")
  })

  it("resolves aliases from the keyboard and from config", () => {
    expect(actionForKey("return", defaults, defaults)).toBe("comment")
    expect(actionForKey("pgdn", defaults, defaults)).toBe("page-down")
    expect(actionForKey("control+o", defaults, defaults)).toBe("go-to-file")
    expect(actionForKey("control+p", defaults, defaults)).toBe("move-file-up")
    expect(actionForKey("ctrL+J", defaults, defaults)).toBe("move-file-down")
  })

  it("falls back to the default table for an uncovered key", () => {
    const table = bindingTable({ "move-down": ["n"] } as Keymap)
    expect(actionForKey("k", table, defaults)).toBe("move-up")
    expect(actionForKey("gg", table, defaults)).toBe("top")
  })

  it("returns null for a key nobody bound", () => {
    expect(actionForKey("5", defaults, defaults)).toBeNull()
    expect(actionForKey("", defaults, defaults)).toBeNull()
  })

  it("lets a single key win once its action stops being a prefix", () => {
    const keymap = { ...loadKeymap({ top: ["ctrl+t"] }).keymap, "move-down": ["g"] } as Keymap
    const table = bindingTable(keymap)
    expect(prefixStarts(table).has("g")).toBe(false)
    expect(actionForKey("g", table, defaults)).toBe("move-down")
  })

  it("keeps a prefix start ahead of a custom single-key binding", () => {
    const table = bindingTable({ ...loadKeymap({ "move-down": ["g"] }).keymap } as Keymap)
    expect(prefixStarts(table).has("g")).toBe(true)
  })
})

describe("countDigit", () => {
  it("reads 1-9 as a count when counts are on", () => {
    expect(countDigit("5", true)).toBe(5)
    expect(countDigit("9", true)).toBe(9)
  })

  it("ignores 0, modifiers, named keys and anything when counts are off", () => {
    expect(countDigit("0", true)).toBeNull()
    expect(countDigit("ctrl+5", true)).toBeNull()
    expect(countDigit("return", true)).toBeNull()
    expect(countDigit("5", false)).toBeNull()
    expect(actionForKey("0", bindingTable(defaultKeymap()), bindingTable(defaultKeymap()))).toBe(
      "scroll-start",
    )
  })
})

describe("escapeAction", () => {
  const closed = { searching: false, overlay: false, filtering: false, selecting: false, panel: false }

  it("walks the ladder in the documented order", () => {
    const expected: EscapeAction[] = [
      "cancel-search",
      "close-overlay",
      "clear-filter",
      "cancel-selection",
      "close-panel",
    ]
    const fields = ["searching", "overlay", "filtering", "selecting", "panel"] as const
    fields.forEach((field, index) => {
      const context = { ...closed }
      for (const open of fields.slice(index)) context[open] = true
      expect(escapeAction(context)).toBe(expected[index])
    })
  })

  it("returns none when nothing is open and never quits", () => {
    const action = escapeAction(closed)
    expect(action).toBe("none")
    expect(["cancel-search", "close-overlay", "clear-filter", "cancel-selection", "close-panel", "none"]).toContain(action)
  })

  it("closes one layer per press", () => {
    expect(escapeAction({ ...closed, searching: true, overlay: true })).toBe("cancel-search")
    expect(escapeAction({ ...closed, overlay: true, filtering: true })).toBe("close-overlay")
    expect(escapeAction({ ...closed, filtering: true, selecting: true })).toBe("clear-filter")
    expect(escapeAction({ ...closed, selecting: true, panel: true })).toBe("cancel-selection")
    expect(escapeAction({ ...closed, panel: true })).toBe("close-panel")
  })
})

describe("formatKey", () => {
  const table: [string, string][] = [
    ["ctrl+p", "ctrl+p"],
    ["CTRL+P", "ctrl+p"],
    ["shift+tab", "shift+tab"],
    ["space", "space"],
    [" ", "space"],
    ["down", "↓"],
    ["up", "↑"],
    ["left", "←"],
    ["right", "→"],
    ["pagedown", "pgdn"],
    ["pageup", "pgup"],
    ["escape", "esc"],
    ["esc", "esc"],
    ["enter", "enter"],
    ["return", "enter"],
    ["backspace", "bksp"],
    ["tab", "tab"],
    ["G", "G"],
    ["gg", "gg"],
    ["0", "0"],
    ["/", "/"],
    ["ctrl+c", "ctrl+c"],
    ["meta+enter", "meta+enter"],
    ["F13", "F13"],
  ]

  it("formats every key in the help table", () => {
    for (const [input, output] of table) expect(formatKey(input)).toBe(output)
  })

  it("leaves an empty key empty", () => {
    expect(formatKey("")).toBe("")
  })
})

describe("config keymap", () => {
  const dirs: string[] = []
  const writeConfig = (body: string): string => {
    const dir = mkdtempSync(join(tmpdir(), "gitreview-keyconf-"))
    dirs.push(dir)
    const path = join(dir, "config.json")
    writeFileSync(path, body)
    return path
  }

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  it("defaults counts to true and the keymap to KEYMAP", () => {
    const resolved = resolveConfig({}, {})
    expect(resolved.counts).toBe(true)
    expect(resolved.keymap["move-down"]).toEqual(["j", "down"])
  })

  it("lets the file keymap win over the default for one action", () => {
    const path = writeConfig(JSON.stringify({ keymap: { "move-down": ["n"] }, counts: false }))
    const loaded = loadConfig(path)
    expect(loaded.warnings).toEqual([])
    expect(loaded.values.keymap).toEqual({ "move-down": ["n"] })
    expect(loaded.values.counts).toBe(false)

    const resolved = resolveConfig({}, loaded.values)
    expect(resolved.keymap["move-down"]).toEqual(["n"])
    expect(resolved.keymap["move-up"]).toEqual(["k", "up"])
    expect(resolved.counts).toBe(false)
  })

  it("warns about an unknown action with the file path", () => {
    const path = writeConfig(JSON.stringify({ keymap: { jump: ["ctrl+j"] } }))
    const loaded = loadConfig(path)
    expect(loaded.warnings).toHaveLength(1)
    expect(loaded.warnings[0]).toContain(path)
    expect(loaded.warnings[0]).toContain("jump")
  })

  it("rejects a duplicate key with both actions and the file path", () => {
    const path = writeConfig(JSON.stringify({ keymap: { "move-up": ["j"] } }))
    let message = ""
    try {
      loadConfig(path)
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError)
      message = (error as Error).message
    }
    expect(message).toContain(path)
    expect(message).toContain("move-down")
    expect(message).toContain("move-up")
  })

  it("rejects a keymap that is not an object of lists", () => {
    expect(() => loadConfig(writeConfig(JSON.stringify({ keymap: [] })))).toThrow(/keymap/)
    expect(() => loadConfig(writeConfig(JSON.stringify({ keymap: { "move-down": "j" } })))).toThrow(/move-down/)
  })

  it("rejects counts that are not a boolean", () => {
    const path = writeConfig(JSON.stringify({ counts: "yes" }))
    expect(() => loadConfig(path)).toThrow(ConfigError)
    expect(() => loadConfig(path)).toThrow(/counts/)
  })
})
