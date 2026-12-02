export type TicketKind = "jira" | "github" | "linear" | "generic"

export type Ticket = { key: string; kind: TicketKind }

export type TicketRepo = { owner: string; repo: string }

export type TicketConfig = {
  jiraBase?: string
  github?: TicketRepo
  linearBase?: string
  genericBase?: string
}

export type TicketContext = {
  branch?: string
  commits?: readonly string[]
  body?: string
}

export type OpenCommand = { file: string; args: string[] }
export type OpenRunner = (command: OpenCommand) => Promise<number>

export const MAX_TICKETS = 20
const MAX_HEADER_TICKETS = 5
const SEPARATOR = " · "
const KEY_BODY = "([A-Za-z][A-Za-z0-9]*[A-Za-z])-(\\d{1,6})(?!-\\d)"
const KEY_PATTERN = new RegExp(`\\b${KEY_BODY}\\b`, "g")
const KEY_SEGMENT = new RegExp(`^${KEY_BODY}$`)
const HASH_PATTERN = /(?<![\w/#&-])#([1-9]\d{0,5})(?![\w-])/g
const URL_PATTERN = /\bhttps?:\/\/[^\s<>"'`]+/gi
const DENIED_PREFIXES = new Set([
  "AES",
  "AMD",
  "ANSI",
  "ARM",
  "CVE",
  "CWE",
  "ECMA",
  "ES",
  "GPT",
  "HDMI",
  "HTTP",
  "HTTPS",
  "IEEE",
  "IEC",
  "IMAP",
  "ISO",
  "MD5",
  "MR",
  "NVME",
  "PCI",
  "PR",
  "RFC",
  "RSA",
  "SATA",
  "SHA",
  "SMTP",
  "SQL",
  "SSL",
  "TLS",
  "USB",
  "UTF",
])

type Candidate = { ticket: Ticket; index: number; rank: number }
type Span = { start: number; end: number }

function keyFrom(prefix: string, digits: string): string | null {
  if (DENIED_PREFIXES.has(prefix.toUpperCase())) return null
  return `${prefix.toUpperCase()}-${digits}`
}

function keyInSegment(segment: string): string | null {
  const match = KEY_SEGMENT.exec(segment)
  if (match === null) return null
  return keyFrom(match[1], match[2])
}

function insideSpan(index: number, spans: Span[]): boolean {
  return spans.some((span) => index >= span.start && index < span.end)
}

function countOf(text: string, char: string): number {
  return text.split(char).length - 1
}

function trimUrl(raw: string): string {
  let text = raw
  for (;;) {
    const last = text.at(-1)
    if (last === undefined) return text
    if (".,;:!?".includes(last)) {
      text = text.slice(0, -1)
      continue
    }
    if (last === ")" && countOf(text, "(") < countOf(text, ")")) {
      text = text.slice(0, -1)
      continue
    }
    if (last === "]" && countOf(text, "[") < countOf(text, "]")) {
      text = text.slice(0, -1)
      continue
    }
    return text
  }
}

function firstKeyIn(segments: readonly string[]): string | null {
  for (let index = segments.length - 1; index >= 0; index--) {
    const key = keyInSegment(segments[index])
    if (key !== null) return key
  }
  return null
}

function keyInQuery(url: URL): string | null {
  for (const value of url.searchParams.values()) {
    const key = keyInSegment(value)
    if (key !== null) return key
  }
  return null
}

function ticketFromUrl(raw: string): Ticket | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null

  const host = url.hostname.toLowerCase()
  const segments = url.pathname.split("/").filter((segment) => segment.length > 0)

  if (host === "github.com" || host === "www.github.com") {
    if (segments.length < 4) return null
    if (segments[2] !== "issues" && segments[2] !== "pull") return null
    if (!/^\d+$/.test(segments[3])) return null
    return { key: `#${Number(segments[3])}`, kind: "github" }
  }

  if (host === "linear.app" || host.endsWith(".linear.app")) {
    const issueAt = segments.indexOf("issue")
    const key = issueAt >= 0 ? keyInSegment(segments[issueAt + 1] ?? "") : null
    const found = key ?? firstKeyIn(segments) ?? keyInQuery(url)
    return found === null ? null : { key: found, kind: "linear" }
  }

  if (host.endsWith(".atlassian.net")) {
    const browseAt = segments.indexOf("browse")
    const key = browseAt >= 0 ? keyInSegment(segments[browseAt + 1] ?? "") : null
    const found = key ?? firstKeyIn(segments) ?? keyInQuery(url)
    return found === null ? null : { key: found, kind: "jira" }
  }

  const found = firstKeyIn(segments) ?? keyInQuery(url)
  return found === null ? null : { key: found, kind: "generic" }
}

/** A key seen in a url outranks the bare form, but the earliest position keeps the order. */
function mergeCandidates(candidates: Candidate[]): Ticket[] {
  const byKey = new Map<string, Candidate>()
  for (const candidate of candidates) {
    const existing = byKey.get(candidate.ticket.key)
    if (existing === undefined) {
      byKey.set(candidate.ticket.key, { ...candidate })
      continue
    }
    if (candidate.rank > existing.rank) existing.ticket = candidate.ticket
    existing.rank = Math.max(existing.rank, candidate.rank)
    existing.index = Math.min(existing.index, candidate.index)
  }
  return [...byKey.values()]
    .sort((first, second) => first.index - second.index)
    .map((candidate) => candidate.ticket)
}

export function extractTickets(text: string): Ticket[] {
  if (text.trim() === "") return []

  const candidates: Candidate[] = []
  const spans: Span[] = []

  for (const match of text.matchAll(URL_PATTERN)) {
    const start = match.index ?? 0
    const raw = trimUrl(match[0])
    spans.push({ start, end: start + match[0].length })
    const ticket = ticketFromUrl(raw)
    if (ticket !== null) candidates.push({ ticket, index: start, rank: 2 })
  }

  for (const match of text.matchAll(KEY_PATTERN)) {
    const index = match.index ?? 0
    if (insideSpan(index, spans)) continue
    const key = keyFrom(match[1], match[2])
    if (key === null) continue
    candidates.push({ ticket: { key, kind: "jira" }, index, rank: 0 })
  }

  for (const match of text.matchAll(HASH_PATTERN)) {
    const index = match.index ?? 0
    if (insideSpan(index, spans)) continue
    candidates.push({ ticket: { key: `#${match[1]}`, kind: "github" }, index, rank: 1 })
  }

  return mergeCandidates(candidates)
}

function trimBase(base: string): string {
  return base.replace(/\/+$/, "")
}

function ticketUrl(ticket: Ticket, config: TicketConfig): string | null {
  switch (ticket.kind) {
    case "jira": {
      if (config.jiraBase === undefined) return null
      const base = trimBase(config.jiraBase)
      if (base === "") return null
      return base.endsWith("/browse") ? `${base}/${ticket.key}` : `${base}/browse/${ticket.key}`
    }
    case "github": {
      if (config.github === undefined) return null
      const number = /^#(\d+)$/.exec(ticket.key)
      if (number === null) return null
      return `https://github.com/${config.github.owner}/${config.github.repo}/issues/${number[1]}`
    }
    case "linear": {
      if (config.linearBase === undefined) return null
      const base = trimBase(config.linearBase)
      if (base === "") return null
      return `${base}/issue/${ticket.key}`
    }
    case "generic": {
      if (config.genericBase === undefined) return null
      const base = trimBase(config.genericBase)
      if (base === "") return null
      return `${base}/${ticket.key}`
    }
  }
}

export function ticketUrls(tickets: readonly Ticket[], config: TicketConfig): string[] {
  return tickets.flatMap((ticket) => {
    const url = ticketUrl(ticket, config)
    return url === null ? [] : [url]
  })
}

/** The header line only carries keys the reviewer can open, so it matches `g t`. */
export function ticketLine(tickets: readonly Ticket[], config: TicketConfig): string {
  const keys = tickets.filter((ticket) => ticketUrl(ticket, config) !== null).map((ticket) => ticket.key)
  if (keys.length === 0) return ""
  const shown = keys.slice(0, MAX_HEADER_TICKETS)
  const rest = keys.length - shown.length
  return rest > 0 ? `${shown.join(SEPARATOR)} +${rest}` : shown.join(SEPARATOR)
}

export function ticketsFromContext(context: TicketContext): Ticket[] {
  const sources: string[] = [context.branch ?? "", ...(context.commits ?? []), context.body ?? ""]
  const seen = new Set<string>()
  const tickets: Ticket[] = []
  for (const source of sources) {
    for (const ticket of extractTickets(source)) {
      if (seen.has(ticket.key)) continue
      seen.add(ticket.key)
      tickets.push(ticket)
      if (tickets.length >= MAX_TICKETS) return tickets
    }
  }
  return tickets
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function baseUrl(value: unknown): string | null {
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  if (trimmed === "") return null
  try {
    const url = new URL(trimmed)
    if (url.protocol !== "http:" && url.protocol !== "https:") return null
    if (url.hostname === "") return null
    return `${url.origin}${url.pathname.replace(/\/+$/, "")}`
  } catch {
    return null
  }
}

const REPO_PART = /^[A-Za-z0-9._-]+$/

function githubRepo(value: unknown): TicketRepo | null {
  if (typeof value === "string") {
    const [owner, repo, extra] = value.split("/")
    if (extra !== undefined) return null
    return githubRepo({ owner, repo })
  }
  if (!isRecord(value)) return null
  const { owner, repo } = value
  if (typeof owner !== "string" || typeof repo !== "string") return null
  if (!REPO_PART.test(owner) || !REPO_PART.test(repo)) return null
  return { owner, repo }
}

export function parseTicketConfig(json: unknown): TicketConfig {
  let value: unknown = json
  if (typeof value === "string") {
    try {
      value = JSON.parse(value)
    } catch {
      return {}
    }
  }
  if (!isRecord(value)) return {}

  const config: TicketConfig = {}
  const jiraBase = baseUrl(value.jiraBase)
  if (jiraBase !== null) config.jiraBase = jiraBase
  const linearBase = baseUrl(value.linearBase)
  if (linearBase !== null) config.linearBase = linearBase
  const genericBase = baseUrl(value.genericBase)
  if (genericBase !== null) config.genericBase = genericBase
  const github = githubRepo(value.github)
  if (github !== null) config.github = github
  return config
}

function httpUrl(text: string): string | null {
  const trimmed = text.trim()
  if (trimmed === "") return null
  try {
    const url = new URL(trimmed)
    if (url.protocol !== "http:" && url.protocol !== "https:") return null
    if (url.hostname === "") return null
    return url.toString()
  } catch {
    return null
  }
}

function openerCommand(url: string): OpenCommand {
  if (process.platform === "darwin") return { file: "open", args: [url] }
  if (process.platform === "win32") return { file: "cmd", args: ["/c", "start", "", url] }
  return { file: "xdg-open", args: [url] }
}

async function spawnOpen(command: OpenCommand): Promise<number> {
  try {
    const proc = Bun.spawn([command.file, ...command.args], {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    })
    return await proc.exited
  } catch {
    return 127
  }
}

export async function openTicket(url: string, run: OpenRunner = spawnOpen): Promise<boolean> {
  const target = httpUrl(url)
  if (target === null) return false
  return (await run(openerCommand(target))) === 0
}
