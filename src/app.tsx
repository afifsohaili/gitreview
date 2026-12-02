/** @jsxImportSource @opentui/solid */
import { TextAttributes } from "@opentui/core"
import { useKeyboard, usePaste, useRenderer, useTerminalDimensions } from "@opentui/solid"
import { createMemo, createSignal, For, onMount, Show } from "solid-js"
import { watch } from "node:fs"
import type { DiffFile, DiffLine, FileStatus, Side } from "./types"
import { STATUS_MARK } from "./patch"
import { changeRuns, type Run } from "./highlight"
import { buildPrompt, makeComment, reanchor, type Comment } from "./comments"
import { buildTree, type TreeRow } from "./tree"
import { applyNoiseFilter } from "./filter"
import { loadDiff, type DiffOptions } from "./git"
import { listSessions, sendPrompt, sessionLabel, type Session } from "./opencode"
import { saveState, type Persisted } from "./state"

const C = {
  text: "#d5d8da",
  muted: "#6b7280",
  dim: "#4b5563",
  border: "#2a2f36",
  add: "#7ee0a0",
  addBg: "#12351f",
  addChangedBg: "#1f5f38",
  del: "#f28b93",
  delBg: "#3a1518",
  delChangedBg: "#5c1f24",
  hunk: "#7aa2f7",
  accent: "#e0b341",
  comment: "#c9a86a",
  selected: "#1b2430",
  error: "#f28b93",
  panel: "#11151a",
}

/** Span props are missing from @opentui/solid 0.3.1's types; this is the one place that is cast. */
const Span = (props: any) => <span {...props} />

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
      <Span fg={props.reviewed ? C.dim : C.accent}>{STATUS_MARK[file.status]}</Span>
      <Span fg={props.current ? C.text : C.muted}> {file.path.split("/").pop()}</Span>
      <Span fg={C.add}> +{file.additions}</Span>
      <Span fg={C.del}> -{file.deletions}</Span>
      <Show when={props.comments > 0}>
        <Span fg={C.comment}> ●{props.comments}</Span>
      </Show>
    </text>
  )
}

function HunkView(props: { header: string }) {
  return (
    <text wrapMode="none" fg={C.hunk}>
      {props.header}
    </text>
  )
}

function LineView(props: { line: DiffLine; runs: Run[] | null; selected: boolean }) {
  const line = props.line
  const background = line.kind === "add" ? C.addBg : line.kind === "del" ? C.delBg : undefined
  const changed = line.kind === "add" ? C.addChangedBg : C.delChangedBg
  return (
    <text wrapMode="none" bg={props.selected ? C.selected : background}>
      <Span fg={C.dim}>
        {String(line.oldNo ?? "").padStart(4)} {String(line.newNo ?? "").padStart(4)}
      </Span>
      <Span fg={C.dim}> </Span>
      <Span fg={line.kind === "add" ? C.add : line.kind === "del" ? C.del : C.muted}>
        {line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}
      </Span>
      <Show when={props.runs} fallback={<Span fg={C.text}>{line.text}</Span>}>
        <For each={props.runs ?? []}>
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
  return (
    <text wrapMode="none" bg={props.selected ? C.selected : undefined}>
      <Span fg={C.dim}>{"      "}</Span>
      <Span fg={sent ? C.dim : C.comment}>
        {sent ? "✓ " : "● "}
        {props.comment.note}
        {props.comment.status === "detached" ? "  (detached)" : ""}
      </Span>
    </text>
  )
}

export function App(props: AppProps) {
  const renderer = useRenderer()
  const dimensions = useTerminalDimensions()

  const [allFiles, setAllFiles] = createSignal<DiffFile[]>(props.initialFiles)
  const [noise, setNoise] = createSignal(props.state?.noiseFilter ?? false)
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
  const [status, setStatus] = createSignal(props.initialNote)
  const [error, setError] = createSignal("")

  const [composer, setComposer] = createSignal<{ line: DiffLine } | null>(null)
  const [draft, setDraft] = createSignal("")
  const [picker, setPicker] = createSignal(false)
  const [sessions, setSessions] = createSignal<Session[]>([])
  const [pickCursor, setPickCursor] = createSignal(0)
  const [loadingSessions, setLoadingSessions] = createSignal(false)
  const [watching, setWatching] = createSignal(false)

  let watcher: ReturnType<typeof watch> | null = null
  let watchTimer: ReturnType<typeof setTimeout> | null = null

  const view = () => Math.max(4, dimensions().height - 6)
  const treeWidth = () => Math.min(42, Math.max(26, Math.floor(dimensions().width * 0.3)))

  const files = createMemo(() => applyNoiseFilter(allFiles(), noise()))
  const tree = createMemo(() => buildTree(files(), collapsed()))
  const currentFile = createMemo(() => files().find((file) => file.path === currentPath()) ?? files()[0])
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
    if (next < top()) setTop(next)
    if (next >= top() + view()) setTop(next - view() + 1)
  }

  const selectFile = (path: string) => {
    if (path === currentPath()) return
    setCurrentPath(path)
    setCursor(0)
    setTop(0)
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
      if (name === "q") return quit()
      if (name === "j" || name === "down") return upper ? moveFile(1) : move(1)
      if (name === "k" || name === "up") return upper ? moveFile(-1) : move(-1)
      if (name === "pagedown" || (key.ctrl && name === "d")) return move(view())
      if (name === "pageup" || (key.ctrl && name === "u")) return move(-view())
      if (name === "g" || name === "G") return move(upper ? rows().length : -rows().length)
      if (name === "return") return openComposer()
      if (name === "d") {
        const target = currentComment()
        if (!target) return setStatus("cursor is not on a comment")
        setComments((list) => list.filter((comment) => comment.id !== target.id))
        persist()
        return setStatus("comment removed")
      }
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
        setReviewed((set) => {
          const next = new Set(set)
          if (next.has(file.path)) next.delete(file.path)
          else next.add(file.path)
          return next
        })
        persist()
        if (watching()) return
        return moveFile(1)
      }
      if (name === "f") {
        setNoise((value) => !value)
        persist()
        setCursor(0)
        setTop(0)
        return setStatus(noise() ? "noise hidden" : "noise shown")
      }
      if (name === "h" || name === "l") {
        const path = currentFile()?.path
        if (!path || !path.includes("/")) return
        const dir = path.slice(0, path.lastIndexOf("/"))
        setCollapsed((set) => {
          const next = new Set(set)
          if (name === "l") next.delete(dir)
          else if (next.has(dir)) next.delete(dir)
          else next.add(dir)
          return next
        })
        persist()
        setCursor(0)
        setTop(0)
        return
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
              <Span fg={C.muted}>
                {"  "}
                {STATUS_MARK[currentFile()!.status as FileStatus]} +{currentFile()!.additions} -
                {currentFile()!.deletions}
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
                <LineView line={row.line} runs={row.runs} selected={top() + index() === cursor()} />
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
            {files().length} files · {queued().length} queued ·{" "}
            {detached().length} detached · {comments().filter((comment) => comment.status === "sent").length} sent
            {watching() ? " · watch" : ""}
            {noise() ? " · noise hidden" : ""}
          </Span>
        </text>
        <Show
          when={error()}
          fallback={
            <text wrapMode="none" fg={C.dim}>
              j/k line · J/K file · h/l dir · enter comment · s send queued · S send one · o session · r reviewed · f
              noise · R reload · w watch · q quit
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
