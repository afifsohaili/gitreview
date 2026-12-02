export const INDEX_VERSION = 1
export const MAX_FILE_TOKENS = 64
export const MAX_TOKEN_FILES = 512
export const QUERY_LIMIT = 50

const TOKEN_EXACT = 10
const TOKEN_PREFIX = 7
const TOKEN_PREFIX_MIN = 4
const BASENAME_EXACT = 6
const BASENAME_PREFIX = 4
const BASENAME_PART = 2
const PATH_PART = 1

const BYTES_PER_CHAR = 2
const BYTES_PER_POSTING = 4
const ENTRY_OVERHEAD = 16

const WORD = /[\p{L}\p{N}_]+/gu

export type IndexSource = {
  path: string
  text?: string
}

/**
 * A plain, structured-clone-safe snapshot. `tokens` maps a lowercased word to
 * ascending file indices, built from the path and the text, so the worker can
 * answer a query without touching the diff again.
 */
export type FileIndex = {
  version: number
  paths: string[]
  basenames: string[]
  tokens: Record<string, number[]>
}

export type IndexChange = {
  path: string
  text?: string
  removed?: boolean
}

export type IndexResult = {
  path: string
  score: number
  reason: string
}

export type IndexQueryOptions = {
  limit?: number
}

export type IndexSummary = {
  files: number
  tokens: number
  postings: number
}

function wordsOf(text: string): string[] {
  return text.toLowerCase().match(WORD) ?? []
}

function basenameOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1).toLowerCase()
}

function fileWords(file: IndexSource): string[] {
  const seen = new Set<string>()
  const words: string[] = []
  for (const word of wordsOf(`${file.path}\n${file.text ?? ""}`)) {
    if (words.length >= MAX_FILE_TOKENS) break
    if (seen.has(word)) continue
    seen.add(word)
    words.push(word)
  }
  return words
}

function postingOf(tokens: Record<string, number[]>, token: string): number[] | undefined {
  return Object.hasOwn(tokens, token) ? tokens[token] : undefined
}

function setPosting(tokens: Record<string, number[]>, token: string, posting: number[]): void {
  Object.defineProperty(tokens, token, { value: posting, enumerable: true, configurable: true, writable: true })
}

export function buildIndex(files: readonly IndexSource[]): FileIndex {
  const paths: string[] = []
  const basenames: string[] = []
  const tokens = new Map<string, number[]>()

  files.forEach((file, index) => {
    paths.push(file.path)
    basenames.push(basenameOf(file.path))
    for (const word of fileWords(file)) {
      const posting = tokens.get(word)
      if (!posting) tokens.set(word, [index])
      else if (posting.length < MAX_TOKEN_FILES) posting.push(index)
    }
  })

  return { version: INDEX_VERSION, paths, basenames, tokens: Object.fromEntries(tokens) }
}

function queryTerms(terms: string | readonly string[]): string[] {
  const list = typeof terms === "string" ? [terms] : terms
  const seen = new Set<string>()
  const out: string[] = []
  for (const term of list) {
    for (const word of wordsOf(term)) {
      if (seen.has(word)) continue
      seen.add(word)
      out.push(word)
    }
  }
  return out
}

type Hit = { score: number; reason: string }

function hitsFor(index: FileIndex, term: string): Map<number, Hit> {
  const hits = new Map<number, Hit>()

  for (const token of Object.keys(index.tokens)) {
    if (token !== term && !token.startsWith(term)) continue
    const exact = token === term
    const score = exact ? TOKEN_EXACT : Math.max(TOKEN_PREFIX_MIN, TOKEN_PREFIX - (token.length - term.length))
    const reason = exact ? `token:${term}` : `prefix:${term}`
    for (const file of index.tokens[token]) {
      const hit = hits.get(file)
      if (!hit) hits.set(file, { score, reason })
      else if (score > hit.score) {
        hit.score = score
        hit.reason = reason
      }
    }
  }

  for (const [file, hit] of hits) {
    const basename = index.basenames[file] ?? ""
    const path = index.paths[file] ?? ""
    if (basename === term) {
      hit.score += BASENAME_EXACT
      hit.reason = `basename:${term}`
    } else if (basename.startsWith(term)) {
      hit.score += BASENAME_PREFIX
      hit.reason = `basename:${term}`
    } else if (basename.includes(term)) {
      hit.score += BASENAME_PART
      hit.reason = `basename:${term}`
    } else if (path.includes(term)) {
      hit.score += PATH_PART
      hit.reason = `path:${term}`
    }
  }

  return hits
}

