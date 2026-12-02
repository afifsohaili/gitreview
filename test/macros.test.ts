import { describe, expect, it } from "bun:test"
import { KEYMAP, actionFor } from "../src/ui/keymap"
import {
  DEFAULT_MAX_KEYS,
  MacroError,
  STOP_KEY,
  canPlay,
  describeMacro,
  keyEvent,
  keyToken,
  parseMacros,
  playKeys,
  recordKey,
  serializeMacros,
  startRecording,
  stopRecording,
  type MacroBook,
} from "../src/ui/macros"

const record = (key: string, ...keys: string[]): MacroBook => {
  let state = startRecording({}, key)
  for (const entry of keys) state = recordKey(state, entry)
  return stopRecording(state).book
}

describe("recording", () => {
  it("stores the keys typed after the recording starts", () => {
    let state = startRecording({}, "a")
    state = recordKey(state, "j")
    state = recordKey(state, "j")
    state = recordKey(state, "r")
    const result = stopRecording(state)
    expect(result.macro).toEqual({ keys: ["j", "j", "r"] })
    expect(result.book).toEqual({ a: { keys: ["j", "j", "r"] } })
  })

  it("records digits instead of treating them as counts", () => {
    let state = startRecording({}, "b")
    state = recordKey(state, "5")
    state = recordKey(state, "j")
    expect(stopRecording(state).macro).toEqual({ keys: ["5", "j"] })
  })

  it("ignores the stop key and empty keys", () => {
    let state = startRecording({}, "a")
    state = recordKey(state, "j")
    state = recordKey(state, STOP_KEY)
    state = recordKey(state, "")
    expect(stopRecording(state).macro).toEqual({ keys: ["j"] })
  })

  it("does not mutate the book it was given", () => {
    const book: MacroBook = { z: { keys: ["k"] } }
    let state = startRecording(book, "a")
    state = recordKey(state, "j")
    const result = stopRecording(state)
    expect(book).toEqual({ z: { keys: ["k"] } })
    expect(result.book).toEqual({ z: { keys: ["k"] }, a: { keys: ["j"] } })
    expect(result.book).not.toBe(book)
  })

  it("replaces an earlier macro under the same key and keeps the rest", () => {
    const book: MacroBook = { a: { keys: ["j"] }, b: { keys: ["k"] } }
    let state = startRecording(book, "a")
    state = recordKey(state, "r")
    const result = stopRecording(state)
    expect(result.book).toEqual({ a: { keys: ["r"] }, b: { keys: ["k"] } })
  })

  it("stores an empty recording as an empty macro", () => {
    const result = stopRecording(startRecording({}, "c"))
    expect(result.macro).toEqual({ keys: [] })
    expect(result.book.c).toEqual({ keys: [] })
  })

  it("refuses a key that is not one letter a-z", () => {
    for (const key of ["A", "ab", "", "1", "@"]) {
      expect(() => startRecording({}, key)).toThrow(MacroError)
    }
  })
})

describe("playback", () => {
  it("returns the recorded keys in order", () => {
    expect(playKeys({ keys: ["j", "r", "j"] })).toEqual(["j", "r", "j"])
  })

  it("refuses a macro that replays itself", () => {
    for (const replay of ["at", "@"]) {
      const macro = { keys: ["j", replay, "a"] }
      expect(() => playKeys(macro, { key: "a" })).toThrow(MacroError)
    }
  })

  it("refuses a macro that is already on the play stack", () => {
    expect(() => playKeys({ keys: ["j"] }, { key: "a", active: ["a"] })).toThrow(MacroError)
  })

  it("allows a macro that replays a different key", () => {
    expect(playKeys({ keys: ["at", "b"] }, { key: "a", active: ["b"] })).toEqual(["at", "b"])
  })

  it("caps a runaway macro at the default limit", () => {
    const keys = Array.from({ length: DEFAULT_MAX_KEYS + 20 }, () => "j")
    expect(playKeys({ keys }).length).toBe(DEFAULT_MAX_KEYS)
    expect(DEFAULT_MAX_KEYS).toBe(500)
  })

  it("honours an explicit cap and floors junk", () => {
    expect(playKeys({ keys: ["j", "j", "j"] }, { maxKeys: 2 })).toEqual(["j", "j"])
    expect(playKeys({ keys: ["j", "j"] }, { maxKeys: 1.7 })).toEqual(["j"])
  })

  it("returns nothing for an empty macro", () => {
    expect(playKeys({ keys: [] })).toEqual([])
  })

  it("says whether a key can be played", () => {
    const book: MacroBook = { a: { keys: ["j"] }, empty: { keys: [] } }
    expect(canPlay(book, "a")).toBe(true)
    expect(canPlay(book, "b")).toBe(false)
    expect(canPlay(book, "empty")).toBe(false)
    expect(canPlay(book, "A")).toBe(false)
    expect(canPlay(book, "@")).toBe(false)
    expect(canPlay(book, "")).toBe(false)
  })

  it("describes a macro for the status line", () => {
    expect(describeMacro("a", { keys: ["j", "j", "r"] })).toBe("@a (3 keys: j j r)")
    expect(describeMacro("b", { keys: ["j"] })).toBe("@b (1 key: j)")
    expect(describeMacro("c", { keys: [] })).toBe("@c (empty)")
    expect(describeMacro("d", { keys: ["a", "b", "c", "d", "e", "f", "g"] })).toBe(
      "@d (7 keys: a b c d e f …)",
    )
  })
})

