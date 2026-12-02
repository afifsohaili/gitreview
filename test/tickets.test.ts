import { describe, expect, it } from "bun:test"
import {
  extractTickets,
  openTicket,
  parseTicketConfig,
  ticketLine,
  ticketUrls,
  ticketsFromContext,
  type OpenCommand,
  type TicketConfig,
} from "../src/tickets"

const jira: TicketConfig = { jiraBase: "https://acme.atlassian.net" }
const github: TicketConfig = { github: { owner: "afifsohaili", repo: "gitreview" } }
const linear: TicketConfig = { linearBase: "https://linear.app/acme" }
const generic: TicketConfig = { genericBase: "https://tickets.example.com/t" }

describe("extractTickets", () => {
  it("extracts a key from a branch name", () => {
    expect(extractTickets("feature/PROJ-123-login")).toEqual([{ key: "PROJ-123", kind: "jira" }])
  })

  it("normalizes a lowercase key to uppercase", () => {
    expect(extractTickets("bugfix/proj-123-crash")).toEqual([{ key: "PROJ-123", kind: "jira" }])
  })

  it("keeps the order of appearance and drops repeats", () => {
    expect(extractTickets("PROJ-2 then ENG-9 then PROJ-2 again")).toEqual([
      { key: "PROJ-2", kind: "jira" },
      { key: "ENG-9", kind: "jira" },
    ])
  })

  it("reads a github number as #123", () => {
    expect(extractTickets("closes #456, not #0")).toEqual([{ key: "#456", kind: "github" }])
  })

  it("reads a github issue url and ignores the trailing path", () => {
    expect(extractTickets("https://github.com/o/r/issues/12/comments")).toEqual([
      { key: "#12", kind: "github" },
    ])
  })

  it("reads a github pull url", () => {
    expect(extractTickets("https://github.com/o/r/pull/7/files")).toEqual([
      { key: "#7", kind: "github" },
    ])
  })

  it("reads a linear url as a linear key", () => {
    expect(extractTickets("https://linear.app/acme/issue/ENG-9/fix-login")).toEqual([
      { key: "ENG-9", kind: "linear" },
    ])
  })

  it("reads a jira browse url as a jira key", () => {
    expect(extractTickets("https://acme.atlassian.net/browse/PROJ-123")).toEqual([
      { key: "PROJ-123", kind: "jira" },
    ])
  })

  it("reads any other host with a key as generic", () => {
    expect(extractTickets("https://tickets.example.com/browse/PROJ-1")).toEqual([
      { key: "PROJ-1", kind: "generic" },
    ])
  })

  it("lets a url override the kind of an earlier bare key", () => {
    expect(extractTickets("ENG-9 see https://linear.app/acme/issue/ENG-9/fix")).toEqual([
      { key: "ENG-9", kind: "linear" },
    ])
  })

  it("rejects encoding, hash and date lookalikes", () => {
    const text = [
      "UTF-8",
      "utf-8",
      "sha-1",
      "SHA-1",
      "sha-256",
      "iso-8859-1",
      "2024-01",
      "CVE-2024-1234",
      "gpt-4",
      "x86-64",
      "V1-2",
      "X-9",
      "HTTP-404",
      "ES-2020",
      "PR-12",
    ].join(" ")
    expect(extractTickets(text)).toEqual([])
  })

  it("rejects a hash that is not at a word boundary", () => {
    expect(extractTickets("##12 abc#8 # 9 #0")).toEqual([])
  })

  it("returns nothing for empty input", () => {
    expect(extractTickets("")).toEqual([])
    expect(extractTickets("   \n\t ")).toEqual([])
  })

  it("does not treat a key inside a plain url as prose", () => {
    expect(extractTickets("https://github.com/o/r/tree/PROJ-123")).toEqual([])
  })
})