/** Rank files whose index matches every term. Ties keep file order. */
export function queryIndex(
  index: FileIndex,
  terms: string | readonly string[],
  options: IndexQueryOptions = {},
): IndexResult[] {
  const wanted = queryTerms(terms)
  if (wanted.length === 0) return []
  const limit = options.limit ?? QUERY_LIMIT
  if (limit <= 0) return []

  const perTerm = wanted.map((term) => hitsFor(index, term))
  const [first, ...rest] = perTerm
  const ranked: { file: number; result: IndexResult }[] = []

  for (const [file, head] of first) {
    let score = head.score
    let best = head
    let missing = false
    for (const other of rest) {
      const hit = other.get(file)
      if (!hit) {
        missing = true
        break
      }
      score += hit.score
      if (hit.score > best.score) best = hit
    }
    if (missing) continue
    ranked.push({ file, result: { path: index.paths[file], score, reason: best.reason } })
  }

  ranked.sort((left, right) => right.result.score - left.result.score || left.file - right.file)
  return ranked.slice(0, limit).map((entry) => entry.result)
}

export function indexBytes(index: FileIndex): number {
  let bytes = ENTRY_OVERHEAD
  for (const path of index.paths) bytes += path.length * BYTES_PER_CHAR + ENTRY_OVERHEAD
  for (const basename of index.basenames) bytes += basename.length * BYTES_PER_CHAR + ENTRY_OVERHEAD
  for (const [token, posting] of Object.entries(index.tokens)) {
    bytes += token.length * BYTES_PER_CHAR + posting.length * BYTES_PER_POSTING + ENTRY_OVERHEAD
  }
  return bytes
}

export function indexSummary(index: FileIndex): IndexSummary {
  let tokens = 0
  let postings = 0
  for (const posting of Object.values(index.tokens)) {
    tokens += 1
    postings += posting.length
  }
  return { files: index.paths.length, tokens, postings }
}

/**
 * Change one file without re-tokenising the rest. Add and update append or
 * insert the file index; remove shifts every index above it down. A token list
 * already at MAX_TOKEN_FILES stays capped, so a change that would have promoted
 * a different file under a full rebuild can differ until the next rebuild.
 */
export function applyChange(index: FileIndex, change: IndexChange): FileIndex {
  const paths = index.paths.slice()
  const basenames = index.basenames.slice()
  const tokens: Record<string, number[]> = { ...index.tokens }
  const at = paths.indexOf(change.path)

  if (change.removed) {
    if (at === -1) return index
    paths.splice(at, 1)
    basenames.splice(at, 1)
    for (const token of Object.keys(tokens)) {
      const posting = tokens[token]
      if (posting[posting.length - 1] < at) continue
      const next = posting.flatMap((file) => (file === at ? [] : [file > at ? file - 1 : file]))
      if (next.length === 0) delete tokens[token]
      else setPosting(tokens, token, next)
    }
    return { version: index.version, paths, basenames, tokens }
  }

  const words = fileWords({ path: change.path, text: change.text })

  if (at === -1) {
    const file = paths.length
    paths.push(change.path)
    basenames.push(basenameOf(change.path))
    for (const word of words) {
      const posting = postingOf(tokens, word)
      if (!posting) setPosting(tokens, word, [file])
      else if (posting.length < MAX_TOKEN_FILES) setPosting(tokens, word, [...posting, file])
    }
    return { version: index.version, paths, basenames, tokens }
  }

  const wanted = new Set(words)
  for (const token of Object.keys(tokens)) {
    const posting = tokens[token]
    if (!posting.includes(at) || wanted.has(token)) continue
    const next = posting.filter((file) => file !== at)
    if (next.length === 0) delete tokens[token]
    else setPosting(tokens, token, next)
  }

  for (const word of words) {
    const posting = postingOf(tokens, word)
    if (!posting) {
      setPosting(tokens, word, [at])
      continue
    }
    if (posting.includes(at) || posting.length >= MAX_TOKEN_FILES) continue
    const next = posting.slice()
    let position = next.length
    while (position > 0 && next[position - 1] > at) position -= 1
    next.splice(position, 0, at)
    setPosting(tokens, word, next)
  }

  return { version: index.version, paths, basenames, tokens }
}

