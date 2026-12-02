import { describe, expect, test } from "bun:test"
import {
  DEFAULT_COMMANDS,
  HISTORY_LIMIT,
  PALETTE_COMMANDS,
  SEQUENCE_LIMIT,
  actionFor,
  commandHistory,
  completeCommand,
  expandSequence,
  historyDown,
  historyPush,
  historyUp,
  historyValue,
  nearestCommand,
  parseCommandLine,
} from "../src/ui/commands"

const ids = (specs: readonly { id: string }[]): string[] => specs.map((spec) => spec.id)

describe("parseCommandLine", () => {
  test("parses a command that takes no arguments", () => {
    const parsed = parseCommandLine("budget")
    expect(parsed.name).toBe("budget")
    expect(parsed.args).toEqual([])
    expect(parsed.value).toBe("")
    expect(parsed.argumentMode).toBe(false)
    expect(parsed.trailingSpace).toBe(false)
    expect(parsed.spec?.id).toBe("budget")
    expect(parsed.error).toBeNull()
  })

  test("parses a text argument and strips double quotes", () => {
    const parsed = parseCommandLine('filter "^src/(app|ui)/"')
    expect(parsed.name).toBe("filter")
    expect(parsed.args).toEqual(["^src/(app|ui)/"])
    expect(parsed.value).toBe("^src/(app|ui)/")
    expect(parsed.argumentMode).toBe(true)
    expect(parsed.error).toBeNull()
  })

  test("strips single quotes around a path with a space", () => {
    const parsed = parseCommandLine("open 'src/my file.ts'")
    expect(parsed.spec?.id).toBe("open")
    expect(parsed.args).toEqual(["src/my file.ts"])
    expect(parsed.error).toBeNull()
  })

  test("parses a number argument and rejects a non-number", () => {
    const good = parseCommandLine("line 42")
    expect(good.args).toEqual(["42"])
    expect(good.error).toBeNull()

    const bad = parseCommandLine("line 4x")
    expect(bad.error?.code).toBe("invalid-args")

    const extra = parseCommandLine("line 4 2")
    expect(extra.error?.code).toBe("invalid-args")
  })

  test("a number command with no argument is a typed error", () => {
    const parsed = parseCommandLine("line")
    expect(parsed.error?.code).toBe("missing-args")
  })

  test("a trailing space opens argument mode without arguments", () => {
    const open = parseCommandLine("filter ")
    expect(open.args).toEqual([])
    expect(open.argumentMode).toBe(true)
    expect(open.trailingSpace).toBe(true)
    expect(open.error).toBeNull()

    const closed = parseCommandLine("filter")
    expect(closed.argumentMode).toBe(false)
    expect(closed.trailingSpace).toBe(false)
  })

  test("accepts a leading colon and surrounding whitespace", () => {
    const parsed = parseCommandLine("  :theme light  ")
    expect(parsed.name).toBe("theme")
    expect(parsed.args).toEqual(["light"])
    expect(parsed.error).toBeNull()
  })

  test("looks commands up case-insensitively", () => {
    const parsed = parseCommandLine("THEME light")
    expect(parsed.name).toBe("theme")
    expect(parsed.spec?.id).toBe("theme")
  })

  test("an empty line is a typed error", () => {
    for (const input of ["", "   ", ":"]) {
      const parsed = parseCommandLine(input)
      expect({ input, code: parsed.error?.code }).toEqual({ input, code: "empty" })
    }
  })

  test("an unknown command suggests the nearest name within two edits", () => {
    const near = parseCommandLine("filtre")
    expect(near.error?.code).toBe("unknown")
    expect(near.error?.suggestion).toBe("filter")
    expect(near.spec).toBeNull()

    const far = parseCommandLine("zzzz")
    expect(far.error?.code).toBe("unknown")
    expect(far.error?.suggestion).toBeUndefined()
  })

  test("nearestCommand only suggests names within two edits", () => {
    expect(nearestCommand("filtre")).toBe("filter")
    expect(nearestCommand("filterr")).toBe("filter")
    expect(nearestCommand("qqqqq")).toBeNull()
  })

  test("an unterminated quote is a typed error", () => {
    const parsed = parseCommandLine('filter "foo')
    expect(parsed.error?.code).toBe("unclosed-quote")
    expect(parsed.error?.message).toContain("unterminated")
  })

  test("a command that takes no arguments rejects arguments", () => {
    const parsed = parseCommandLine("budget 3")
    expect(parsed.error?.code).toBe("unexpected-args")
  })

  test("an empty quoted argument is kept as one empty value", () => {
    const parsed = parseCommandLine('filter ""')
    expect(parsed.args).toEqual([""])
    expect(parsed.value).toBe("")
    expect(parsed.error).toBeNull()
  })
})

describe("completeCommand", () => {
  test("completes a prefix and appends a space for an argument command", () => {
    const completions = completeCommand("filt")
    expect(ids(completions)).toEqual(["filter"])
    expect(completions[0].completed).toBe("filter ")
  })

  test("completes whitespace as a text-argument command", () => {
    const completions = completeCommand("whites")
    expect(ids(completions)).toEqual(["whitespace"])
    expect(completions[0].args).toBe("text")
    expect(completions[0].completed).toBe("whitespace ")
  })

  test("does not pad a command that takes no arguments", () => {
    expect(completeCommand("budget")[0].completed).toBe("budget")
  })

  test("completion is case-insensitive", () => {
    const completions = completeCommand("THE")
    expect(completions[0].id).toBe("theme")
    expect(completions[0].completed).toBe("theme ")
  })

  test("an empty input completes every command", () => {
    expect(completeCommand("").length).toBe(DEFAULT_COMMANDS.length)
  })

  test("a miss and a typed argument both complete nothing", () => {
    expect(completeCommand("zzz")).toEqual([])
    expect(completeCommand("filter ^src")).toEqual([])
  })
})

