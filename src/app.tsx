/** @jsxImportSource @opentui/solid */
import { TextAttributes } from "@opentui/core"
import { useKeyboard, usePaste, useRenderer, useTerminalDimensions } from "@opentui/solid"
import { createMemo, createSignal, For, onMount, Show } from "solid-js"
import { watch } from "node:fs"
import type { DiffFile, DiffLine, FileStatus, Side } from "./types"
import { STATUS_MARK } from "./patch"
import { changeRuns, type Run } from "./highlight"
import { sliceRuns, sliceText } from "./text"
import { rankFiles } from "./fuzzy"
import { buildPrompt, makeComment, reanchor, type Comment } from "./comments"
import { buildTree, type TreeRow } from "./tree"
import { applyNoiseFilter, applyPathFilter, applyReviewedFilter, compilePathFilter } from "./filter"
import { loadDiff, type DiffOptions } from "./git"
import { listSessions, sendPrompt, sessionLabel, type Session } from "./opencode"
import { saveState, type Persisted } from "./state"

const C = {
  text: "#e6edf3",
  muted: "#8b949e",
  dim: "#6e7681",
  border: "#30363d",
  add: "#3fb950",
  addBg: "#0f2f1d",
  addChangedBg: "#1f6f3f",
  del: "#f85149",
  delBg: "#3a1416",
  delChangedBg: "#8b2a2f",
  hunk: "#58a6ff",
  hunkBg: "#101a26",
  accent: "#d29922",
  comment: "#e3b341",
  selected: "#1f2a37",
  error: "#f85149",
  panel: "#0d1117",
  reviewed: "#484f58",
}

const STATUS_COLOR: Record<FileStatus, string> = {
  added: C.add,
  deleted: C.del,
  modified: C.accent,
  renamed: C.hunk,
  binary: C.comment,
}

/**
 * In @opentui/solid 0.3.1 a span reads colours from `style`, not from `fg`/`bg`
 * props, and its types omit both — so every coloured run goes through here.
 */
const Span = (props: any) => {
  const { fg, bg, attributes, style, children, ...rest } = props
  return (
    <span {...rest} style={{ fg, bg, attributes, ...style }}>
      {children}
    </span>
  )
}

type TreeDir = Extract<TreeRow, { kind: "dir" }>
type TreeFile = Extract<TreeRow, { kind: "file" }>
type Row =
  | { kind: "hunk"; header: string }
  | { kind: "line"; line: DiffLine; runs: Run[] | null; comments: Comment[] }
  | { kind: "comment"; comment: Comment }
type LineRow = Extract<Row, { kind: "line" }>
type CommentRow = Extract<Row, { kind: "comment" }>

export type AppProps = {
  repo: string
  base: string
  options: DiffOptions
  initialFiles: DiffFile[]
  initialNote: string
  state: Persisted | null
}

const sideOf = (line: DiffLine): Side => (line.kind === "del" ? "old" : "new")
const numberOf = (line: DiffLine): number => (line.kind === "del" ? (line.oldNo ?? 0) : (line.newNo ?? 0))

function TreeDirView(props: { row: TreeDir }) {
  return (
    <text wrapMode="none">
      <Span fg={C.dim}>{"  ".repeat(props.row.depth)}</Span>
      <Span fg={C.hunk}>{props.row.collapsed ? "▸ " : "▾ "}</Span>
      <Span fg={C.text}>{props.row.name}/ </Span>
      <Span fg={C.muted}>{props.row.files}</Span>
      <Span fg={C.add}> +{props.row.additions}</Span>
      <Span fg={C.del}> -{props.row.deletions}</Span>
    </text>
  )
}

function TreeFileView(props: { row: TreeFile; current: boolean; reviewed: boolean; comments: number }) {
  const file = props.row.file
  return (
    <text wrapMode="none" bg={props.current ? C.selected : undefined}>
      <Span fg={C.dim}>{"  ".repeat(props.row.depth)}</Span>
      <Span fg={props.reviewed ? C.reviewed : STATUS_COLOR[file.status]}>{STATUS_MARK[file.status]}</Span>
      <Span fg={props.reviewed ? C.reviewed : props.current ? C.text : C.muted}> {file.path.split("/").pop()}</Span>
      <Span fg={props.reviewed ? C.reviewed : C.add}> +{file.additions}</Span>
      <Span fg={props.reviewed ? C.reviewed : C.del}> -{file.deletions}</Span>
      <Show when={props.comments > 0}>
        <Span fg={C.comment}> ●{props.comments}</Span>
      </Show>
    </text>
  )
}

