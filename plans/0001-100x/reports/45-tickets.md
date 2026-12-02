# 45 — Ticket links

Status: complete, gates green, one commit on `wave9/tickets`.

## What shipped

`src/tickets.ts` (new, 366 lines), pure except for one injectable opener, no
JSX, no new dependency:

- `extractTickets(text)` -> `Ticket[]` (`{ key, kind }`), ordered by first
  appearance and deduped by key.
  - `ABC-123` / `ENG-9` -> `kind: "jira"`, normalized to uppercase, matched
    case-insensitively because branch names are often lowercase.
  - `#456` -> `kind: "github"`, only at a word boundary.
  - `https://linear.app/<workspace>/issue/ENG-9[/slug]` -> `kind: "linear"`.
  - `https://<workspace>.atlassian.net/browse/PROJ-123` -> `kind: "jira"`.
  - Any other host whose path or query carries a key -> `kind: "generic"`.
  - A url outranks a bare key at the same key, so a bare `ENG-9` before a
    Linear url is reported as `linear`; the position stays the earliest one.
  - Keys inside a url are never re-read as prose.
  - False positives rejected: `UTF-8`, `utf-8`, `sha-1`, `SHA-1`, `sha-256`,
    `iso-8859-1`, `2024-01`, `CVE-2024-1234`, `gpt-4`, `x86-64`, `V1-2`,
    `X-9`, `HTTP-404`, `ES-2020`, `PR-12`, `##12`, `abc#8`, `# 9`, `#0`.
- `ticketUrls(tickets, config)` -> `string[]`, one url per resolvable ticket in
  ticket order. Bases are trimmed of trailing slashes; a jira base that already
  ends in `/browse` is not doubled. A ticket with no base is skipped, not an
  error.
- `ticketsFromContext({ branch, commits, body })` -> `Ticket[]`, branch first,
  then commit subjects in order, then body, deduped and capped at 20. Every
  field is optional.
- `ticketLine(tickets, config)` -> `PROJ-123 · #456`, up to five keys, then
  ` +N`. Only keys that resolve to a url are shown, so the header matches what
  `g t` can open. Empty when nothing resolves.
- `parseTicketConfig(json)` -> `TicketConfig`. Accepts a JSON string or an
  object; returns `{}` for invalid JSON, arrays, numbers, null and empty
  strings. Bases must parse as `http`/`https`, keep origin + path, drop query,
  hash and trailing slashes. `github` accepts `{ owner, repo }` or
  `"owner/repo"`; a slash, space or empty part drops it.
- `openTicket(url, run)` -> `Promise<boolean>`. Rejects non-`http(s)` input
  before the runner is called. The default runner spawns `open` on darwin,
  `xdg-open` elsewhere and `cmd /c start` on win32; tests always pass a seam.

## Tests

`test/tickets.test.ts` (new, 306 lines), 41 tests, 58 assertions:

- `extractTickets > extracts a key from a branch name`
- `extractTickets > normalizes a lowercase key to uppercase`
- `extractTickets > keeps the order of appearance and drops repeats`
- `extractTickets > reads a github number as #123`
- `extractTickets > reads a github issue url and ignores the trailing path`
- `extractTickets > reads a github pull url`
- `extractTickets > reads a linear url as a linear key`
- `extractTickets > reads a jira browse url as a jira key`
- `extractTickets > reads any other host with a key as generic`
- `extractTickets > lets a url override the kind of an earlier bare key`
- `extractTickets > rejects encoding, hash and date lookalikes`
- `extractTickets > rejects a hash that is not at a word boundary`
- `extractTickets > returns nothing for empty input`
- `extractTickets > does not treat a key inside a plain url as prose`
- `ticketUrls > builds a jira browse url`
- `ticketUrls > builds a jira url from a base that already ends in browse`
- `ticketUrls > builds a github issue url from the owner and repo`
- `ticketUrls > builds a linear issue url`
- `ticketUrls > builds a generic url`
- `ticketUrls > skips a ticket whose base is missing and keeps the rest`
- `ticketUrls > skips a github key that is not a number`
- `ticketUrls > returns nothing for no tickets or no config`
- `ticketUrls > trims a trailing slash from every base`
- `ticketsFromContext > merges branch, commits and body in that order`
- `ticketsFromContext > keeps the first occurrence when two sources repeat a key`
- `ticketsFromContext > caps the list at twenty`
- `ticketsFromContext > tolerates every field being absent`
- `ticketLine > joins the keys with a middle dot`
- `ticketLine > returns an empty line for no tickets`
- `ticketLine > drops a key that has no configured base`
- `ticketLine > caps a long line and counts the rest`
- `parseTicketConfig > reads the bases and strips trailing slashes`
- `parseTicketConfig > accepts a github owner and repo as one string`
- `parseTicketConfig > drops a base that is not http or https`
- `parseTicketConfig > drops a github owner or repo with a slash or a space`
- `parseTicketConfig > ignores junk keys and values`
- `parseTicketConfig > returns an empty config for invalid json and non-objects`
- `parseTicketConfig > accepts an object as well as a json string`
- `openTicket > passes the url to the opener seam`
- `openTicket > returns false when the opener exits non-zero`
- `openTicket > refuses a url that is not http or https without calling the opener`