describe("commandHistory", () => {
  test("pushes entries and ignores blanks", () => {
    let history = commandHistory()
    history = historyPush(history, "")
    history = historyPush(history, "   ")
    history = historyPush(history, "budget")
    expect(historyValue(history)).toBe("")
    expect(history.entries).toEqual(["budget"])
  })

  test("drops consecutive duplicates but keeps a later repeat", () => {
    let history = commandHistory()
    for (const entry of ["a", "a", "b", "b", "a"]) history = historyPush(history, entry)
    expect(history.entries).toEqual(["a", "b", "a"])
  })

  test("bounds the history at one hundred entries", () => {
    let history = commandHistory()
    for (let i = 0; i < 120; i++) history = historyPush(history, `command ${i}`)
    expect(history.entries.length).toBe(HISTORY_LIMIT)
    expect(history.entries[0]).toBe("command 20")
    expect(history.entries[HISTORY_LIMIT - 1]).toBe("command 119")
  })

  test("walks up, then down, and restores the draft", () => {
    let history = commandHistory()
    for (const entry of ["a", "b", "c"]) history = historyPush(history, entry)

    history = historyUp(history, "draft")
    expect(historyValue(history)).toBe("c")
    history = historyUp(history)
    expect(historyValue(history)).toBe("b")
    history = historyDown(history)
    expect(historyValue(history)).toBe("c")
    history = historyDown(history)
    expect(historyValue(history)).toBe("draft")
    expect(history.cursor).toBe(-1)
  })

  test("stops at both ends", () => {
    let history = commandHistory()
    history = historyUp(history, "draft")
    expect(historyValue(history)).toBe("draft")
    history = historyDown(history)
    expect(historyValue(history)).toBe("draft")

    history = historyPush(history, "only")
    history = historyUp(history)
    const top = historyUp(history)
    expect(top.cursor).toBe(0)
    expect(historyValue(top)).toBe("only")
  })
})

describe("expandSequence", () => {
  test("splits on semicolons outside quotes", () => {
    const result = expandSequence('filter "a;b"; theme light')
    expect(result.parts).toEqual(['filter "a;b"', "theme light"])
    expect(result.truncated).toBe(false)
    expect(result.error).toBeNull()
  })

  test("drops empty parts and trims each command", () => {
    expect(expandSequence("budget;;quit;").parts).toEqual(["budget", "quit"])
  })

  test("an empty sequence is empty, not an error", () => {
    expect(expandSequence("   ").parts).toEqual([])
    expect(expandSequence("").error).toBeNull()
  })

  test("caps a sequence at ten commands and reports the cap", () => {
    const input = Array.from({ length: SEQUENCE_LIMIT + 2 }, () => "budget").join(";")
    const result = expandSequence(input)
    expect(result.parts.length).toBe(SEQUENCE_LIMIT)
    expect(result.truncated).toBe(true)
    expect(result.error?.code).toBe("too-many")
    expect(result.error?.message).toContain("10")
  })

  test("an unterminated quote in a sequence is a typed error", () => {
    expect(expandSequence('theme "light; quit').error?.code).toBe("unclosed-quote")
  })
})

describe("registry parity", () => {
  test("every palette command has a registry entry", () => {
    const registered = new Set(ids(DEFAULT_COMMANDS))
    for (const command of PALETTE_COMMANDS) {
      expect({ id: command.id, found: registered.has(command.id) }).toEqual({ id: command.id, found: true })
    }
  })

  test("every registry id maps to a palette command or a documented argument action", () => {
    const palette = new Set(ids(PALETTE_COMMANDS))
    const argumentActions = new Set(["send", "theme", "mark", "jump", "open", "line"])
    for (const spec of DEFAULT_COMMANDS) {
      expect({ id: spec.id, mapped: palette.has(spec.id) || argumentActions.has(spec.id) }).toEqual({
        id: spec.id,
        mapped: true,
      })
    }
  })

  test("registry ids are unique and every command has a label", () => {
    expect(new Set(ids(DEFAULT_COMMANDS)).size).toBe(DEFAULT_COMMANDS.length)
    for (const spec of DEFAULT_COMMANDS) {
      expect({ id: spec.id, labelled: spec.label.length > 0 }).toEqual({ id: spec.id, labelled: true })
    }
  })

  test("every argument command declares its argument kind", () => {
    const kind = (id: string) => DEFAULT_COMMANDS.find((spec) => spec.id === id)?.args
    expect(kind("filter")).toBe("text")
    expect(kind("search")).toBe("text")
    expect(kind("theme")).toBe("text")
    expect(kind("export")).toBe("text")
    expect(kind("whitespace")).toBe("text")
    expect(kind("mark")).toBe("text")
    expect(kind("jump")).toBe("text")
    expect(kind("open")).toBe("path")
    expect(kind("line")).toBe("number")
    expect(kind("send")).toBe("none")
  })

  test("a spec can point at a different dispatch target", () => {
    expect(actionFor({ id: "alias", label: "an alias", run: "budget" })).toBe("budget")
    expect(actionFor({ id: "budget", label: "review budget" })).toBe("budget")
  })
})