function HunkView(props: { header: string }) {
  return (
    <text wrapMode="none" fg={C.hunk} bg={C.hunkBg}>
      {props.header}
    </text>
  )
}

function LineView(props: { line: DiffLine; runs: Run[] | null; selected: boolean; left: number; width: number }) {
  const line = props.line
  const background = line.kind === "add" ? C.addBg : line.kind === "del" ? C.delBg : undefined
  const changed = line.kind === "add" ? C.addChangedBg : C.delChangedBg
  const runs = () => (props.runs ? sliceRuns(props.runs, props.left, props.width) : null)
  return (
    <text wrapMode="none" bg={props.selected ? C.selected : background}>
      <Span fg={props.selected ? C.accent : C.dim}>{String(line.oldNo ?? "").padStart(4)}</Span>
      <Span fg={C.dim}> </Span>
      <Span fg={props.selected ? C.accent : C.muted}>{String(line.newNo ?? "").padStart(4)}</Span>
      <Span fg={C.dim}> </Span>
      <Span fg={line.kind === "add" ? C.add : line.kind === "del" ? C.del : C.muted}>
        {line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}
      </Span>
      <Show when={runs()} fallback={<Span fg={C.text}>{sliceText(line.text, props.left, props.width)}</Span>}>
        <For each={runs() ?? []}>
          {(run) => (
            <Span fg={C.text} bg={run.changed ? changed : undefined}>
              {run.text}
            </Span>
          )}
        </For>
      </Show>
    </text>
  )
}

function CommentView(props: { comment: Comment; selected: boolean }) {
  const sent = props.comment.status === "sent"
  const detached = props.comment.status === "detached"
  const colour = detached ? C.error : sent ? C.reviewed : C.comment
  return (
    <text wrapMode="none" bg={props.selected ? C.selected : undefined}>
      <Span fg={C.dim}>{"      "}</Span>
      <Span fg={colour}>
        {detached ? "✕ " : sent ? "✓ " : "● "}
        {props.comment.note}
        {detached ? "  (line gone)" : ""}
      </Span>
    </text>
  )
}

function pathSegments(path: string, indices: number[]): { text: string; hit: boolean }[] {
  const hits = new Set(indices)
  const out: { text: string; hit: boolean }[] = []
  for (let index = 0; index < path.length; index++) {
    const hit = hits.has(index)
    const last = out[out.length - 1]
    if (last && last.hit === hit) last.text += path[index]
    else out.push({ text: path[index], hit })
  }
  return out
}