describe("ticketUrls", () => {
  const ticket = (key: string, kind: "jira" | "github" | "linear" | "generic") => ({ key, kind })

  it("builds a jira browse url", () => {
    expect(ticketUrls([ticket("PROJ-123", "jira")], jira)).toEqual([
      "https://acme.atlassian.net/browse/PROJ-123",
    ])
  })

  it("builds a jira url from a base that already ends in browse", () => {
    expect(ticketUrls([ticket("PROJ-1", "jira")], { jiraBase: "https://acme.atlassian.net/browse/" })).toEqual([
      "https://acme.atlassian.net/browse/PROJ-1",
    ])
  })

  it("builds a github issue url from the owner and repo", () => {
    expect(ticketUrls([ticket("#456", "github")], github)).toEqual([
      "https://github.com/afifsohaili/gitreview/issues/456",
    ])
  })

  it("builds a linear issue url", () => {
    expect(ticketUrls([ticket("ENG-9", "linear")], linear)).toEqual([
      "https://linear.app/acme/issue/ENG-9",
    ])
  })

  it("builds a generic url", () => {
    expect(ticketUrls([ticket("PROJ-1", "generic")], generic)).toEqual([
      "https://tickets.example.com/t/PROJ-1",
    ])
  })

  it("skips a ticket whose base is missing and keeps the rest", () => {
    expect(ticketUrls([ticket("PROJ-1", "jira"), ticket("#7", "github")], github)).toEqual([
      "https://github.com/afifsohaili/gitreview/issues/7",
    ])
  })

  it("skips a github key that is not a number", () => {
    expect(ticketUrls([ticket("#abc", "github")], github)).toEqual([])
  })

  it("returns nothing for no tickets or no config", () => {
    expect(ticketUrls([], jira)).toEqual([])
    expect(ticketUrls([ticket("PROJ-1", "jira")], {})).toEqual([])
  })

  it("trims a trailing slash from every base", () => {
    expect(ticketUrls([ticket("ENG-9", "linear")], { linearBase: "https://linear.app/acme/" })).toEqual([
      "https://linear.app/acme/issue/ENG-9",
    ])
  })
})

describe("ticketsFromContext", () => {
  it("merges branch, commits and body in that order", () => {
    expect(
      ticketsFromContext({
        branch: "feature/PROJ-1-login",
        commits: ["PROJ-2 fix", "ENG-9 tweak #7"],
        body: "Closes #8 and PROJ-1",
      }),
    ).toEqual([
      { key: "PROJ-1", kind: "jira" },
      { key: "PROJ-2", kind: "jira" },
      { key: "ENG-9", kind: "jira" },
      { key: "#7", kind: "github" },
      { key: "#8", kind: "github" },
    ])
  })

  it("keeps the first occurrence when two sources repeat a key", () => {
    expect(
      ticketsFromContext({ branch: "#7", commits: ["#7 again"], body: "#7" }),
    ).toEqual([{ key: "#7", kind: "github" }])
  })

  it("caps the list at twenty", () => {
    const commits = Array.from({ length: 25 }, (_value, index) => `PROJ-${index + 1} commit`)
    const tickets = ticketsFromContext({ commits })
    expect(tickets).toHaveLength(20)
    expect(tickets[19]).toEqual({ key: "PROJ-20", kind: "jira" })
  })

  it("tolerates every field being absent", () => {
    expect(ticketsFromContext({})).toEqual([])
    expect(ticketsFromContext({ branch: "", commits: [], body: "" })).toEqual([])
  })
})