describe("serialization", () => {
  it("round-trips a book of macros", () => {
    const book: MacroBook = { a: { keys: ["j", "r"] }, z: { keys: ["ctrl+d"] } }
    expect(parseMacros(serializeMacros(book))).toEqual(book)
  })

  it("skips junk keys and junk entries on write", () => {
    const book: MacroBook = { A: { keys: ["j"] }, a: { keys: ["j", 1 as unknown as string] } }
    expect(parseMacros(serializeMacros(book))).toEqual({ a: { keys: ["j"] } })
  })

  it("reads a bare book, a wrapped book and a versioned book", () => {
    expect(parseMacros('{"a":{"keys":["j"]}}')).toEqual({ a: { keys: ["j"] } })
    expect(parseMacros('{"macros":{"a":{"keys":["j"]}}}')).toEqual({ a: { keys: ["j"] } })
    expect(parseMacros('{"version":1,"macros":{"a":{"keys":["j"]}}}')).toEqual({ a: { keys: ["j"] } })
  })

  it("reads the array shorthand", () => {
    expect(parseMacros('{"a":["j","r"]}')).toEqual({ a: { keys: ["j", "r"] } })
  })

  it("returns an empty book for every kind of junk", () => {
    for (const json of ["", "not json", "null", "42", "[]", '{"a":1}', '{"A":{"keys":["j"]}}']) {
      expect(parseMacros(json)).toEqual({})
    }
  })

  it("drops non-string keys and empty strings", () => {
    expect(parseMacros('{"a":{"keys":["j","",1,null,"r"]}}')).toEqual({ a: { keys: ["j", "r"] } })
  })

  it("caps a huge stored macro", () => {
    const keys = Array.from({ length: DEFAULT_MAX_KEYS + 10 }, () => "j")
    const parsed = parseMacros(JSON.stringify({ a: { keys } }))
    expect(parsed.a.keys.length).toBe(DEFAULT_MAX_KEYS)
  })
})

describe("key tokens", () => {
  it("records the resolved name of a dispatched key", () => {
    expect(keyToken({ name: "j", sequence: "j" })).toBe("j")
    expect(keyToken({ name: "j", sequence: "J", shift: true })).toBe("J")
    expect(keyToken({ name: "return", sequence: "\r" })).toBe("return")
    expect(keyToken({ name: "o", sequence: "\u000f", ctrl: true })).toBe("ctrl+o")
    expect(keyToken({ name: "at", sequence: "@" })).toBe("at")
    expect(keyToken({ name: "@", sequence: "@" })).toBe("at")
  })

  it("rebuilds a key event that the app dispatches", () => {
    expect(keyEvent("J")).toEqual({ name: "j", sequence: "J", ctrl: false, meta: false, shift: true })
    expect(keyEvent("at")).toEqual({ name: "at", sequence: "@", ctrl: false, meta: false, shift: false })
    expect(keyEvent("ctrl+o")).toEqual({ name: "o", sequence: "", ctrl: true, meta: false, shift: false })
    expect(keyEvent("return").name).toBe("return")
  })
})

describe("keymap conflicts", () => {
  it("leaves Q and @ free for macro recording and replay", () => {
    const bound = new Set(KEYMAP.flatMap((entry) => entry.keys))
    expect(bound.has("Q")).toBe(false)
    expect(bound.has("@")).toBe(false)
    expect(bound.has("at")).toBe(false)
    expect(actionFor("Q")).toBeUndefined()
    expect(actionFor("@")).toBeUndefined()
  })

  it("can play a macro recorded under a plain letter", () => {
    expect(canPlay(record("a", "j"), "a")).toBe(true)
  })
})