export function App(props: AppProps) {
  const renderer = useRenderer()
  const dimensions = useTerminalDimensions()

  const [allFiles, setAllFiles] = createSignal<DiffFile[]>(props.initialFiles)
  const [noise, setNoise] = createSignal(props.state?.noiseFilter ?? false)
  const [hideReviewed, setHideReviewed] = createSignal(props.state?.hideReviewed ?? false)
  const [pathFilter, setPathFilter] = createSignal(props.state?.pathFilter ?? "")
  const [filtering, setFiltering] = createSignal(false)
  const [filterDraft, setFilterDraft] = createSignal("")
  const [comments, setComments] = createSignal<Comment[]>(
    reanchor(props.state?.comments ?? [], props.initialFiles),
  )
  const [reviewed, setReviewed] = createSignal<Set<string>>(new Set(props.state?.reviewed ?? []))
  const [collapsed, setCollapsed] = createSignal<Set<string>>(new Set(props.state?.collapsed ?? []))
  const [session, setSession] = createSignal<Session | null>(
    props.state?.sessionId
      ? { id: props.state.sessionId, title: props.state.sessionTitle, time: { updated: Date.now() } }
      : null,
  )

  const [currentPath, setCurrentPath] = createSignal(props.initialFiles[0]?.path ?? "")
  const [cursor, setCursor] = createSignal(0)
  const [top, setTop] = createSignal(0)
  const [left, setLeft] = createSignal(0)
  const [pending, setPending] = createSignal("")
  const [status, setStatus] = createSignal(props.initialNote)
  const [error, setError] = createSignal("")

  const [composer, setComposer] = createSignal<{ line: DiffLine } | null>(null)
  const [draft, setDraft] = createSignal("")
  const [goTo, setGoTo] = createSignal(false)
  const [goQuery, setGoQuery] = createSignal("")
  const [goCursor, setGoCursor] = createSignal(0)
  const [picker, setPicker] = createSignal(false)
  const [sessions, setSessions] = createSignal<Session[]>([])
  const [pickCursor, setPickCursor] = createSignal(0)
  const [loadingSessions, setLoadingSessions] = createSignal(false)
  const [watching, setWatching] = createSignal(false)

  let watcher: ReturnType<typeof watch> | null = null
  let watchTimer: ReturnType<typeof setTimeout> | null = null

  const view = () => Math.max(4, dimensions().height - 6)
  const treeWidth = () => Math.min(42, Math.max(26, Math.floor(dimensions().width * 0.3)))
  const contentWidth = () => Math.max(10, dimensions().width - treeWidth() - 4 - 9)
  const half = () => Math.max(1, Math.floor(view() / 2))

  const filterSource = () => (filtering() ? filterDraft() : pathFilter())
  const filterInvalid = () => filterSource().length > 0 && compilePathFilter(filterSource()) === null
  const files = createMemo(() =>
    applyPathFilter(
      applyReviewedFilter(applyNoiseFilter(allFiles(), noise()), reviewed(), hideReviewed()),
      filterSource(),
    ),
  )
  const tree = createMemo(() => buildTree(files(), collapsed()))
  const currentFile = createMemo(() => files().find((file) => file.path === currentPath()) ?? files()[0])
  const maxLine = createMemo(() => {
    const file = currentFile()
    if (!file) return 0
    let longest = 0
    for (const hunk of file.hunks) for (const line of hunk.lines) longest = Math.max(longest, line.text.length)
    return longest
  })
  const queued = createMemo(() => comments().filter((comment) => comment.status === "queued"))
  const detached = createMemo(() => comments().filter((comment) => comment.status === "detached"))

  const commentCount = (path: string) =>
    comments().filter((comment) => comment.path === path && comment.status !== "sent").length

  const rows = createMemo<Row[]>(() => {
    const file = currentFile()
    if (!file) return []
    const byLine = new Map<string, Comment[]>()
    for (const comment of comments()) {
      if (comment.path !== file.path) continue
      const key = `${comment.side}:${comment.line}`
      byLine.set(key, [...(byLine.get(key) ?? []), comment])
    }

    const out: Row[] = []
    for (const hunk of file.hunks) {
      out.push({ kind: "hunk", header: hunk.header })
      for (let i = 0; i < hunk.lines.length; i++) {
        const line = hunk.lines[i]
        let runs: Run[] | null = null
        if (line.kind === "del" && hunk.lines[i + 1]?.kind === "add") {
          runs = changeRuns(line.text, hunk.lines[i + 1].text)[0]
        } else if (line.kind === "add" && hunk.lines[i - 1]?.kind === "del") {
          runs = changeRuns(hunk.lines[i - 1].text, line.text)[1]
        }
        const attached = byLine.get(`${sideOf(line)}:${numberOf(line)}`) ?? []
        out.push({ kind: "line", line, runs, comments: attached })
        for (const comment of attached) out.push({ kind: "comment", comment })
      }
    }
    return out
  })

  const persist = () => {
    const target = session()
    void saveState({
      version: 1,
      repo: props.repo,
      sessionId: target?.id,
      sessionTitle: target?.title,
      comments: comments(),
      reviewed: [...reviewed()],
      collapsed: [...collapsed()],
      noiseFilter: noise(),
      hideReviewed: hideReviewed(),
      pathFilter: pathFilter(),
    })
  }

  const clamp = () => {
    if (cursor() >= rows().length) setCursor(Math.max(0, rows().length - 1))
    if (top() > Math.max(0, rows().length - view())) setTop(Math.max(0, rows().length - view()))
  }

  const move = (delta: number) => {
    if (rows().length === 0) return
    const next = Math.min(rows().length - 1, Math.max(0, cursor() + delta))
    setCursor(next)
    const margin = Math.min(3, Math.floor((view() - 1) / 2))
    if (next < top() + margin) setTop(Math.max(0, next - margin))
    if (next > top() + view() - 1 - margin) setTop(Math.max(0, next - view() + 1 + margin))
  }

  const selectFile = (path: string) => {
    if (path === currentPath()) return
    setCurrentPath(path)
    setCursor(0)
    setTop(0)
    setLeft(0)
  }

  const ensureSelection = () => {
    const list = files()
    if (list.some((file) => file.path === currentPath())) return
    const first = tree().find((row): row is TreeFile => row.kind === "file")
    setCurrentPath(first?.file.path ?? "")
    setCursor(0)
    setTop(0)
    setLeft(0)
  }

  const moveFile = (delta: number) => {
    const list = tree().filter((row): row is TreeFile => row.kind === "file")
    if (list.length === 0) return
    const index = list.findIndex((row) => row.file.path === currentFile()?.path)
    const next = Math.min(list.length - 1, Math.max(0, index + delta))
    selectFile(list[next].file.path)
  }

  const currentLine = (): DiffLine | null => {
    const row = rows()[cursor()]
    return row?.kind === "line" ? row.line : null
  }

  const currentComment = (): Comment | null => {
    const row = rows()[cursor()]
    return row?.kind === "comment" ? row.comment : null
  }

  const nearestLine = (): number => {
    const list = rows()
    for (let index = cursor(); index < list.length; index++) if (list[index].kind === "line") return index
    for (let index = cursor(); index >= 0; index--) if (list[index].kind === "line") return index
    return -1
  }

  const scrollLeft = (delta: number) => {
    const limit = Math.max(0, maxLine() - contentWidth() + 1)
    setLeft((value) => Math.max(0, Math.min(limit, delta === -Infinity ? 0 : value + delta)))
  }

  const currentDir = () => {
    const file = currentFile()?.path
    return file && file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : ""
  }

  const foldDir = (mode: "open" | "close" | "toggle") => {
    const dir = currentDir()
    if (!dir) return
    setCollapsed((set) => {
      const next = new Set(set)
      if (mode === "open") next.delete(dir)
      else if (mode === "close") next.add(dir)
      else if (next.has(dir)) next.delete(dir)
      else next.add(dir)
      return next
    })
    persist()
    setCursor(0)
    setTop(0)
  }

  const deleteComment = () => {
    const target = currentComment()
    if (!target) return setStatus("cursor is not on a comment")
    setComments((list) => list.filter((comment) => comment.id !== target.id))
    persist()
    setStatus("comment removed")
  }

  const openComposer = () => {
    const index = nearestLine()
    if (index < 0) return setStatus("nothing to comment on in this file")
    const line = (rows()[index] as LineRow).line
    setCursor(index)
    setDraft("")
    setComposer({ line })
  }

  const saveComposer = () => {
    const target = composer()
    if (!target) return
    const note = draft().trim()
    setComposer(null)
    if (!note) return
    const file = currentFile()
    if (!file) return
    setComments((list) => [
      ...list,
      makeComment({ path: file.path, side: sideOf(target.line), line: numberOf(target.line), quote: target.line.text, note }),
    ])
    persist()
    setStatus("comment queued")
  }

  const send = async (only?: Comment) => {
    if (only?.status === "detached") return setStatus("that comment lost its line — delete it or move it")
    const list = only ? [only] : queued()
    if (list.length === 0) return setStatus("nothing to send")
    const target = session()
    if (!target) {
      setStatus("no target session — press o")
      return void openPicker()
    }
    setError("")
    try {
      await sendPrompt(target.id, buildPrompt(list, { base: props.base, fileCount: files().length }))
      const ids = new Set(list.map((comment) => comment.id))
      setComments((all) => all.map((comment) => (ids.has(comment.id) ? { ...comment, status: "sent" } : comment)))
      persist()
      setStatus(`sent ${list.length} → ${target.title ?? target.id}`)
    } catch (caught) {
      setError((caught as Error).message)
    }
  }

  const openPicker = async () => {
    setPicker(true)
    setLoadingSessions(true)
    setError("")
    try {
      setSessions(await listSessions(props.repo))
      setPickCursor(0)
    } catch (caught) {
      setError((caught as Error).message)
      setSessions([])
    } finally {
      setLoadingSessions(false)
    }
  }

  const reload = async (reason: string) => {
    try {
      const { files: next, note } = await loadDiff(props.options)
      setAllFiles(next)
      setComments((list) => reanchor(list, next))
      if (!next.some((file) => file.path === currentPath())) setCurrentPath(next[0]?.path ?? "")
      clamp()
      setStatus([reason, note].filter(Boolean).join(" · "))
      persist()
    } catch (caught) {
      setError((caught as Error).message)
    }
  }

  const toggleWatch = () => {
    if (watching()) {
      watcher?.close()
      watcher = null
      setWatching(false)
      return setStatus("watch off")
    }
    try {
      watcher = watch(props.repo, { recursive: true }, (_event, filename) => {
        const name = String(filename ?? "")
        if (!name || name.startsWith(".git/") || name.includes("node_modules")) return
        if (watchTimer) clearTimeout(watchTimer)
        watchTimer = setTimeout(() => void reload("watched"), 600)
      })
      setWatching(true)
      setStatus("watch on")
    } catch (caught) {
      setError((caught as Error).message)
    }
  }

  const quit = () => {
    persist()
    watcher?.close()
    renderer.destroy()
    process.exit(0)
  }

  usePaste((event: any) => {
    const text = typeof event === "string" ? event : (event?.text ?? "")
    if (composer() && text) setDraft((value) => value + text)
  })

  useKeyboard(
    (key) => {
      const name = key.name
      // Terminals disagree on shift: some report "J", some "j" with shift.
      const upper = key.shift === true || (typeof key.sequence === "string" && /^[A-Z]$/.test(key.sequence))

      if (goTo()) {
        const move = (delta: number) => setGoCursor(Math.max(0, Math.min(goMatches().length - 1, goCursor() + delta)))
        if (name === "escape") {
          setGoTo(false)
          setGoQuery("")
          return
        }
        if (name === "return") {
          const hit = goMatches()[goCursor()]
          setGoTo(false)
          setGoQuery("")
          if (hit) {
            selectFile(hit.path)
            setStatus(hit.path)
          }
          return
        }
        if ((key.ctrl && (name === "n" || name === "j")) || name === "down") return move(1)
        if ((key.ctrl && (name === "p" || name === "k")) || name === "up") return move(-1)
        if (name === "backspace") {
          setGoQuery((value) => value.slice(0, -1))
          setGoCursor(0)
          return
        }
        if (key.ctrl && name === "u") {
          setGoQuery("")
          setGoCursor(0)
          return
        }
        if (name === "space") {
          setGoQuery((value) => value + " ")
          setGoCursor(0)
          return
        }
        if (key.sequence && key.sequence.length === 1 && !key.ctrl && !key.meta) {
          setGoQuery((value) => value + key.sequence)
          setGoCursor(0)
        }
        return
      }

      if (filtering()) {
        if (name === "escape") {
          setFiltering(false)
          setFilterDraft("")
          setStatus("filter unchanged")
          return
        }
        if (name === "return") {
          if (filterInvalid()) return setStatus("invalid regex — fix it or press escape")
          setFiltering(false)
          setPathFilter(filterDraft().trim())
          persist()
          ensureSelection()
          const source = filterDraft().trim()
          return setStatus(source ? `filter /${source}/` : "filter cleared")
        }
        if (name === "backspace") {
          setFilterDraft((value) => value.slice(0, -1))
          ensureSelection()
          return
        }
        if (key.ctrl && name === "u") {
          setFilterDraft("")
          ensureSelection()
          return
        }
        if (name === "space") {
          setFilterDraft((value) => value + " ")
          ensureSelection()
          return
        }
        if (key.sequence && key.sequence.length === 1 && !key.ctrl && !key.meta) {
          setFilterDraft((value) => value + key.sequence)
          ensureSelection()
        }
        return
      }

      if (composer()) {
        if (name === "escape") return setComposer(null)
        if (name === "return") return saveComposer()
        if (name === "backspace") return setDraft((value) => value.slice(0, -1))
        if (name === "space") return setDraft((value) => value + " ")
        if (key.sequence && key.sequence.length === 1 && !key.ctrl && !key.meta) {
          setDraft((value) => value + key.sequence)
        }
        return
      }

      if (picker()) {
        if (name === "escape" || name === "q") return setPicker(false)
        if (name === "j" || name === "down") return setPickCursor((i) => Math.min(Math.max(0, sessions().length - 1), i + 1))
        if (name === "k" || name === "up") return setPickCursor((i) => Math.max(0, i - 1))
        if (name === "return") {
          const chosen = sessions()[pickCursor()]
          if (chosen) {
            setSession(chosen)
            persist()
            setStatus(`target ${chosen.title ?? chosen.id}`)
          }
          setPicker(false)
        }
        return
      }

      if (key.ctrl && name === "c") return quit()

      // Two-key prefixes, as in vim: gg, dd, zo/zc/za.
      if (pending() === "g") {
        setPending("")
        if (name === "g" && !upper) return move(-rows().length)
        return
      }
      if (pending() === "d") {
        setPending("")
        if (name === "d") return deleteComment()
        return
      }
      if (pending() === "]" || pending() === "[") {
        const forward = pending() === "]"
        setPending("")
        if (name === "f" || name === "F") return moveFile(forward ? 1 : -1)
        return
      }
      if (pending() === "z") {
        setPending("")
        if (name === "o") return foldDir("open")
        if (name === "c") return foldDir("close")
        if (name === "a") return foldDir("toggle")
        return
      }

      if (key.ctrl && (name === "n" || name === "j")) return moveFile(1)
      if (key.ctrl && name === "p") {
        setGoTo(true)
        setGoQuery("")
        setGoCursor(0)
        return
      }
      if (key.ctrl && name === "k") return moveFile(-1)
      if (key.ctrl && (name === "f" || name === "d")) return move(half())
      if (key.ctrl && (name === "b" || name === "u")) return move(-half())
      if (key.ctrl && name === "e") return setTop((value) => Math.min(Math.max(0, rows().length - view()), value + 1))
      if (key.ctrl && name === "y") return setTop((value) => Math.max(0, value - 1))
      if (name === "pagedown") return move(view())
      if (name === "pageup") return move(-view())

      if (name === "slash" || key.sequence === "/") {
        setFiltering(true)
        setFilterDraft(pathFilter())
        return
      }
      if (name === "q") return quit()
      if (name === "j" || name === "down") return upper ? moveFile(1) : move(1)
      if (name === "k" || name === "up") return upper ? moveFile(-1) : move(-1)
      if (name === "g") return upper ? move(rows().length) : setPending("g")
      if (name === "G") return move(rows().length)
      if (name === "h" || name === "left") return scrollLeft(-4)
      if (name === "l" || name === "right") return scrollLeft(4)
      if (name === "0") return scrollLeft(-Infinity)
      if (name === "z") return setPending("z")
      if (name === "]" || name === "[") return setPending(name)
      if (name === "d") return setPending("d")
      if (name === "c" || name === "return") return openComposer()
      if (name === "s" || name === "S") {
        if (!upper) return void send()
        const target = currentComment()
        if (!target) return setStatus("cursor is not on a comment")
        return void send(target)
      }
      if (name === "o") return void openPicker()
      if (name === "r" || name === "R") {
        if (upper) return void reload("reloaded")
        const file = currentFile()
        if (!file) return
        const list = tree().filter((row): row is TreeFile => row.kind === "file")
        const index = list.findIndex((row) => row.file.path === file.path)
        const advanceTo = list[Math.min(list.length - 1, index + 1)]?.file.path
        setReviewed((set) => {
          const next = new Set(set)
          if (next.has(file.path)) next.delete(file.path)
          else next.add(file.path)
          return next
        })
        persist()
        if (advanceTo && advanceTo !== file.path) selectFile(advanceTo)
      }
      if (name === "v") {
        const next = !hideReviewed()
        setHideReviewed(next)
        persist()
        if (next) {
          const first = tree().find((row): row is TreeFile => row.kind === "file" && !reviewed().has(row.file.path))
          if (first) selectFile(first.file.path)
          else setStatus("every file is reviewed")
        }
        return setStatus(next ? "reviewed hidden" : "reviewed shown")
      }
      if (name === "f") {
        setNoise((value) => !value)
        persist()
        setCursor(0)
        setTop(0)
        setLeft(0)
        return setStatus(noise() ? "noise hidden" : "noise shown")
      }
      if (name === "w") return toggleWatch()
    },
    {},
  )

  onMount(() => {
    const first = tree().find((row): row is TreeFile => row.kind === "file")
    if (first) setCurrentPath(first.file.path)
    const index = rows().findIndex((row) => row.kind === "line")
    if (index > 0) setCursor(index)
  })

  const shownTree = createMemo(() => {
    const list = tree()
    const index = list.findIndex((row) => row.kind === "file" && row.file.path === currentFile()?.path)
    const start = Math.max(0, Math.min(index - Math.floor(view() / 2), Math.max(0, list.length - view())))
    return list.slice(start, start + view())
  })

  const shownRows = createMemo(() => rows().slice(top(), top() + view()))
  const goMatches = createMemo(() => rankFiles(goQuery(), files().map((file) => file.path), 40))
  const shownGo = createMemo(() => {
    const size = 8
    const start = Math.max(0, Math.min(goCursor() - 3, Math.max(0, goMatches().length - size)))
    return { list: goMatches().slice(start, start + size), start }
  })

  const shownSessions = createMemo(() => {
    const size = 9
    const start = Math.max(0, Math.min(pickCursor() - 4, Math.max(0, sessions().length - size)))
    return { list: sessions().slice(start, start + size), start }
  })

  return (
    <box flexDirection="column" width="100%" height="100%">
      <box flexDirection="row" flexGrow={1}>
        <box
          width={treeWidth()}
          border
          borderStyle="single"
          borderColor={C.border}
          title={` ${props.base} `}
          flexDirection="column"
        >
          <For each={shownTree()}>
            {(row) =>
              row.kind === "dir" ? (
                <TreeDirView row={row} />
              ) : (
                <TreeFileView
                  row={row}
                  current={row.file.path === currentFile()?.path}
                  reviewed={reviewed().has(row.file.path)}
                  comments={commentCount(row.file.path)}
                />
              )
            }
          </For>
        </box>

        <box flexGrow={1} border borderStyle="single" borderColor={C.border} flexDirection="column">
          <text wrapMode="none" attributes={TextAttributes.BOLD}>
            <Span fg={C.text}>{currentFile()?.path ?? "no changes"}</Span>
            <Show when={currentFile()}>
              <Span fg={STATUS_COLOR[currentFile()!.status]}>
                {"  "}
                {STATUS_MARK[currentFile()!.status]}
              </Span>
              <Span fg={C.add}> +{currentFile()!.additions}</Span>
              <Span fg={C.del}> -{currentFile()!.deletions}</Span>
              <Span fg={reviewed().has(currentFile()!.path) ? C.reviewed : C.muted}>
                {reviewed().has(currentFile()!.path) ? "  reviewed" : ""}
              </Span>
            </Show>
          </text>

          <For each={shownRows()}>
            {(row, index) =>
              row.kind === "hunk" ? (
                <HunkView header={row.header} />
              ) : row.kind === "comment" ? (
                <CommentView comment={row.comment} selected={top() + index() === cursor()} />
              ) : (
                <LineView
                  line={row.line}
                  runs={row.runs}
                  selected={top() + index() === cursor()}
                  left={left()}
                  width={contentWidth()}
                />
              )
            }
          </For>
        </box>
      </box>

      <box height={3} flexDirection="column" paddingLeft={1}>
        <text wrapMode="none">
          <Span fg={C.accent}>target </Span>
          <Span fg={session() ? C.text : C.muted}>{session() ? sessionLabel(session()!) : "none — press o"}</Span>
          <Span fg={C.muted}>
            {"   "}
            {files().length} files · {Math.min(cursor() + 1, rows().length)}/{rows().length} ·{" "}
            {queued().length} queued ·{" "}
            {detached().length} detached · {comments().filter((comment) => comment.status === "sent").length} sent
            {watching() ? " · watch" : ""}
            {noise() ? " · noise hidden" : ""}
            {hideReviewed() ? " · reviewed hidden" : ""}
            {pathFilter() ? ` · /${pathFilter()}/` : ""}
          </Span>
        </text>
        <Show
          when={error()}
          fallback={
            <text wrapMode="none" fg={C.dim}>
              j/k · ctrl+j/k file · ctrl+p go to file · ctrl+f/b · h/l · gg/G · / filter · c · dd · s send · o · r · zo/zc · f · v · q
            </text>
          }
        >
          <text wrapMode="none" fg={C.error}>
            {error()}
          </text>
        </Show>
        <text wrapMode="none" fg={C.dim}>
          {status()}
        </text>
      </box>

      <Show when={goTo()}>
        <box
          position="absolute"
          bottom={3}
          left={Math.floor(dimensions().width / 5)}
          right={Math.floor(dimensions().width / 5)}
          height={12}
          border
          borderStyle="single"
          borderColor={C.accent}
          backgroundColor={C.panel}
          title={` go to file · ${goMatches().length} `}
          flexDirection="column"
        >
          <text wrapMode="none">
            <Span fg={C.accent}>{"> "}</Span>
            <Span fg={C.text}>{goQuery()}</Span>
            <Span fg={C.accent}>▌</Span>
          </text>
          <For each={shownGo().list}>
            {(hit, index) => (
              <text
                wrapMode="none"
                bg={shownGo().start + index() === goCursor() ? C.selected : undefined}
              >
                <Span fg={shownGo().start + index() === goCursor() ? C.accent : C.muted}>
                  {shownGo().start + index() === goCursor() ? "▸ " : "  "}
                </Span>
                <For each={pathSegments(hit.path, hit.indices)}>
                  {(segment) => <Span fg={segment.hit ? C.accent : C.text}>{segment.text}</Span>}
                </For>
              </text>
            )}
          </For>
          <text wrapMode="none" fg={C.dim}>
            ctrl+n/p move · enter open · esc close
          </text>
        </box>
      </Show>

      <Show when={filtering()}>
        <box
          position="absolute"
          bottom={3}
          left={treeWidth()}
          right={1}
          height={3}
          border
          borderStyle="single"
          borderColor={filterInvalid() ? C.error : C.accent}
          backgroundColor={C.panel}
          title=" filter files by path regex "
          flexDirection="column"
        >
          <text wrapMode="none">
            <Span fg={C.accent}>{"/"}</Span>
            <Span fg={C.text}>{filterDraft()}</Span>
            <Span fg={C.accent}>▌</Span>
            <Span fg={filterInvalid() ? C.error : C.dim}>
              {filterInvalid() ? "  invalid regex" : `  ${files().length} match${files().length === 1 ? "" : "es"}`}
            </Span>
          </text>
        </box>
      </Show>

      <Show when={composer()}>
        <box
          position="absolute"
          bottom={3}
          left={treeWidth()}
          right={1}
          height={4}
          border
          borderStyle="single"
          borderColor={C.accent}
          backgroundColor={C.panel}
          title={` comment ${currentFile()?.path}:${numberOf(composer()!.line)} `}
          flexDirection="column"
        >
          <text wrapMode="none">
            <Span fg={C.accent}>{"> "}</Span>
            <Span fg={C.text}>{draft()}</Span>
            <Span fg={C.accent}>▌</Span>
          </text>
          <text wrapMode="none" fg={C.dim}>
            enter save · esc cancel · paste is literal
          </text>
        </box>
      </Show>

      <Show when={picker()}>
        <box
          position="absolute"
          bottom={3}
          left={Math.floor(dimensions().width / 4)}
          right={Math.floor(dimensions().width / 4)}
          height={12}
          border
          borderStyle="single"
          borderColor={C.accent}
          backgroundColor={C.panel}
          title={` opencode session · ${sessions().length} root${sessions().length === 1 ? "" : "s"} `}
          flexDirection="column"
        >
          <Show when={!loadingSessions()} fallback={<text fg={C.muted}>loading sessions…</text>}>
            <Show when={sessions().length > 0} fallback={<text fg={C.muted}>{error() || "no sessions in this repo"}</text>}>
              <For each={shownSessions().list}>
                {(item, index) => (
                  <text
                    wrapMode="none"
                    bg={shownSessions().start + index() === pickCursor() ? C.selected : undefined}
                  >
                    <Span fg={shownSessions().start + index() === pickCursor() ? C.accent : C.text}>
                      {shownSessions().start + index() === pickCursor() ? "▸ " : "  "}
                      {sessionLabel(item)}
                    </Span>
                    <Span fg={C.dim}> {item.id}</Span>
                  </text>
                )}
              </For>
            </Show>
          </Show>
          <text wrapMode="none" fg={C.dim}>
            j/k move · enter pick · esc close
          </text>
        </box>
      </Show>
    </box>
  )
}