describe("ticketLine", () => {
  const ticket = (key: string, kind: "jira" | "github") => ({ key, kind })

  it("joins the keys with a middle dot", () => {
    expect(ticketLine([ticket("PROJ-123", "jira"), ticket("#456", "github")], { ...jira, ...github })).toBe(
      "PROJ-123 · #456",
    )
  })

  it("returns an empty line for no tickets", () => {
    expect(ticketLine([], jira)).toBe("")
  })

  it("drops a key that has no configured base", () => {
    expect(ticketLine([ticket("PROJ-1", "jira"), ticket("#7", "github")], github)).toBe("#7")
  })

  it("caps a long line and counts the rest", () => {
    const tickets = Array.from({ length: 7 }, (_value, index) => ticket(`PROJ-${index + 1}`, "jira" as const))
    expect(ticketLine(tickets, jira)).toBe("PROJ-1 · PROJ-2 · PROJ-3 · PROJ-4 · PROJ-5 +2")
  })
})

describe("parseTicketConfig", () => {
  it("reads the bases and strips trailing slashes", () => {
    expect(
      parseTicketConfig(
        '{"jiraBase":"https://acme.atlassian.net/","github":{"owner":"o","repo":"r"},"linearBase":"https://linear.app/acme/","genericBase":"https://t.example/t/"}',
      ),
    ).toEqual({
      jiraBase: "https://acme.atlassian.net",
      github: { owner: "o", repo: "r" },
      linearBase: "https://linear.app/acme",
      genericBase: "https://t.example/t",
    })
  })

  it("accepts a github owner and repo as one string", () => {
    expect(parseTicketConfig('{"github":"afifsohaili/gitreview"}')).toEqual({
      github: { owner: "afifsohaili", repo: "gitreview" },
    })
  })

  it("drops a base that is not http or https", () => {
    expect(
      parseTicketConfig('{"jiraBase":"ftp://x","linearBase":"javascript:alert(1)","genericBase":"file:///tmp"}'),
    ).toEqual({})
  })

  it("drops a github owner or repo with a slash or a space", () => {
    expect(parseTicketConfig('{"github":{"owner":"o/r","repo":"r"}}')).toEqual({})
    expect(parseTicketConfig('{"github":{"owner":"o","repo":"r r"}}')).toEqual({})
    expect(parseTicketConfig('{"github":{"owner":"","repo":"r"}}')).toEqual({})
  })

  it("ignores junk keys and values", () => {
    expect(parseTicketConfig('{"jiraBase":42,"extra":true,"github":[],"linearBase":null}')).toEqual({})
  })

  it("returns an empty config for invalid json and non-objects", () => {
    expect(parseTicketConfig("{not json")).toEqual({})
    expect(parseTicketConfig(null)).toEqual({})
    expect(parseTicketConfig([])).toEqual({})
    expect(parseTicketConfig(7)).toEqual({})
    expect(parseTicketConfig("")).toEqual({})
  })

  it("accepts an object as well as a json string", () => {
    expect(parseTicketConfig({ jiraBase: "https://acme.atlassian.net" })).toEqual({
      jiraBase: "https://acme.atlassian.net",
    })
  })
})

describe("openTicket", () => {
  const url = "https://acme.atlassian.net/browse/PROJ-1"

  it("passes the url to the opener seam", async () => {
    const calls: OpenCommand[] = []
    const ok = await openTicket(url, async (command) => {
      calls.push(command)
      return 0
    })
    expect(ok).toBe(true)
    expect(calls).toHaveLength(1)
    expect(calls[0].args.at(-1)).toBe(url)
    expect(["open", "xdg-open", "cmd"]).toContain(calls[0].file)
  })

  it("returns false when the opener exits non-zero", async () => {
    const ok = await openTicket(url, async () => 1)
    expect(ok).toBe(false)
  })

  it("refuses a url that is not http or https without calling the opener", async () => {
    const calls: OpenCommand[] = []
    const run = async (command: OpenCommand): Promise<number> => {
      calls.push(command)
      return 0
    }
    expect(await openTicket("javascript:alert(1)", run)).toBe(false)
    expect(await openTicket("file:///tmp/x", run)).toBe(false)
    expect(await openTicket("not a url", run)).toBe(false)
    expect(await openTicket("", run)).toBe(false)
    expect(calls).toHaveLength(0)
  })
})