export type IndexRequest =
  | { type: "build"; id: number; files: readonly IndexSource[] }
  | { type: "query"; id: number; terms: string | readonly string[]; options?: IndexQueryOptions }
  | { type: "update"; id: number; change: IndexChange }
  | { type: "summary"; id: number }

export type IndexStateResponse = {
  type: "state"
  id: number
  summary: IndexSummary
  bytes: number
}

export type IndexResponse =
  | { type: "built"; id: number; summary: IndexSummary; bytes: number }
  | { type: "results"; id: number; results: IndexResult[] }
  | IndexStateResponse
  | { type: "error"; id: number; message: string }

export type HandleOutcome = {
  index: FileIndex | null
  response: IndexResponse
}

export function handleRequest(index: FileIndex | null, request: IndexRequest): HandleOutcome {
  if (request.type === "build") {
    const built = buildIndex(request.files)
    return {
      index: built,
      response: { type: "built", id: request.id, summary: indexSummary(built), bytes: indexBytes(built) },
    }
  }

  if (!index) {
    return {
      index: null,
      response: {
        type: "error",
        id: request.id,
        message: `handleRequest: ${request.type} before build: this worker holds no index. Send a build request first.`,
      },
    }
  }

  if (request.type === "query") {
    return {
      index,
      response: { type: "results", id: request.id, results: queryIndex(index, request.terms, request.options) },
    }
  }

  if (request.type === "update") {
    const updated = applyChange(index, request.change)
    return {
      index: updated,
      response: { type: "state", id: request.id, summary: indexSummary(updated), bytes: indexBytes(updated) },
    }
  }

  return {
    index,
    response: { type: "state", id: request.id, summary: indexSummary(index), bytes: indexBytes(index) },
  }
}

export type IndexTransport = {
  post: (message: IndexRequest) => void
  onMessage: (handler: (message: IndexResponse) => void) => void
}

export type Indexer = {
  build: (files: readonly IndexSource[]) => Promise<Extract<IndexResponse, { type: "built" }>>
  query: (terms: string | readonly string[], options?: IndexQueryOptions) => Promise<IndexResult[]>
  update: (change: IndexChange) => Promise<IndexStateResponse>
  summary: () => Promise<IndexSummary>
  close: () => void
}

/**
 * Main-thread client. Pass a real Worker as
 * `{ post: (message) => worker.postMessage(message), onMessage: (handler) =>
 * worker.addEventListener("message", (event) => handler(event.data)) }`,
 * or a queue in a test. Requests are correlated by id; one worker, one client.
 */
export function createIndexer(transport: IndexTransport): Indexer {
  let nextId = 1
  const pending = new Map<number, (response: IndexResponse) => void>()

  transport.onMessage((message) => {
    const resolve = pending.get(message.id)
    if (!resolve) return
    pending.delete(message.id)
    resolve(message)
  })

  const send = (make: (id: number) => IndexRequest): Promise<IndexResponse> => {
    const id = nextId
    nextId += 1
    return new Promise((resolve) => {
      pending.set(id, resolve)
      transport.post(make(id))
    })
  }

  const check = (response: IndexResponse): void => {
    if (response.type === "error") throw new Error(response.message)
  }

  return {
    async build(files) {
      const response = await send((id) => ({ type: "build", id, files }))
      check(response)
      if (response.type !== "built") {
        throw new Error(`createIndexer.build: expected a built response, got ${response.type}. Check the worker protocol.`)
      }
      return response
    },

    async query(terms, options) {
      const response = await send((id) => ({ type: "query", id, terms, options }))
      check(response)
      if (response.type !== "results") {
        throw new Error(`createIndexer.query: expected a results response, got ${response.type}. Check the worker protocol.`)
      }
      return response.results
    },

    async update(change) {
      const response = await send((id) => ({ type: "update", id, change }))
      check(response)
      if (response.type !== "state") {
        throw new Error(`createIndexer.update: expected a state response, got ${response.type}. Check the worker protocol.`)
      }
      return response
    },

    async summary() {
      const response = await send((id) => ({ type: "summary", id }))
      check(response)
      if (response.type !== "state") {
        throw new Error(`createIndexer.summary: expected a state response, got ${response.type}. Check the worker protocol.`)
      }
      return response.summary
    },

    close() {
      pending.clear()
    },
  }
}