## Red output

Before `src/tickets.ts` existed:

```
bun test v1.3.14 (0d9b296a)

test/tickets.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/tickets' from '/Users/afifsohaili/Projects/gitreview/.worktrees/w9-tickets/test/tickets.test.ts'
-------------------------------


 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [80.00ms]
```

First green run: 41 pass, 0 fail, 58 expect calls.

## Mutation checks

1. `keyFrom` prefix guard disabled (`if (false) return null`). 1 test red:
   `extractTickets > rejects encoding, hash and date lookalikes`.
2. Url-over-bare rank comparison inverted (`>` -> `<`). 1 test red:
   `extractTickets > lets a url override the kind of an earlier bare key`.
3. `MAX_HEADER_TICKETS` 5 -> 9. 1 test red:
   `ticketLine > caps a long line and counts the rest`.

All three restored; the file is green again.

## Gates

- `bun run typecheck`: clean.
- `bun test`: 1369 pass, 0 fail, 6614 assertions, 47 files.
- `bun run test/bench/bench.ts --check`: all inside budget.
  - parse 3.6 MB patch: 3.88 ms / 40 ms
  - rows: one file with 20 comments: 0.21 ms / 8 ms
  - row set: every file: 21.92 ms / 60 ms
  - keystroke: cached rebuild, 48k lines: 0.00 ms / 4 ms
  - rows: every file with 2 comments: 0.07 ms / 80 ms
  - maxLineWidth: every file: 0.16 ms / 20 ms
  - commentIndex: 2,000 comments: 0.08 ms / 5 ms
  - fuzzy: 1,000 paths, 3 chars: 0.38 ms / 12 ms
  - tree: every file: 0.16 ms / 10 ms

## Divergences

- A bare `ABC-123` is `jira`, not `linear`. The two share one shape and the
  text carries no evidence to tell them apart, so Linear is only claimed when a
  `linear.app` url is present. If the repo only uses Linear, set `linearBase`
  and a bare key still resolves as jira; the integrator can map bare keys to
  linear at the call site if that matters. Do not invent a team-prefix list.
- `ticketLine` filters to keys that have a configured base, per the config
  argument in the brief. A repo with no ticket config shows no header line.
  Use `extractTickets` for the full list.
- `ticketUrls` returns plain strings; the caller keeps the ticket list for the
  key labels. `openTicket` returns a boolean, not an error; on `false` the
  caller should say `cannot open <url>` and keep the line visible.
- The kind of a key is evidence-based per occurrence. Two urls for the same key
  on different hosts (e.g. a Jira link and a Linear link) keep the first
  occurrence's kind unless a later one outranks a bare key.
- Denylist matching is best-effort. `CLAUDE-3` or `WINDOWS-11` would still
  match; only prefixes listed in `DENIED_PREFIXES` are rejected.
- URLs are trimmed of trailing `. , ; : ! ?` and unmatched `)`/`]`, so a ticket
  url inside prose or markdown survives.

## App wiring (integrator)

`g t` is free: the two-key `pending() === "g"` block in `src/app.tsx` (around
line 1634) currently handles only `gg` and returns for every other key.

1. Import `extractTickets, parseTicketConfig, ticketLine, ticketsFromContext,
   ticketUrls, openTicket, type TicketConfig` from `./tickets`.
2. Read the slice from config: `parseTicketConfig(config().tickets)` needs
   `tickets?: unknown` added to `ConfigFile` in `src/config.ts` (shared file,
   not edited here) and to `ResolvedConfig` via `resolveConfig`.
3. There is no branch or commit-subject source in `src/app.tsx` today. Add two
   cheap reads at startup: `git branch --show-current` and
   `git log --format=%s -20` (or reuse `src/commits.ts` from workstream 44),
   then `const tickets = ticketsFromContext({ branch, commits, body: prBody })`.
4. Header: render `ticketLine(tickets(), ticketConfig())` in the header row next
   to the branch name; `Show when={...}` so an empty line takes no columns.
5. Key: in the `pending() === "g"` block, add
   `if (name === "t") { const url = ticketUrls(tickets(), ticketConfig())[0]; if (url) void openTicket(url); return setStatus(url ? \`opening ${url}\` : "no ticket link") }`.
   Opening is fire-and-forget; a failed open must not block the review.
6. Add `g t ticket` to the footer hints and the palette command list in
   `src/app.tsx`.

## Deliberately not done

- No `src/app.tsx`, `src/config.ts` or `src/ui/*` change; both are outside this
  workstream and `app.tsx` is shared.
- No GitLab or Bitbucket url patterns (workstream 46 owns GitLab).
- No ticket fetching, title lookup or status colours: extraction and opening
  only, no network.
- No clipboard copy; the opener is the only action.
