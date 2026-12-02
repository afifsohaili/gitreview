/** @jsxImportSource @opentui/solid */
import { TextAttributes, type MouseEvent as TuiMouseEvent } from "@opentui/core"
import { useKeyboard, usePaste, useRenderer, useTerminalDimensions } from "@opentui/solid"
import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { watch } from "node:fs"
import type { DiffFile, DiffLine, Side } from "./types"
import { STATUS_MARK } from "./patch"
import { rankFiles } from "./fuzzy"
import {
  buildPrompt,
  categoryLabel,
  categoryOf,
  makeComment,
  nextCategory,
  nextSeverity,
  reanchor,
  severityOf,
  type Category,
  type Comment,
  type Severity,
} from "./comments"
import { buildTree, type TreeRow } from "./tree"
import { applyNoiseFilter, applyPathFilter, applyReviewedFilter, compilePathFilter } from "./filter"
import { diffStream, finishStreamedDiff, headSha, loadDiff, resolveDiffBase, type DiffOptions } from "./git"
import { chunkReader, streamDiff } from "./git-stream"
import { readCommitDiff, readCommits, type Commit } from "./commits"
import { listSessions, sendPrompt, sessionLabel, type Session } from "./opencode"
import { saveState, stateDir, type Persisted } from "./state"
import { C, STATUS_COLOR, applyPalette, resolvePalette } from "./ui/theme"
import { detectBackground, detectColorDepth } from "./ui/theme-detect"
import { highlight, languageForPath } from "./syntax"
import path from "node:path"
import {
  CHECKLIST_PATH,
  checklistPrompt,
  readChecklistFile,
  toggleItem,
  type ChecklistItem,
} from "./review/checklist"
import { ChecklistPanel } from "./ui/checklist"
import {
  CommentView,
  FoldView,
  HunkView,
  LineView,
  Span,
  TreeDirView,
  TreeFileView,
  notePreview,
  type TreeFile,
} from "./ui/components"
import { OutlinePanel } from "./ui/outline"
import { foldHidingRow, foldIntent } from "./ui/fold"
import {
  OUTLINE_COLUMN_WIDTH,
  OUTLINE_MIN_WIDTH,
  nearestEntry,
  outlineRows,
  outlineVisible,
} from "./ui/outline-model"
import {
  commentIndex,
  createRowCache,
  foldKey,
  numberOf,
  rowsForFileFolded,
  sideOf,
  toggleFold,
  type FoldedRow,
  type FoldRow,
  type LineRow,
} from "./review/model"
import { rangeLoc, selectionRange, validateSelection, type SelectionFailure } from "./review/selection"
import { budgetState, chunkPlan, elapsed, fileSize, inspectionRate, reviewSize } from "./review/budget"
import {
  buildPlaylist,
  describeProgress,
  estimateMinutes,
  nextInPlaylist,
  playlistProgress,
  previousInPlaylist,
} from "./review/playlist"
import {
  FOCUS_CONTEXT,
  blockAt,
  focusBounds,
  focusLeave,
  focusProgress,
  focusQueue,
  focusWindow,
  hunkBlocks,
  nextFocus,
  previousFocus,
} from "./review/focus"
import { rankByRisk, riskLabel, riskScore, testGaps } from "./review/risk"
import { NOTE_PATH, notesFor, notesPrompt, readNotesFile } from "./review/notes"
import { appendSample, sampleFrom } from "./review/analytics"
import {
  applyToAll,
  mergeDuplicates,
  summarizeOps,
} from "./review/comment-ops"
import { formatBytes, formatRatio, memoryReport } from "./review/memory"
import { blameCacheKey, blameGutter, blameRange, readBlameCache, writeBlameCache } from "./blame"
import { openTicket, parseTicketConfig, ticketLine, ticketsFromContext, ticketUrls } from "./tickets"
import { parseImports, resolveSpecifier, editorFromEnv, editorTarget, openInEditor, spawnInheritedEditor } from "./resolve"
import { ignoreWhitespaceFilter, parseWhitespaceMode, type WhitespaceMode } from "./whitespace"
import { safePrompt, safeQuote } from "./safety"
import { formatAge, historySummary, readFileHistory, type FileCommit } from "./history"
import {
  back as jumpBack,
  canBack,
  canForward,
  forward as jumpForward,
  getMark,
  jumpTarget,
  parseMarks,
  push as pushJump,
  serializeMarks,
  setMark,
  type JumpList,
  type Mark,
  type Marks,
} from "./ui/jumps"
import {
  MacroError,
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
  type KeyStroke,
  type MacroBook,
  type RecordingState,
} from "./ui/macros"
import { BudgetLine, BudgetPanel } from "./ui/budget"
import { QuickfixPanel } from "./ui/quickfix"
import {
  buildQuickfix,
  filterQuickfix,
  itemAt as quickfixItemAt,
  nextItem as quickfixNext,
  prevItem as quickfixPrev,
} from "./ui/quickfix-model"
import { bulkMarkReviewed, bulkSend, checkBulk, togglePath, type Selection } from "./review/bulk"
import { ComposerOverlay, FilterOverlay, GoToOverlay, PickerOverlay, SearchOverlay } from "./ui/overlays"
import { SelectionBar } from "./ui/selection"
import { copyText, detectMultiplexer } from "./clipboard"
import {
  deleteCommentsInRange,
  operatorSummary,
  operatorTarget,
  parseOperator,
  yankPayload,
} from "./ui/operators"
import { findMatches, type SearchMatch } from "./search"
import { HelpOverlay, filterHelp, helpEntries } from "./ui/help"
import { Footer, type FooterContext } from "./ui/footer"
import {
  PaletteOverlay,
  clampPaletteCursor,
  movePaletteCursor,
  paletteStart,
  rankCommands,
  type Command,
} from "./ui/palette"
import { exportFileName, toGithubReview, toJson, toMarkdown } from "./export"
import {
  PALETTE_COMMANDS,
  actionFor,
  commandHistory,
  completeCommand,
  expandSequence,
  historyDown,
  historyPush,
  historyReset,
  historyUp,
  historyValue,
  parseCommandLine,
  type CommandSpec,
} from "./ui/commands"
import { submitReview } from "./github"
import { submitReview as submitMergeRequest } from "./gitlab"
import { limitFiles } from "./diff"
import { SideBySideView, columnWidths, splitRows as splitViewRows } from "./ui/view"
import { mouseHandler, type MouseView } from "./ui/mouse"
import {
  actionForKey,
  bindingTable,
  countDigit,
  defaultKeymap,
  prefixStarts,
  type Keymap,
} from "./ui/keys"
import type { ActionId } from "./ui/keymap"

export type AppProps = {
  repo: string
  base: string
  options: DiffOptions
  initialFiles: DiffFile[]
  initialNote: string
  state: Persisted | null
  noColor?: boolean
  theme?: "dark" | "light"
  pr?: string
  mr?: string
  prEvent?: "COMMENT" | "APPROVE" | "REQUEST_CHANGES"
  branch?: string
  tickets?: unknown
  keymap?: Keymap
  counts?: boolean
}

const EMPTY_SEEN: ReadonlySet<number> = new Set<number>()
const RELOAD_CHUNK = 64 * 1024
const RELOAD_BATCH = 16
const DEFAULT_BINDINGS = bindingTable(defaultKeymap())

export function App(props: AppProps) {
  const renderer = useRenderer()
  const dimensions = useTerminalDimensions()
  const rowCache = createRowCache()
  const keyBindings = bindingTable(props.keymap ?? defaultKeymap())
  const keyPrefixes = prefixStarts(keyBindings)

  const [allFiles, setAllFiles] = createSignal<DiffFile[]>(props.initialFiles)
  const [noise, setNoise] = createSignal(props.state?.noiseFilter ?? false)
  const [hideReviewed, setHideReviewed] = createSignal(props.state?.hideReviewed ?? false)
  const [pathFilter, setPathFilter] = createSignal(props.state?.pathFilter ?? "")
  const [filtering, setFiltering] = createSignal(false)
  const [filterDraft, setFilterDraft] = createSignal("")
  const [searching, setSearching] = createSignal(false)
  const [searchDraft, setSearchDraft] = createSignal("")
  const [searchQuery, setSearchQuery] = createSignal(props.state?.searchQuery ?? "")
  const [searchIndex, setSearchIndex] = createSignal(0)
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

  const [composer, setComposer] = createSignal<{ line: DiffLine; endLine?: DiffLine } | null>(null)
  const [selecting, setSelecting] = createSignal<number | null>(null)
  const [suggestionMode, setSuggestionMode] = createSignal(false)
  const [draft, setDraft] = createSignal("")
  const [draftSeverity, setDraftSeverity] = createSignal<Severity>("minor")
  const [draftCategory, setDraftCategory] = createSignal<Category>("question")
  const [goTo, setGoTo] = createSignal(false)
  const [goQuery, setGoQuery] = createSignal("")
  const [goCursor, setGoCursor] = createSignal(0)
  const [picker, setPicker] = createSignal(false)
  const [sessions, setSessions] = createSignal<Session[]>([])
  const [pickCursor, setPickCursor] = createSignal(0)
  const [loadingSessions, setLoadingSessions] = createSignal(false)
  const [watching, setWatching] = createSignal(false)
  const [startedAt, setStartedAt] = createSignal(props.state?.startedAt ?? Date.now())
  const [now, setNow] = createSignal(Date.now())
  const [showBudget, setShowBudget] = createSignal(false)
  const [syntaxOn, setSyntaxOn] = createSignal(props.state?.syntax ?? true)
  const [checklist, setChecklist] = createSignal<ChecklistItem[]>([])
  const [checklistOpen, setChecklistOpen] = createSignal(false)
  const [checklistSelected, setChecklistSelected] = createSignal(0)
  const [helpOpen, setHelpOpen] = createSignal(false)
  const [helpQuery, setHelpQuery] = createSignal("")
  const [helpCursor, setHelpCursor] = createSignal(0)
  const [paletteOpen, setPaletteOpen] = createSignal(false)
  const [paletteQuery, setPaletteQuery] = createSignal("")
  const [paletteCursor, setPaletteCursor] = createSignal(0)
  const [commandHistoryState, setCommandHistoryState] = createSignal(commandHistory())
  const [count, setCount] = createSignal(0)
  const [riskSort, setRiskSort] = createSignal(false)
  const [notes, setNotes] = createSignal<ReturnType<typeof readNotesFile>["notes"]>([])
  const [marks, setMarks] = createSignal<Marks>(parseMarks(props.state?.marks ?? ""))
  const [jumps, setJumps] = createSignal<JumpList>({ entries: [], index: -1 })
  const [split, setSplit] = createSignal(false)
  const [wrap, setWrap] = createSignal(false)
  const [dragAnchor, setDragAnchor] = createSignal<number | null>(null)
  const [focusMode, setFocusMode] = createSignal(false)
  const [focusIndex, setFocusIndex] = createSignal(0)
  const [seenHunks, setSeenHunks] = createSignal<Map<string, Set<number>>>(new Map())
  const [macros, setMacros] = createSignal<MacroBook>(parseMacros(props.state?.macros ?? ""))
  const [fileSelection, setFileSelection] = createSignal<Selection>({ paths: [] })
  const [quickfixOpen, setQuickfixOpen] = createSignal(false)
  const [quickfixCursor, setQuickfixCursor] = createSignal(0)
  const [blameOn, setBlameOn] = createSignal(false)
  const [blameCells, setBlameCells] = createSignal<Map<number, string>>(new Map())
  const [ignoreWhitespace, setIgnoreWhitespace] = createSignal(false)
  const [whitespaceMode, setWhitespaceMode] = createSignal<WhitespaceMode>("off")
  const [historyOpen, setHistoryOpen] = createSignal(false)
  const [historyLoading, setHistoryLoading] = createSignal(false)
  const [historyCommits, setHistoryCommits] = createSignal<FileCommit[]>([])
  const [historyCursor, setHistoryCursor] = createSignal(0)
  const [historyPath, setHistoryPath] = createSignal("")
  const [historyDiff, setHistoryDiff] = createSignal<{
    sha: string
    subject: string
    from: string
    files: DiffFile[]
  } | null>(null)
  const [recording, setRecording] = createSignal<RecordingState | null>(null)
  const [outlineOn, setOutlineOn] = createSignal(false)
  const [commitsOpen, setCommitsOpen] = createSignal(false)
  const [commitsLoading, setCommitsLoading] = createSignal(false)
  const [commitList, setCommitList] = createSignal<Commit[]>([])
  const [commitCursor, setCommitCursor] = createSignal(0)
  const [commitView, setCommitView] = createSignal<{
    sha: string
    short: string
    subject: string
    from: string
    files: DiffFile[]
  } | null>(null)
  const [expandedFolds, setExpandedFolds] = createSignal<ReadonlySet<string>>(new Set())

  let watcher: ReturnType<typeof watch> | null = null
  let watchTimer: ReturnType<typeof setTimeout> | null = null
  let dispatchKey: ((key: KeyStroke) => void) | null = null
  let replayRefusal = ""
  let foldFileSet = ""
  const activeMacros: string[] = []
  const fileMs = new Map<string, number>()
  let fileSince = Date.now()
  let lastPath = props.initialFiles[0]?.path ?? ""

  const view = () => Math.max(4, dimensions().height - 6)
  const treeWidth = () => Math.min(42, Math.max(26, Math.floor(dimensions().width * 0.3)))
  const contentWidth = () =>
    Math.max(10, dimensions().width - treeWidth() - 4 - 9 - (outlineShown() ? OUTLINE_COLUMN_WIDTH : 0))
  const half = () => Math.max(1, Math.floor(view() / 2))
  const takeCount = () => {
    const value = props.counts === false ? 1 : Math.max(1, count())
    setCount(0)
    return value
  }

  const filterSource = () => (filtering() ? filterDraft() : pathFilter())
  const filterInvalid = () => filterSource().length > 0 && compilePathFilter(filterSource()) === null
  const files = createMemo(() => {
    const looking = historyDiff()
    if (looking) return looking.files
    const commit = commitView()
    if (commit) return commit.files
    return applyPathFilter(
      applyReviewedFilter(
        applyNoiseFilter(ignoreWhitespace() ? ignoreWhitespaceFilter(allFiles()) : allFiles(), noise()),
        reviewed(),
        hideReviewed(),
      ),
      filterSource(),
    )
  })
  const tree = createMemo(() =>
    buildTree(
      riskSort() ? rankByRisk(files(), { diffPaths: allFiles().map((file) => file.path) }) : files(),
      collapsed(),
    ),
  )
  const currentFile = createMemo(() => files().find((file) => file.path === currentPath()) ?? files()[0])
  const language = createMemo(() => languageForPath(currentFile()?.path ?? ""))
  const maxLine = createMemo(() => rowCache.maxLineWidth(currentFile()))

  const index = createMemo(() => commentIndex(comments()))
  const queued = () => index().queued
  const detached = () => index().detached
  const commentCount = (path: string) => index().count(path)

  const rows = createMemo<FoldedRow[]>(() =>
    rowsForFileFolded(currentFile(), comments(), { context: 3, expanded: expandedFolds() }),
  )
  createEffect(() => {
    const overlay = commitView() ?? historyDiff()
    const list = overlay ? overlay.files : allFiles()
    const key = list.map((file) => file.path).join("\u0000")
    if (key === foldFileSet) return
    foldFileSet = key
    setExpandedFolds(new Set<string>())
  })
  const moves = createMemo(() => rowCache.movedLineKeys(currentFile()))
  const outlineEntries = createMemo(() => outlineRows(rows()))
  const outlineShown = createMemo(() => outlineOn() && outlineVisible(dimensions().width, split()))
  const outlineActive = createMemo(() => nearestEntry(outlineEntries(), cursor())?.index ?? -1)

  const toggleOutline = () => {
    if (outlineOn()) {
      setOutlineOn(false)
      return setStatus("outline off")
    }
    if (split()) return setStatus("outline needs the unified view — press ctrl+s first")
    if (!outlineVisible(dimensions().width, false)) {
      return setStatus(`outline needs ${OUTLINE_MIN_WIDTH} columns — widen the terminal`)
    }
    setOutlineOn(true)
    return setStatus(`outline on · ${outlineEntries().length} hunk${outlineEntries().length === 1 ? "" : "s"}`)
  }

  const jumpOutline = () => {
    const entry = nearestEntry(outlineEntries(), cursor())
    if (!entry) return setStatus("no hunks to jump to in this file")
    setCursor(entry.start)
    setTop(Math.max(0, entry.start - 2))
    return setStatus(`outline ${entry.index + 1}/${outlineEntries().length} · ${entry.header}`)
  }

  const focusBlocks = createMemo(() => hunkBlocks(rows()))
  const focusIndexClamped = createMemo(() => {
    const blocks = focusBlocks()
    return blocks.length === 0 ? -1 : Math.min(Math.max(0, focusIndex()), blocks.length - 1)
  })
  const focusBlock = createMemo(() => focusBlocks()[focusIndexClamped()] ?? null)
  const focusBoundsNow = createMemo(() => {
    const block = focusBlock()
    return block ? focusBounds(block, FOCUS_CONTEXT, rows().length) : null
  })
  const seenNow = createMemo<ReadonlySet<number>>(
    () => seenHunks().get(currentFile()?.path ?? "") ?? EMPTY_SEEN,
  )
  const focusStats = createMemo(() => focusProgress(focusBlocks(), seenNow()))

  const markSeen = (blockIndex: number) => {
    const file = currentFile()?.path ?? ""
    if (!file || blockIndex < 0) return
    setSeenHunks((previous) => {
      const current = previous.get(file)
      if (current?.has(blockIndex)) return previous
      const next = new Set<number>(current ?? [])
      next.add(blockIndex)
      const map = new Map(previous)
      map.set(file, next)
      return map
    })
  }

  const toggleFocus = () => {
    if (focusMode()) {
      setFocusMode(false)
      const stats = focusStats()
      return setStatus(`focus off · ${stats.done}/${stats.total} hunks seen`)
    }
    const blocks = focusBlocks()
    if (blocks.length === 0) return setStatus("no hunks to focus in this file")
    const under = blockAt(blocks, cursor())
    const target = under >= 0 ? under : (focusQueue(rows(), seenNow())[0] ?? 0)
    const block = blocks[target]
    const bounds = focusBounds(block, FOCUS_CONTEXT, rows().length)
    setFocusIndex(target)
    setFocusMode(true)
    setCursor(block.start)
    setTop(bounds.from)
    setStatus(`focus on · ${target + 1}/${blocks.length} hunks · ]h next · [h previous`)
  }

  const stepFocus = (direction: 1 | -1) => {
    const blocks = focusBlocks()
    if (blocks.length === 0) return setStatus("no hunks to focus in this file")
    const under = blockAt(blocks, cursor())
    const at = focusMode() ? focusIndexClamped() : Math.max(0, under)
    const seen = focusLeave(blocks, seenNow(), at, cursor())
    const queue = focusQueue(rows(), seen)
    const next = direction === 1 ? nextFocus(queue, at) : previousFocus(queue, at)
    if (next === null) return setStatus("every hunk in this file is seen")
    if (next === at) {
      markSeen(at)
      return setStatus("every hunk in this file is seen")
    }
    const block = blocks[next]
    const left = focusLeave(blocks, seen, at, block.start)
    if (left !== seenNow()) markSeen(at)
    const bounds = focusBounds(block, FOCUS_CONTEXT, rows().length)
    if (!focusMode()) setFocusMode(true)
    setFocusIndex(next)
    setCursor(block.start)
    setTop(bounds.from)
    setStatus(`focus ${next + 1}/${blocks.length} · hunk ${block.header}`)
  }

  const selection = createMemo(() => {
    const anchor = selecting()
    return anchor === null ? null : selectionRange(rows(), anchor, cursor())
  })
  const selectionFailure = createMemo(() => validateSelection(rows(), selection()))
  const composerBar = createMemo(() => {
    const target = composer()
    if (!target) return null
    const start = numberOf(target.line)
    const end = target.endLine ? numberOf(target.endLine) : start
    return { loc: end > start ? `${start}-${end}` : String(start), range: end > start }
  })

  const budgetSize = createMemo(() => reviewSize(allFiles()))
  const budgetElapsed = createMemo(() => elapsed(startedAt(), now()))
  const budgetRate = createMemo(() => inspectionRate(budgetSize().changedLoc, budgetElapsed()))
  const budgetVerdict = createMemo(() =>
    budgetState({ loc: budgetSize().changedLoc, elapsedMs: budgetElapsed() }),
  )
  const budgetChunks = createMemo(() =>
    chunkPlan(
      allFiles().filter((file) => !reviewed().has(file.path)),
      400,
    ),
  )
  const nextChunk = createMemo(() => budgetChunks()[0] ?? null)

  const playlist = createMemo(() => buildPlaylist(files(), reviewed(), {}))
  const playlistState = createMemo(() => playlistProgress(playlist(), reviewed()))
  const playlistLine = createMemo(() =>
    describeProgress(playlistState(), estimateMinutes(playlistState().remainingLoc)),
  )
  const gaps = createMemo(() => testGaps(allFiles()))
  const ticketConfig = createMemo(() => parseTicketConfig(props.tickets ?? {}))
  const tickets = createMemo(() =>
    ticketsFromContext({ branch: props.branch ?? "", commits: [], body: "" }),
  )
  const quickfixItems = createMemo(() =>
    buildQuickfix({ comments: comments(), gaps: gaps(), marks: marks(), files: allFiles() }),
  )
  const currentRisk = createMemo(() =>
    riskScore(currentFile() ?? { path: "", oldPath: "", status: "modified", additions: 0, deletions: 0, hunks: [], binary: false }, {
      diffPaths: allFiles().map((file) => file.path),
    }),
  )
  const currentNote = createMemo(() => notesFor(notes(), currentFile()?.path ?? ""))

  const markReviewed = () => {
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

  const stepJump = (direction: 1 | -1) => {
    const can = direction === 1 ? canForward(jumps()) : canBack(jumps())
    if (!can) return setStatus(direction === 1 ? "no jump forward" : "no jump back")
    const next = direction === 1 ? jumpForward(jumps()) : jumpBack(jumps())
    setJumps(next)
    const target = jumpTarget(next)
    if (target) jumpToMark(target, false)
  }

  const jumpToMark = (mark: Mark, record: boolean) => {
    selectFile(mark.path)
    const index = currentFile()?.path === mark.path ? revealLine(mark.side, mark.line) : -1
    setCursor(index >= 0 ? index : 0)
    setTop(Math.max(0, index - 2))
    if (record) setJumps(pushJump(jumps(), mark))
  }

  const lastLineNumber = (file: DiffFile | undefined): number => {
    if (!file) return 0
    let last = 0
    for (const hunk of file.hunks) {
      for (const line of hunk.lines) last = Math.max(last, line.newNo ?? line.oldNo ?? 0)
    }
    return last
  }

  const toggleBlame = async () => {
    if (blameOn()) {
      setBlameOn(false)
      return setStatus("blame off")
    }
    const file = currentFile()
    if (!file) return
    const end = lastLineNumber(file)
    if (end < 1) return setStatus("nothing to blame")
    setBlameOn(true)
    setStatus(`blame ${file.path}…`)
    try {
      const head = await headSha(props.repo)
      const key = blameCacheKey(props.repo, file.path, head)
      const cached = await readBlameCache(key)
      let entries
      if (cached.hit) entries = cached.entries
      else {
        const read = await blameRange({ cwd: props.repo, path: file.path, start: 1, end })
        if (!read.ok) {
          setBlameOn(false)
          return setStatus(read.message)
        }
        entries = read.entries
        void writeBlameCache(key, entries).catch(() => undefined)
      }
      const cells = blameGutter(entries, end, { width: 9 })
      setBlameCells(new Map(cells.map((cell) => [cell.line, cell.text])))
      setStatus(`blame ${file.path}`)
    } catch (caught) {
      setBlameOn(false)
      setError((caught as Error).message)
    }
  }

  const closeHistory = () => {
    setHistoryOpen(false)
    setHistoryLoading(false)
    setHistoryCursor(0)
  }

  const openHistory = async () => {
    const file = currentFile()
    if (!file) return setStatus("no file to look back on")
    const target = file.path
    setHistoryPath(target)
    setHistoryCommits([])
    setHistoryCursor(0)
    setHistoryOpen(true)
    setHistoryLoading(true)
    setError("")
    setStatus(`reading the log for ${target}…`)
    try {
      const read = await readFileHistory({ cwd: props.repo, path: target })
      if (!read.ok) {
        closeHistory()
        return setStatus(read.message)
      }
      setHistoryCommits(read.commits)
      const summary = historySummary(read.commits)
      if (summary.commits === 0) setStatus(`${target} has no commits in this branch`)
      else {
        const authors = `${summary.authors.length} author${summary.authors.length === 1 ? "" : "s"}`
        setStatus(`${summary.commits} commits · ${authors} · ${target}`)
      }
    } catch (caught) {
      closeHistory()
      setError((caught as Error).message)
    }
  }

  const moveHistory = (delta: number) => {
    const last = Math.max(0, historyCommits().length - 1)
    setHistoryCursor((index) => Math.min(last, Math.max(0, index + delta)))
  }

  const openHistoryCommit = () => {
    const commit = historyCommits()[historyCursor()]
    if (!commit) return
    if (commit.patch.length === 0) return setStatus(`${commit.sha.slice(0, 7)} has no diff for ${historyPath()}`)
    const from = currentPath()
    setHistoryOpen(false)
    setHistoryDiff({ sha: commit.sha, subject: commit.subject, from, files: commit.patch })
    setCurrentPath(commit.patch[0]!.path)
    setCursor(0)
    setTop(0)
    setLeft(0)
    setSelecting(null)
    setStatus(`${commit.sha.slice(0, 7)} · ${commit.subject} · esc returns to the branch review`)
  }

  const leaveHistoryView = () => {
    const commit = historyDiff()
    if (!commit) return
    setHistoryDiff(null)
    setCursor(0)
    setTop(0)
    setLeft(0)
    setSelecting(null)
    setCurrentPath(commit.from)
    ensureSelection()
    setStatus("back to the branch review")
  }

  const closeCommits = () => {
    setCommitsOpen(false)
    setCommitsLoading(false)
    setCommitCursor(0)
  }

  const openCommits = async () => {
    setCommitsOpen(true)
    setCommitsLoading(true)
    setCommitList([])
    setCommitCursor(0)
    setError("")
    setStatus(`reading ${props.base}..HEAD…`)
    try {
      const read = await readCommits({ cwd: props.repo, base: props.base })
      if (!read.ok) {
        closeCommits()
        return setStatus(read.message)
      }
      setCommitList(read.commits)
      setStatus(
        read.commits.length === 0
          ? `no commits between ${props.base} and HEAD`
          : `${read.commits.length} commit${read.commits.length === 1 ? "" : "s"} · ${props.base}..HEAD`,
      )
    } catch (caught) {
      closeCommits()
      setError((caught as Error).message)
    } finally {
      setCommitsLoading(false)
    }
  }

  const moveCommit = (delta: number) => {
    const last = Math.max(0, commitList().length - 1)
    setCommitCursor((index) => Math.min(last, Math.max(0, index + delta)))
  }

  const openCommit = async () => {
    const commit = commitList()[commitCursor()]
    if (!commit) return
    setCommitsOpen(false)
    setStatus(`reading ${commit.short}…`)
    try {
      const read = await readCommitDiff({ cwd: props.repo, sha: commit.sha })
      if (!read.ok) {
        setCommitsOpen(true)
        return setStatus(read.message)
      }
      if (read.files.length === 0) {
        setCommitsOpen(true)
        return setStatus(`${commit.short} has no file changes`)
      }
      setCommitView({
        sha: read.sha,
        short: commit.short,
        subject: commit.subject,
        from: currentPath(),
        files: read.files,
      })
      setCurrentPath(read.files[0].path)
      setCursor(0)
      setTop(0)
      setLeft(0)
      setSelecting(null)
      setStatus(`commit ${commit.short} · ${read.files.length} files · esc back to the branch diff`)
    } catch (caught) {
      setCommitsOpen(true)
      setError((caught as Error).message)
    }
  }

  const leaveCommitView = async () => {
    const view = commitView()
    if (!view) return
    setCommitView(null)
    setCursor(0)
    setTop(0)
    setLeft(0)
    setSelecting(null)
    setCurrentPath(view.from)
    try {
      const next = await loadDiff(props.options)
      setAllFiles(next.files)
      setComments((list) => reanchor(list, next.files))
      if (!next.files.some((file) => file.path === currentPath())) setCurrentPath(next.files[0]?.path ?? "")
      setStatus(["back to the branch diff", next.note].filter(Boolean).join(" · "))
      persist()
    } catch (caught) {
      setError((caught as Error).message)
    }
  }

  const submitGithub = async () => {
    if (!props.pr && !props.mr) return setStatus("start with gitreview pr <n> or mr <n> to submit")
    const review = toGithubReview(comments(), { base: props.base, fileCount: files().length })
    try {
      const request = {
        ref: (props.pr ?? props.mr)!,
        body: review.body,
        event: props.prEvent ?? "COMMENT",
        comments: review.comments,
      }
      const result = props.mr
        ? await submitMergeRequest(request, props.repo)
        : await submitReview(request, props.repo)
      setStatus(`submitted ${result.url}`)
    } catch (caught) {
      setError((caught as Error).message)
    }
  }

  const COMMANDS: readonly Command[] = PALETTE_COMMANDS
  const helpList = createMemo(() => filterHelp(helpEntries(), helpQuery()))
  const paletteMatches = createMemo(() => rankCommands(paletteQuery(), COMMANDS))
  const paletteArgumentMode = createMemo(() => parseCommandLine(paletteQuery()).argumentMode)
  const paletteStartRow = createMemo(() => paletteStart(paletteCursor(), 10, paletteMatches().length))

  const footerContext = (): FooterContext => {
    if (composer()) return "comment"
    if (filtering()) return "filter"
    if (searching()) return "search"
    if (picker()) return "picker"
    if (checklistOpen()) return "checklist"
    if (paletteOpen()) return "palette"
    return "browse"
  }

  const exportReview = async (format: "markdown" | "json") => {
    const opts = { base: props.base, fileCount: files().length }
    const text = format === "json" ? toJson(comments(), opts) : toMarkdown(comments(), opts)
    const name = exportFileName(format, props.base)
    try {
      await Bun.write(path.join(process.env.GITREVIEW_EXPORT_DIR ?? props.repo, name), text)
      setStatus(`wrote ${name}`)
    } catch (caught) {
      setError((caught as Error).message)
    }
  }

  const runCommand = (id: string) => {
    setPaletteOpen(false)
    switch (id) {
      case "budget":
        return setShowBudget((value) => !value)
      case "checklist":
        return setChecklistOpen((value) => !value)
      case "filter":
        setFiltering(true)
        return setFilterDraft(pathFilter())
      case "search":
        setSearching(true)
        return setSearchDraft(searchQuery())
      case "syntax":
        return setSyntaxOn((value) => !value)
      case "whitespace":
        return setStatus(`whitespace ${whitespaceMode()}`)
      case "split":
        setSplit((value) => !value)
        return setStatus(split() ? "side by side" : "unified")
      case "wrap":
        setWrap((value) => !value)
        return setStatus(wrap() ? "wrap on" : "wrap off")
      case "reviewed":
        return markReviewed()
      case "hide-reviewed":
        return setHideReviewed((value) => !value)
      case "noise":
        return setNoise((value) => !value)
      case "reload":
        void reload("reloaded")
        return
      case "watch":
        return toggleWatch()
      case "export":
        void exportReview("markdown")
        return
      case "export-json":
        void exportReview("json")
        return
      case "github":
        void submitGithub()
        return
      case "playlist-next": {
        const entry = nextInPlaylist(playlist(), currentPath(), reviewed())
        if (entry) selectFile(entry.path)
        return
      }
      case "playlist-prev": {
        const entry = previousInPlaylist(playlist(), currentPath(), reviewed())
        if (entry) selectFile(entry.path)
        return
      }
      case "focus":
        return toggleFocus()
      case "focus-next":
        return stepFocus(1)
      case "focus-prev":
        return stepFocus(-1)
      case "risk-sort":
        setRiskSort((value) => !value)
        return setStatus(riskSort() ? "tree sorted by risk" : "tree sorted by path")
      case "ignore-whitespace":
        setIgnoreWhitespace((value) => !value)
        return setStatus(ignoreWhitespace() ? "whitespace ignored" : "whitespace shown")
      case "quickfix":
        setQuickfixOpen(true)
        setQuickfixCursor(0)
        return
      case "bulk-reviewed": {
        const guard = checkBulk(fileSelection())
        if (!guard.ok) return setStatus(guard.reason === "empty" ? "nothing selected" : guard.reason)
        setReviewed((set) => bulkMarkReviewed(fileSelection(), set))
        persist()
        return setStatus(`${fileSelection().paths.length} marked reviewed`)
      }
      case "bulk-send": {
        const list = bulkSend(comments(), fileSelection())
        if (list.length === 0) return setStatus("no queued comments in the selection")
        void sendComments(list)
        return
      }
      case "bulk-clear":
        setFileSelection({ paths: [] })
        return setStatus("selection cleared")
      case "comment-merge": {
        const result = mergeDuplicates(comments())
        setComments(result.comments)
        persist()
        return setStatus(summarizeOps(result))
      }
      case "comment-apply": {
        const target = currentComment()
        if (!target) return setStatus("cursor is not on a comment")
        const created = applyToAll(comments(), target, allFiles(), () =>
          `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
        )
        if (created.length === 0) return setStatus("no other occurrence of that line")
        setComments((list) => [...list, ...created])
        persist()
        return setStatus(`applied to ${created.length} more line${created.length === 1 ? "" : "s"}`)
      }
      case "outline":
        toggleOutline()
        return
      case "commits":
        void openCommits()
        return
      case "history":
        void openHistory()
        return
      case "blame":
        void toggleBlame()
        return
      case "quickfix":
        setQuickfixOpen(true)
        setQuickfixCursor(0)
        return
      case "memory": {
        const report = memoryReport({
          files: allFiles(),
          rowBytes: rowCache.stats().rowsBytes,
          budgetBytes: 512 * 1024 * 1024,
        })
        return setStatus(`memory ${formatBytes(report.totalBytes)} · ${formatRatio(report.totalBytes, 512 * 1024 * 1024)} of 512 MB`)
      }
      case "test-gaps": {
        const list = gaps()
        return setStatus(
          list.length === 0
            ? "every changed source file has a test change"
            : `${list.length} file${list.length === 1 ? "" : "s"} without a test change: ${list
                .slice(0, 3)
                .map((gap) => gap.source)
                .join(", ")}`,
        )
      }
      case "help":
        return setHelpOpen(true)
      case "send":
        return void send()
      case "quit":
        return quit()
    }
  }

  const applyArgument = (spec: CommandSpec, args: string[]) => {
    const value = args.join(" ")
    switch (spec.id) {
      case "filter": {
        const source = value.trim()
        if (source.length > 0 && compilePathFilter(source) === null) {
          return setError(`filter: ${JSON.stringify(source)} is not a valid regex; fix it and press enter`)
        }
        setPathFilter(source)
        persist()
        ensureSelection()
        return setStatus(source ? `filter /${source}/` : "filter cleared")
      }
      case "search": {
        const text = value
        setSearchDraft(text)
        setSearchQuery(text)
        persist()
        if (text.length === 0) return setStatus("search cleared")
        const outcome = findMatches(files(), text)
        if (!outcome.ok) return setError(outcome.message)
        if (outcome.matches.length === 0) return setStatus("no matches")
        setSearchIndex(0)
        jumpToMatch(outcome.matches[0])
        return setStatus(`${outcome.matches.length} matches${outcome.truncated ? " (truncated)" : ""}`)
      }
      case "theme": {
        const mode = value.trim().toLowerCase()
        if (mode !== "dark" && mode !== "light") {
          return setError(`theme: expected dark or light, got ${JSON.stringify(value)}; try :theme light`)
        }
        applyPalette(
          resolvePalette({
            mode,
            noColor: props.noColor,
            colorDepth: detectColorDepth(process.env),
          }),
        )
        return setStatus(`theme ${mode}`)
      }
      case "export": {
        const format = value.trim().toLowerCase() || "markdown"
        const kind = format === "md" || format === "markdown" ? "markdown" : format === "json" ? "json" : null
        if (!kind) return setError(`export: expected md or json, got ${JSON.stringify(value)}; try :export json`)
        void exportReview(kind)
        return
      }
      case "whitespace": {
        const parsed = parseWhitespaceMode(value)
        if (!parsed.ok) return setError(parsed.error)
        setWhitespaceMode(parsed.mode)
        return setStatus(`whitespace ${parsed.mode}`)
      }
      case "mark": {
        const key = value.trim()
        if (!/^[a-z]$/.test(key)) {
          return setError(`mark: expected one letter a-z, got ${JSON.stringify(value)}; try :mark a`)
        }
        const row = rows()[cursor()]
        if (row?.kind !== "line") return setStatus("cursor is not on a line")
        const mark = { path: currentPath(), line: numberOf(row.line), side: sideOf(row.line) }
        const outcome = setMark(marks(), key, mark)
        if (!outcome.ok) return setError(outcome.error)
        setMarks(outcome.marks)
        persist()
        return setStatus(`mark ${key} · ${mark.path}:${mark.line}`)
      }
      case "jump": {
        const key = value.trim()
        if (!/^[a-z]$/.test(key)) {
          return setError(`jump: expected one letter a-z, got ${JSON.stringify(value)}; try :jump a`)
        }
        const outcome = getMark(marks(), key)
        if (outcome.ok && outcome.mark) return jumpToMark(outcome.mark, true)
        return setStatus(`mark ${key} is not set`)
      }
      case "open": {
        const wanted = value.trim()
        if (wanted.length === 0) return setError("open: needs a path; try :open src/app.tsx")
        const hit =
          files().find((file) => file.path === wanted) ??
          files().find((file) => file.path.endsWith(wanted))
        if (!hit) return setError(`open: no changed file matches ${JSON.stringify(wanted)}; check the path`)
        selectFile(hit.path)
        return setStatus(hit.path)
      }
      case "line": {
        const wanted = Number.parseInt(value.trim(), 10)
        const onNew = revealLine("new", wanted)
        const at = onNew >= 0 ? onNew : revealLine("old", wanted)
        if (at < 0) return setError(`line: ${wanted} is not in ${currentPath() || "this file"}; check the number`)
        setCursor(at)
        setTop(Math.max(0, at - 3))
        return setStatus(`line ${wanted}`)
      }
    }
  }

  const paletteHasAction = (id: string) => PALETTE_COMMANDS.some((command) => command.id === id)

  const runCommandLine = (input: string) => {
    setPaletteOpen(false)
    setPaletteQuery("")
    setPaletteCursor(0)
    if (input.trim() === "commits") {
      void openCommits()
      return
    }
    const sequence = expandSequence(input)
    if (sequence.error && sequence.error.code !== "too-many") return setError(sequence.error.message)
    for (const part of sequence.parts) {
      const parsed = parseCommandLine(part)
      if (parsed.error || !parsed.spec) {
        return setError(parsed.error?.message ?? `runCommandLine: unknown command ${JSON.stringify(parsed.name)}`)
      }
      const kind = parsed.spec.args ?? "none"
      if (kind !== "none" && parsed.argumentMode) {
        applyArgument(parsed.spec, parsed.args)
        continue
      }
      if (kind !== "none" && !paletteHasAction(parsed.spec.id)) {
        return setError(`${parsed.spec.id}: missing argument; type a value after a space and press enter`)
      }
      runCommand(actionFor(parsed.spec))
    }
    if (sequence.error) setError(sequence.error.message)
  }

  const persist = () => {
    const target = session()
    void saveState({
      version: 2,
      repo: props.repo,
      sessionId: target?.id,
      sessionTitle: target?.title,
      comments: comments(),
      reviewed: [...reviewed()],
      collapsed: [...collapsed()],
      noiseFilter: noise(),
      hideReviewed: hideReviewed(),
      pathFilter: pathFilter(),
      startedAt: startedAt(),
      searchQuery: searchQuery(),
      syntax: syntaxOn(),
      marks: serializeMarks(marks()),
      macros: serializeMacros(macros()),
    })
  }

  const clamp = () => {
    if (cursor() >= rows().length) setCursor(Math.max(0, rows().length - 1))
    if (top() > Math.max(0, rows().length - view())) setTop(Math.max(0, rows().length - view()))
  }

  const focusHeight = () => Math.max(1, view() - 1)

  const move = (delta: number) => {
    if (rows().length === 0) return
    const bounds = focusMode() ? focusBoundsNow() : null
    if (!bounds) {
      const next = Math.min(rows().length - 1, Math.max(0, cursor() + delta))
      setCursor(next)
      const margin = Math.min(3, Math.floor((view() - 1) / 2))
      if (next < top() + margin) setTop(Math.max(0, next - margin))
      if (next > top() + view() - 1 - margin) setTop(Math.max(0, next - view() + 1 + margin))
      return
    }
    const next = Math.min(bounds.to, Math.max(bounds.from, cursor() + delta))
    const height = focusHeight()
    const minTop = bounds.from
    const maxTop = Math.max(bounds.from, bounds.to - height + 1)
    const margin = Math.min(3, Math.floor((height - 1) / 2))
    setCursor(next)
    if (next < top() + margin || top() < minTop) {
      setTop(Math.max(minTop, Math.min(maxTop, next - margin)))
    }
    if (next > top() + height - 1 - margin || top() > maxTop) {
      setTop(Math.max(minTop, Math.min(maxTop, next - height + 1 + margin)))
    }
    const at = focusIndexClamped()
    if (focusLeave(focusBlocks(), seenNow(), at, next) !== seenNow()) markSeen(at)
  }

  const scrollRows = (delta: number) => {
    const bounds = focusMode() ? focusBoundsNow() : null
    if (bounds) {
      const height = focusHeight()
      const max = Math.max(bounds.from, bounds.to - height + 1)
      const nextTop = Math.max(bounds.from, Math.min(max, top() + delta))
      setTop(nextTop)
      setCursor(Math.max(nextTop, Math.min(nextTop + height - 1, cursor())))
      return
    }
    const max = Math.max(0, rows().length - view())
    setTop((value) => Math.max(0, Math.min(max, value + delta)))
    if (cursor() < top()) setCursor(top())
    if (cursor() > top() + view() - 1) setCursor(top() + view() - 1)
  }

  const trackTime = () => {
    const now = Date.now()
    if (lastPath) fileMs.set(lastPath, (fileMs.get(lastPath) ?? 0) + Math.max(0, now - fileSince))
    fileSince = now
    lastPath = currentPath()
  }

  const selectFile = (path: string) => {
    if (path === currentPath()) return
    trackTime()
    setCurrentPath(path)
    rowCache.evictExcept([path])
    setCursor(0)
    setTop(0)
    setLeft(0)
    setSelecting(null)
    if (focusMode()) setFocusIndex(0)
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

  const mouseView = (): MouseView => ({
    x: 0,
    y: 0,
    treeWidth: treeWidth(),
    top: top(),
    rows: rows(),
    tree: shownTree(),
    treeTop: treeOffset(),
    height: view(),
    lines: 3,
    anchor: dragAnchor(),
    split: split() ? splitView() : undefined,
    splitStart: splitStart(),
    splitLeftWidth: columnWidths(contentWidth() + 11).leftWidth,
  })

  const handleMouse = mouseHandler({
    onRow: (row) => {
      setCursor(row)
      setSelecting(null)
      setDragAnchor(rows()[row]?.kind === "line" ? row : null)
    },
    onFile: (path) => selectFile(path),
    onScroll: (delta) => scrollRows(delta),
    onSelect: (anchor, row) => {
      setSelecting(anchor)
      setCursor(row)
    },
    onEnd: () => setDragAnchor(null),
  })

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

  const matchRow = (list: readonly FoldedRow[], side: Side, line: number): number =>
    list.findIndex((row) => row.kind === "line" && sideOf(row.line) === side && numberOf(row.line) === line)

  /** Index of a line in the folded rows, opening the fold that hides it. */
  const revealLine = (side: Side, line: number): number => {
    const visible = matchRow(rows(), side, line)
    if (visible >= 0) return visible
    const plain = rowCache.rowsForFile(currentFile(), comments())
    const hidden = matchRow(plain, side, line)
    if (hidden < 0) return -1
    const fold = foldHidingRow(rows(), plain, hidden)
    const path = currentFile()?.path ?? ""
    if (!fold || !path) return -1
    const key = foldKey(path, fold)
    setExpandedFolds((set) => (set.has(key) ? set : toggleFold(set, key)))
    return matchRow(rows(), side, line)
  }

  const searchOutcome = createMemo(() => findMatches(files(), searchQuery()))
  const searchMatches = createMemo<SearchMatch[]>(() => {
    const outcome = searchOutcome()
    return outcome.ok ? outcome.matches : []
  })
  const searchTruncated = () => {
    const outcome = searchOutcome()
    return outcome.ok ? outcome.truncated : false
  }
  const searchError = () => {
    const outcome = searchOutcome()
    return outcome.ok ? "" : outcome.message
  }

  const jumpToMatch = (match: SearchMatch | undefined) => {
    if (!match) return
    const file = files().find((item) => item.path === match.path)
    if (!file) return
    selectFile(match.path)
    const index = revealLine(match.side, match.line)
    setCursor(index >= 0 ? index : 0)
    setTop(Math.max(0, index - 3))
    if (focusMode()) {
      const blocks = hunkBlocks(rows())
      const at = blockAt(blocks, index >= 0 ? index : 0)
      if (at >= 0) {
        setFocusIndex(at)
        setTop(focusBounds(blocks[at], FOCUS_CONTEXT, rows().length).from)
      }
    }
    setStatus(`${match.path}:${match.line} (${match.side})`)
  }

  const stepMatch = (direction: 1 | -1) => {
    const list = searchMatches()
    if (list.length === 0) return setStatus(searchQuery() ? "no matches" : "press F to search")
    const next = (searchIndex() + direction + list.length) % list.length
    setSearchIndex(next)
    jumpToMatch(list[next])
  }

  const scrollLeft = (delta: number) => {
    const limit = Math.max(0, maxLine() - contentWidth() + 1)
    setLeft((value) => Math.max(0, Math.min(limit, delta === -Infinity ? 0 : value + delta)))
  }

  const currentDir = () => {
    const file = currentFile()?.path
    return file && file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : ""
  }

  const clearFileFolds = (): number => {
    const path = currentFile()?.path ?? ""
    if (!path) return 0
    const prefix = `${path}:`
    const current = expandedFolds()
    const remaining = [...current].filter((key) => !key.startsWith(prefix))
    const cleared = current.size - remaining.length
    if (cleared > 0) setExpandedFolds(new Set(remaining))
    return cleared
  }

  const fileFoldCount = (): number => {
    const path = currentFile()?.path ?? ""
    if (!path) return 0
    const prefix = `${path}:`
    let count = 0
    for (const key of expandedFolds()) if (key.startsWith(prefix)) count++
    return count
  }

  const openFold = (row: FoldRow): void => {
    const path = currentFile()?.path ?? ""
    if (!path) return
    const key = foldKey(path, row)
    const closing = expandedFolds().has(key)
    setExpandedFolds((set) => toggleFold(set, key))
    setStatus(closing ? "fold closed" : "fold opened")
  }

  const foldDir = (mode: "open" | "close" | "toggle") => {
    const row = rows()[cursor()]
    const intent = foldIntent(mode, row?.kind === "fold", fileFoldCount())
    if (intent === "fold" && row?.kind === "fold") return openFold(row)
    if (intent === "folds") {
      clearFileFolds()
      return setStatus("folds cleared")
    }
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
    if (historyDiff()) return setStatus("reading history — esc returns to the branch review before commenting")
    const index = nearestLine()
    if (index < 0) return setStatus("nothing to comment on in this file")
    const line = (rows()[index] as LineRow).line
    setCursor(index)
    setDraft("")
    setDraftSeverity("minor")
    setDraftCategory("question")
    setSuggestionMode(false)
    setComposer({ line })
  }

  const describeFailure = (failure: SelectionFailure | null): string => {
    if (!failure) return ""
    if (failure.reason === "mixed-side") return "mixed add/del — select one side"
    if (failure.reason === "across-hunks") return "selection crosses a hunk"
    return "select at least one line"
  }

  const startSelection = () => {
    const index = nearestLine()
    if (index < 0) return setStatus("nothing to select in this file")
    setCursor(index)
    setSelecting(index)
    const range = selectionRange(rows(), index, index)
    setStatus(range ? `select ${rangeLoc(range)} — j/k extend · y yank · d delete · c comment · esc cancel` : "nothing to select")
  }

  const cancelSelection = () => {
    setSelecting(null)
    setStatus("selection cancelled")
  }

  const openSelectionComposer = () => {
    const anchor = selecting()
    if (anchor === null) return
    const list = rows()
    const range = selectionRange(list, anchor, cursor())
    const failure = validateSelection(list, range)
    if (!range || failure) return setStatus(describeFailure(failure))
    const first = range.rows[0].line
    const last = range.rows[range.rows.length - 1].line
    setComposer({ line: first, endLine: last === first ? undefined : last })
    setDraft("")
    setDraftSeverity("minor")
    setDraftCategory("question")
    setSuggestionMode(false)
    setSelecting(null)
    setStatus(`comment ${rangeLoc(range)} — ctrl+y suggestion`)
  }

  const writeYank = (payload: string, summary: string) => {
    const multiplexer = detectMultiplexer(process.env)
    const result = copyText(payload, {
      tmux: multiplexer.tmux,
      screen: multiplexer.screen,
      write: process.stdout.isTTY ? (sequence: string) => process.stdout.write(sequence) : undefined,
    })
    if (result.ok) return setStatus(`${summary} · copied ${formatBytes(result.bytes)}`)
    const file = path.join(stateDir(), "yank.txt")
    void Bun.write(file, payload).then(
      () => setStatus(`${summary} · ${result.reason} · wrote ${file}`),
      (caught) =>
        setError(`yank: cannot write ${file} (${(caught as Error).message}); copy the status line by hand`),
    )
  }

  const yankLine = () => {
    const at = nearestLine()
    if (at < 0) return setStatus("nothing to yank in this file")
    const picked = operatorTarget({ path: currentFile()?.path ?? "", rows: rows() }, at, at, "yank")
    if (!picked) return setStatus("nothing to yank in this file")
    writeYank(yankPayload(picked, "", "path"), operatorSummary("yank", picked))
  }

  const yankFile = () => {
    const file = currentFile()
    if (!file) return setStatus("no file to yank")
    writeYank(file.path, `yanked file ${file.path}`)
  }

  const yankSelection = () => {
    const anchor = selecting()
    if (anchor === null) return
    const picked = operatorTarget({ path: currentFile()?.path ?? "", rows: rows() }, anchor, cursor(), "yank")
    if (!picked) return setStatus("nothing to yank in this selection")
    writeYank(yankPayload(picked, "", "path"), operatorSummary("yank", picked))
    setSelecting(null)
  }

  const deleteSelectionComments = () => {
    const anchor = selecting()
    if (anchor === null) return
    const picked = operatorTarget({ path: currentFile()?.path ?? "", rows: rows() }, anchor, cursor(), "delete")
    if (!picked) return setStatus("nothing to delete in this selection")
    const ids = deleteCommentsInRange(comments(), picked)
    setSelecting(null)
    if (ids.length === 0) return setStatus(operatorSummary("delete", picked, 0))
    const remove = new Set(ids)
    setComments((list) => list.filter((comment) => !remove.has(comment.id)))
    persist()
    setStatus(operatorSummary("delete", picked, ids.length))
  }

  const saveComposer = () => {
    const target = composer()
    if (!target) return
    const file = currentFile()
    const suggesting = suggestionMode()
    const suggestion = suggesting ? draft().trimEnd() : ""
    const note = suggesting ? "" : draft().trim()
    setComposer(null)
    setSuggestionMode(false)
    if (suggesting && !suggestion) return setStatus("suggestion cancelled — empty replacement")
    if (!suggesting && !note) return
    if (!file) return
    setComments((list) => [
      ...list,
      makeComment({
        path: file.path,
        side: sideOf(target.line),
        line: numberOf(target.line),
        quote: target.line.text,
        note,
        severity: draftSeverity(),
        category: draftCategory(),
        endLine: target.endLine ? numberOf(target.endLine) : undefined,
        suggestion: suggesting ? suggestion : undefined,
      }),
    ])
    const side = sideOf(target.line)
    const lineNo = numberOf(target.line)
    const at = rows().findIndex(
      (row) => row.kind === "line" && sideOf(row.line) === side && numberOf(row.line) === lineNo,
    )
    if (at >= 0) {
      setCursor(at)
      if (at < top()) setTop(Math.max(0, at))
      else if (at > top() + view() - 1) setTop(Math.max(0, at - view() + 1))
    }
    persist()
    const commit = commitView()
    setStatus(
      commit
        ? `comment queued · ${draftSeverity()}/${draftCategory()} · commit ${commit.short} · sends against ${props.base}`
        : `comment queued · ${draftSeverity()}/${draftCategory()}`,
    )
  }

  const sendComments = async (list: Comment[]) => {
    const target = session()
    if (!target) {
      setStatus("no target session — press o")
      return void openPicker()
    }
    setError("")
    try {
      const prompt = buildPrompt(list, { base: props.base, fileCount: files().length })
      const checklistText = checklistPrompt(checklist())
      const notesText = notesPrompt(notes(), { paths: files().map((file) => file.path) })
      const gapList = gaps()
      const gapText =
        gapList.length > 0
          ? `Missing test changes: ${gapList.map((gap) => gap.source).join(", ")}`
          : ""
      const blocks = [
        prompt,
        checklistText ? `Checklist\n${checklistText}` : "",
        notesText ? `Author notes\n${notesText}` : "",
        gapText,
      ].filter(Boolean)
      const safe = safePrompt(blocks.join("\n\n"))
      await sendPrompt(target.id, safe.text)
      if (safe.redacted) setStatus("sent with secrets redacted")
      const ids = new Set(list.map((comment) => comment.id))
      setComments((all) => all.map((comment) => (ids.has(comment.id) ? { ...comment, status: "sent" } : comment)))
      persist()
      setStatus(`sent ${list.length} → ${target.title ?? target.id}`)
    } catch (caught) {
      setError((caught as Error).message)
    }
  }

  const send = async (only?: Comment) => {
    if (only?.status === "detached") return setStatus("that comment lost its line — delete it or move it")
    const list = only ? [only] : queued()
    if (list.length === 0) return setStatus("nothing to send")
    await sendComments(list)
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

  const applyReload = (next: DiffFile[], note: string, reason: string) => {
    setAllFiles(next)
    setExpandedFolds(new Set<string>())
    setComments((list) => reanchor(list, next))
    setSelecting(null)
    if (!next.some((file) => file.path === currentPath())) setCurrentPath(next[0]?.path ?? "")
    clamp()
    setStatus([reason, note].filter(Boolean).join(" · "))
    persist()
  }

  const reload = async (reason: string) => {
    try {
      const { base, head } = await resolveDiffBase(props.options)
      if (!head) throw new Error("no commits to stream")
      const collected: DiffFile[] = []
      let painted = 0
      const result = await streamDiff({
        read: chunkReader(diffStream({ ...props.options, base }), RELOAD_CHUNK),
        onFile: (batch) => {
          collected.push(...batch)
          if (collected.length - painted >= RELOAD_BATCH) {
            painted = collected.length
            setAllFiles([...collected])
          }
        },
      })
      const next = await finishStreamedDiff(result.files, props.options, base)
      applyReload(next.files, next.note, reason)
    } catch {
      try {
        const { files: next, note } = await loadDiff(props.options)
        applyReload(next, note, `${reason} (fallback)`)
      } catch (caught) {
        setError((caught as Error).message)
      }
    }
  }

  /**
   * Hands the tty to an external editor. The renderer owns the alt screen, so
   * it must be suspended before the spawn and resumed after, even when the
   * editor throws.
   */
  const withTerminalHandedOff = async <T,>(work: () => Promise<T>): Promise<T> => {
    renderer.suspend()
    try {
      return await work()
    } finally {
      renderer.resume()
    }
  }

  const openCurrentLine = async () => {
    const target = editorTarget(currentFile(), rows()[cursor()])
    if (!target) return setStatus("nothing to open on this line")
    const choice = editorFromEnv(process.env)
    if (!choice.ok) return setStatus(choice.message)
    const host = detectMultiplexer(process.env)
    const name = path.basename(choice.editor.split(/\s+/)[0] ?? "")
    if ((host.tmux && name === "tmux") || (host.screen && name === "screen")) {
      return setStatus(`${name} is this TUI's multiplexer; open a pane instead`)
    }

    const result = await withTerminalHandedOff(() =>
      openInEditor({
        editor: choice.editor,
        path: path.resolve(props.repo, target.path),
        line: target.line,
        run: spawnInheritedEditor,
      }),
    )
    if (!result.ok) return setStatus(result.message)
    await reload("edited")
    return setStatus("editor exited")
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
    trackTime()
    const commentCounts: Record<string, number> = {}
    for (const comment of comments()) {
      commentCounts[comment.path] = (commentCounts[comment.path] ?? 0) + 1
    }
    const sample = sampleFrom({
      startedAt: startedAt(),
      endedAt: Date.now(),
      base: props.base,
      files: allFiles().map((file) => ({ path: file.path, loc: fileSize(file) })),
      fileMs: Object.fromEntries(fileMs),
      comments: commentCounts,
    })
    void appendSample(sample)
      .catch(() => undefined)
      .finally(() => {
        renderer.destroy()
        process.exit(0)
      })
  }

  const startMacro = (key: string) => {
    setRecording(startRecording(macros(), key))
    setError("")
    setStatus(`recording @${key} · Q stops`)
  }

  const stopMacro = (state: RecordingState) => {
    const result = stopRecording(state)
    setMacros(result.book)
    setRecording(null)
    setStatus(`recorded ${describeMacro(state.key, result.macro)}`)
  }

  const replayMacro = (key: string) => {
    if (activeMacros.length === 0) replayRefusal = ""
    setError("")
    if (!canPlay(macros(), key)) {
      setStatus(`macro @${key} is not recorded · Q ${key} records one`)
      return
    }
    let keys: string[]
    try {
      keys = playKeys(macros()[key], { key, active: activeMacros })
    } catch (caught) {
      const message = caught instanceof MacroError ? caught.message : String(caught)
      replayRefusal = message
      setError(message)
      return
    }
    activeMacros.push(key)
    try {
      for (const token of keys) {
        dispatchKey?.(keyEvent(token))
        if (replayRefusal) return
      }
    } finally {
      activeMacros.pop()
    }
    setStatus(`played @${key} (${keys.length} keys)`)
  }

  usePaste((event: any) => {
    const text = typeof event === "string" ? event : (event?.text ?? "")
    if (composer() && text) setDraft((value) => value + text)
  })

  useKeyboard(
    function onKey(key: KeyStroke) {
      dispatchKey = onKey
      const name = key.name
      // Terminals disagree on shift: some report "J", some "j" with shift.
      const upper = key.shift === true || (typeof key.sequence === "string" && /^[A-Z]$/.test(key.sequence))

      const runAction = (id: ActionId) => {
        switch (id) {
          case "quit":
            return quit()
          case "move-down":
            return upper ? moveFile(takeCount()) : move(takeCount())
          case "move-up":
            return upper ? moveFile(-takeCount()) : move(-takeCount())
          case "move-file-down":
            return moveFile(takeCount())
          case "move-file-up":
            return moveFile(-takeCount())
          case "half-page-down":
            return move(half() * takeCount())
          case "half-page-up":
            return move(-half() * takeCount())
          case "page-down":
            return move(view() * takeCount())
          case "page-up":
            return move(-view() * takeCount())
          case "scroll-down":
            return setTop((value) => Math.min(Math.max(0, rows().length - view()), value + 1))
          case "scroll-up":
            return setTop((value) => Math.max(0, value - 1))
          case "top":
            return move(-rows().length)
          case "bottom":
            return move(rows().length)
          case "scroll-left":
            return scrollLeft(-4)
          case "scroll-right":
            return scrollLeft(4)
          case "scroll-start":
            return scrollLeft(-Infinity)
          case "go-to-file":
            setGoTo(true)
            setGoQuery("")
            setGoCursor(0)
            return
          case "filter":
            setFiltering(true)
            return setFilterDraft(pathFilter())
          case "comment":
            if (name === "return" && outlineShown()) return jumpOutline()
            return openComposer()
          case "delete-comment":
            return deleteComment()
          case "send-all":
            return void send()
          case "send-one": {
            const target = currentComment()
            if (!target) return setStatus("cursor is not on a comment")
            return void send(target)
          }
          case "pick-session":
            return void openPicker()
          case "reviewed":
            return markReviewed()
          case "reload":
            return void reload("reloaded")
          case "hide-reviewed": {
            const next = !hideReviewed()
            setHideReviewed(next)
            persist()
            if (next) {
              const first = tree().find(
                (row): row is TreeFile => row.kind === "file" && !reviewed().has(row.file.path),
              )
              if (first) selectFile(first.file.path)
              else setStatus("every file is reviewed")
            }
            return setStatus(next ? "reviewed hidden" : "reviewed shown")
          }
          case "toggle-noise":
            setNoise((value) => !value)
            persist()
            setCursor(0)
            setTop(0)
            setLeft(0)
            return setStatus(noise() ? "noise hidden" : "noise shown")
          case "watch":
            return toggleWatch()
          case "fold-open":
            return foldDir("open")
          case "fold-close":
            return foldDir("close")
          case "fold-toggle":
            return foldDir("toggle")
          default: {
            const uncovered: never = id
            throw new Error(`runAction: unhandled action ${uncovered}`)
          }
        }
      }

      const activeRecording = recording()
      if (activeRecording && activeMacros.length === 0) {
        if (upper && name === "q") {
          stopMacro(activeRecording)
          return
        }
        setRecording(recordKey(activeRecording, keyToken(key)))
      }

      if (helpOpen()) {
        if (name === "escape" || name === "q" || key.sequence === "?") {
          setHelpOpen(false)
          setHelpQuery("")
          return
        }
        if (name === "j" || name === "down") return setHelpCursor((i) => Math.min(Math.max(0, helpList().length - 1), i + 1))
        if (name === "k" || name === "up") return setHelpCursor((i) => Math.max(0, i - 1))
        if (name === "backspace") return setHelpQuery((value) => value.slice(0, -1))
        if (key.sequence && key.sequence.length === 1 && !key.ctrl && !key.meta) {
          setHelpQuery((value) => value + key.sequence)
        }
        return
      }

      if (paletteOpen()) {
        if (name === "escape" || key.sequence === ":") {
          setPaletteOpen(false)
          setPaletteQuery("")
          setPaletteCursor(0)
          setCommandHistoryState((state) => historyReset(state))
          return
        }
        if (name === "return") {
          const input = paletteQuery()
          if (input.trim().length === 0) {
            const chosen = paletteMatches()[paletteCursor()]
            setPaletteQuery("")
            setPaletteCursor(0)
            if (chosen) runCommand(chosen.command.id)
            else setPaletteOpen(false)
            return
          }
          setCommandHistoryState((state) => historyPush(state, input))
          runCommandLine(input)
          return
        }
        const edited = () => {
          setPaletteCursor(0)
          setCommandHistoryState((state) => historyReset(state))
        }
        if (name === "backspace") {
          setPaletteQuery((value) => value.slice(0, -1))
          edited()
          return
        }
        const recalling = commandHistoryState().cursor >= 0
        if (name === "down" || (key.ctrl && name === "n")) {
          if (recalling) {
            const next = historyDown(commandHistoryState())
            setCommandHistoryState(next)
            setPaletteQuery(historyValue(next))
            setPaletteCursor(0)
            return
          }
          return setPaletteCursor((i) => movePaletteCursor(i, 1, paletteMatches().length))
        }
        if (name === "up" || (key.ctrl && name === "p")) {
          if (recalling || (paletteQuery().length === 0 && commandHistoryState().entries.length > 0)) {
            const next = historyUp(commandHistoryState(), paletteQuery())
            setCommandHistoryState(next)
            setPaletteQuery(historyValue(next))
            setPaletteCursor(0)
            return
          }
          return setPaletteCursor((i) => movePaletteCursor(i, -1, paletteMatches().length))
        }
        if (!paletteArgumentMode() && paletteQuery().length === 0) {
          if (name === "j") return setPaletteCursor((i) => movePaletteCursor(i, 1, paletteMatches().length))
          if (name === "k") return setPaletteCursor((i) => movePaletteCursor(i, -1, paletteMatches().length))
        }
        if (!paletteArgumentMode() && name === "tab") {
          const completion = completeCommand(paletteQuery())[0]
          if (!completion) return
          setPaletteQuery(completion.completed)
          setPaletteCursor(0)
          return
        }
        if (key.sequence && key.sequence.length === 1 && !key.ctrl && !key.meta) {
          setPaletteQuery((value) => value + key.sequence)
          edited()
        }
        return
      }

      if (historyOpen()) {
        if (name === "escape" || name === "q") {
          closeHistory()
          return setStatus("history closed")
        }
        if (name === "j" || name === "down") return moveHistory(1)
        if (name === "k" || name === "up") return moveHistory(-1)
        if (name === "return") return openHistoryCommit()
        return
      }

      if (commitsOpen()) {
        if (name === "escape" || name === "q") {
          closeCommits()
          return setStatus("commits closed")
        }
        if (name === "j" || name === "down") return moveCommit(1)
        if (name === "k" || name === "up") return moveCommit(-1)
        if (name === "return") {
          void openCommit()
          return
        }
        return
      }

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

      if (searching()) {
        if (name === "escape") {
          setSearching(false)
          setSearchDraft("")
          setStatus("search cancelled")
          return
        }
        if (name === "return") {
          const outcome = findMatches(files(), searchDraft())
          setSearching(false)
          setSearchQuery(searchDraft())
          setError("")
          if (!outcome.ok) {
            setError(outcome.message)
            return
          }
          if (outcome.matches.length === 0) return setStatus("no matches")
          setSearchIndex(0)
          jumpToMatch(outcome.matches[0])
          const skipped = outcome.skippedFiles > 0 ? ` · ${outcome.skippedFiles} large skipped` : ""
          return setStatus(
            `${outcome.matches.length} matches${outcome.truncated ? " (truncated)" : ""}${skipped}`,
          )
        }
        if (name === "backspace") return setSearchDraft((value) => value.slice(0, -1))
        if (key.ctrl && name === "u") return setSearchDraft("")
        if (name === "space") return setSearchDraft((value) => value + " ")
        if (key.sequence && key.sequence.length === 1 && !key.ctrl && !key.meta) {
          setSearchDraft((value) => value + key.sequence)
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
        if (key.ctrl && name === "y") {
          setSuggestionMode((value) => !value)
          return setStatus(suggestionMode() ? "suggestion mode — draft is the replacement" : "note mode")
        }
        if (name === "escape") {
          setComposer(null)
          setSuggestionMode(false)
          return
        }
        if (name === "return") return saveComposer()
        if (name === "tab") {
          if (key.shift) setDraftCategory((value) => nextCategory(value))
          else setDraftSeverity((value) => nextSeverity(value))
          return
        }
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

      if (key.sequence === "?" || (name === "slash" && upper)) {
        setHelpOpen(true)
        setHelpQuery("")
        setHelpCursor(0)
        return
      }
      if (key.sequence === ":" || name === "colon") {
        setPaletteOpen(true)
        setPaletteQuery("")
        setPaletteCursor(0)
        return
      }
      if (key.ctrl && name === "s") {
        setSplit((value) => !value)
        setDragAnchor(null)
        return setStatus(split() ? "side by side" : "unified")
      }
      if (key.ctrl && name === "q") {
        setQuickfixOpen((value) => !value)
        setQuickfixCursor(0)
        return
      }
      if (quickfixOpen()) {
        if (name === "escape" || name === "q") return setQuickfixOpen(false)
        if (name === "j" || name === "down") {
          return setQuickfixCursor((index) => quickfixNext(quickfixItems(), index))
        }
        if (name === "k" || name === "up") {
          return setQuickfixCursor((index) => quickfixPrev(quickfixItems(), index))
        }
        if (name === "return") {
          const item = quickfixItemAt(quickfixItems(), quickfixCursor())
          setQuickfixOpen(false)
          if (item) jumpToMark({ path: item.path, line: item.line, side: "new" }, true)
          return
        }
        return
      }
      if (key.ctrl && name === "x") {
        setChecklistOpen((value) => !value)
        return
      }
      if (checklistOpen()) {
        if (name === "escape" || name === "q") return setChecklistOpen(false)
        if (name === "j" || name === "down") {
          return setChecklistSelected((i) => Math.min(checklist().length - 1, i + 1))
        }
        if (name === "k" || name === "up") return setChecklistSelected((i) => Math.max(0, i - 1))
        if (name === "x") {
          setChecklist((items) => toggleItem(items, checklistSelected()))
          return
        }
        return
      }

      if (key.ctrl && name === "c") return quit()

      const digit = countDigit(keyToken(key), props.counts !== false)
      if (digit !== null) {
        setCount((value) => Math.min(999, value * 10 + digit))
        return
      }

      if (selecting() !== null) {
        if (name === "escape" || ((name === "v" || name === "V") && upper)) return cancelSelection()
        if (name === "j" || name === "down") return move(1)
        if (name === "k" || name === "up") return move(-1)
        const operator = parseOperator(name, "")
        if (operator && !upper) {
          if (operator.operator === "yank") return yankSelection()
          if (operator.operator === "delete") return deleteSelectionComments()
        }
        if (name === "c" || name === "return") return openSelectionComposer()
        return
      }

      if (name === "escape") {
        if (commitView()) {
          void leaveCommitView()
          return
        }
        if (historyDiff()) return leaveHistoryView()
        if (showBudget()) {
          setShowBudget(false)
          return
        }
        return
      }

      if (pending() === "") {
        const token = keyToken(key)
        if (keyPrefixes.has(token)) {
          setPending(token)
          return
        }
        const action = actionForKey(token, keyBindings, DEFAULT_BINDINGS)
        if (action !== null) {
          runAction(action)
          return
        }
      }

      // Two-key prefixes, as in vim: gg, dd, zo/zc/za.
      if (pending() === "g") {
        setPending("")
        if (name === "h" && !upper) return void openHistory()
        if (name === "d") {
          const line = currentLine()
          const imports = parseImports(line?.text ?? "")
          for (const imported of imports) {
            const hit = resolveSpecifier(imported.specifier, currentPath(), allFiles().map((file) => file.path))
            if (!hit) continue
            setPathFilter("")
            setHideReviewed(false)
            setNoise(false)
            selectFile(hit.path)
            return setStatus(`${imported.specifier} → ${hit.path}`)
          }
          return setStatus(imports.length > 0 ? `no diff match for ${imports[0].specifier}` : "no import on this line")
        }
        if (name === "e" && !upper) return void openCurrentLine()
        if (name === "t") {
          const url = ticketUrls(tickets(), ticketConfig())[0]
          if (!url) return setStatus("no ticket configured for this branch")
          void openTicket(url).then((opened) => setStatus(opened ? `opened ${url}` : `cannot open ${url}`))
          return
        }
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
        if (name === "h") return stepFocus(forward ? 1 : -1)
        if (name === "f" || name === "F") return moveFile(forward ? 1 : -1)
        if (name === "g") {
          const entry = nextInPlaylist(playlist(), currentPath(), reviewed())
          if (entry) selectFile(entry.path)
          return
        }
        if (name === "o") return stepJump(forward ? 1 : -1)
        return
      }
      if (pending() === "m") {
        setPending("")
        if (/^[a-z]$/.test(name)) {
          const row = rows()[cursor()]
          if (row?.kind === "line") {
            const mark = { path: currentPath(), line: numberOf(row.line), side: sideOf(row.line) }
            const outcome = setMark(marks(), name, mark)
            if (outcome.ok) {
              setMarks(outcome.marks)
              persist()
              setStatus(`mark ${name} · ${mark.path}:${mark.line}`)
            } else setStatus(outcome.error)
          }
        }
        return
      }
      if (pending() === "'" || pending() === "quote") {
        setPending("")
        if (/^[a-z]$/.test(name)) {
          const outcome = getMark(marks(), name)
          if (outcome.ok && outcome.mark) jumpToMark(outcome.mark, true)
          else setStatus(`mark ${name} is not set`)
        }
        return
      }
      if (pending() === "z") {
        setPending("")
        if (name === "o") return foldDir("open")
        if (name === "c") return foldDir("close")
        if (name === "a") return foldDir("toggle")
        return
      }
      if (pending() === "Q") {
        setPending("")
        if (/^[a-z]$/.test(name)) return startMacro(name)
        return setStatus("macro key must be one letter a-z")
      }
      if (pending() === "@") {
        setPending("")
        if (/^[a-z]$/.test(name)) return replayMacro(name)
        return setStatus("macro key must be one letter a-z")
      }

      if ((name === "y" || name === "Y") && !key.ctrl && !key.meta) {
        if (parseOperator("y", "")?.operator === "yank") return upper || name === "Y" ? yankFile() : yankLine()
      }

      if (name === "space") {
        setFileSelection((value) => togglePath(value, currentPath()))
        return
      }
      if (name === "m") return setPending("m")
      if (name === "'" || name === "quote" || key.sequence === "'") return setPending("'")
      if (name === "@" || name === "at" || key.sequence === "@") return setPending("@")
      if (key.ctrl && name === "o") {
        setGoTo(true)
        setGoQuery("")
        setGoCursor(0)
        return
      }
      if (key.ctrl && name === "i") return stepJump(1)
      if (key.ctrl && (name === "n" || name === "j")) return moveFile(takeCount())
      if (key.ctrl && name === "p") return moveFile(-takeCount())
      if (key.ctrl && name === "k") return moveFile(-takeCount())
      if (key.ctrl && (name === "f" || name === "d")) return move(half() * takeCount())
      if (key.ctrl && (name === "b" || name === "u")) return move(-half() * takeCount())
      if (key.ctrl && name === "e") return setTop((value) => Math.min(Math.max(0, rows().length - view()), value + 1))
      if (key.ctrl && name === "y") return setTop((value) => Math.max(0, value - 1))
      if (name === "pagedown") return move(view() * takeCount())
      if (name === "pageup") return move(-view() * takeCount())

      if (name === "slash" || key.sequence === "/") {
        setFiltering(true)
        setFilterDraft(pathFilter())
        return
      }
      if (name === "f" && upper) {
        setSearching(true)
        setSearchDraft(searchQuery())
        return
      }
      if (name === "n" || name === "N") return stepMatch(upper ? -1 : 1)
      if (name === "q" && upper) return setPending("Q")
      if (name === "q") return quit()
      if (name === "b" && upper) {
        void toggleBlame()
        return
      }
      if (name === "x" && upper) {
        const list = gaps()
        return setStatus(
          list.length === 0
            ? "every changed source file has a test change"
            : `${list.length} without tests: ${list.slice(0, 3).map((gap) => gap.source).join(", ")}`,
        )
      }
      if (name === "j" || name === "down") return upper ? moveFile(takeCount()) : move(takeCount())
      if (name === "k" || name === "up") return upper ? moveFile(-takeCount()) : move(-takeCount())
      if (name === "g") return upper ? move(rows().length) : setPending("g")
      if (name === "G") return move(rows().length)
      if (name === "h" && upper) {
        setSyntaxOn((value) => !value)
        return setStatus(syntaxOn() ? "syntax on" : "syntax off")
      }
      if (name === "h" || name === "left") return scrollLeft(-4)
      if (name === "l" || name === "right") return scrollLeft(4)
      if (name === "0") return scrollLeft(-Infinity)
      if (name === "z" && upper) return toggleFocus()
      if (name === "z") return setPending("z")
      if (name === "]" || name === "[") return setPending(name)
      if (name === "d") return setPending("d")
      if (name === "return" && outlineShown()) return jumpOutline()
      if (name === "c" || name === "return") return openComposer()
      if (name === "s" || name === "S") {
        if (!upper) return void send()
        const target = currentComment()
        if (!target) return setStatus("cursor is not on a comment")
        return void send(target)
      }
      if (name === "a" || name === "A") {
        const target = currentComment()
        if (!target) return setStatus("cursor is not on a comment")
        setComments((list) =>
          list.map((comment) =>
            comment.id === target.id
              ? upper
                ? { ...comment, category: nextCategory(categoryOf(comment)) }
                : { ...comment, severity: nextSeverity(severityOf(comment)) }
              : comment,
          ),
        )
        persist()
        return setStatus(
          upper
            ? `category ${categoryLabel(nextCategory(categoryOf(target)))}`
            : `severity ${nextSeverity(severityOf(target))}`,
        )
      }
      if (name === "e" && upper) {
        void exportReview("markdown")
        return
      }
      if (name === "o" && upper) return toggleOutline()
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
      if ((name === "v" || name === "V") && upper) return startSelection()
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
      if (name === "t") {
        setShowBudget((value) => !value)
        return
      }
      if (name === "w" && upper) {
        setWrap((value) => !value)
        return setStatus(wrap() ? "wrap on" : "wrap off")
      }
      if (name === "w") return toggleWatch()
    },
    {},
  )

  onMount(() => {
    applyPalette(
      resolvePalette({
        mode: props.theme ?? detectBackground(process.env),
        noColor: props.noColor,
        colorDepth: detectColorDepth(process.env),
      }),
    )
    const loadedNotes = readNotesFile(path.join(props.repo, NOTE_PATH))
    setNotes(loadedNotes.notes)
    if (loadedNotes.warnings.length > 0) setStatus(loadedNotes.warnings.join(" · "))
    const loaded = readChecklistFile(path.join(props.repo, CHECKLIST_PATH))
    setChecklist(loaded.items)
    if (loaded.warnings.length > 0) setStatus(loaded.warnings.join(" · "))
    const first = tree().find((row): row is TreeFile => row.kind === "file")
    if (first) setCurrentPath(first.file.path)
    const index = rows().findIndex((row) => row.kind === "line")
    if (index > 0) setCursor(index)
    setStartedAt(Date.now())
    const tick = setInterval(() => setNow(Date.now()), 1_000)
    onCleanup(() => clearInterval(tick))
  })

  const treeOffset = createMemo(() => {
    const list = tree()
    const index = list.findIndex((row) => row.kind === "file" && row.file.path === currentFile()?.path)
    return Math.max(0, Math.min(index - Math.floor(view() / 2), Math.max(0, list.length - view())))
  })

  const shownTree = createMemo(() => {
    const list = tree()
    const start = treeOffset()
    return list.slice(start, start + view())
  })

  const shownRows = createMemo(() => rows().slice(top(), top() + view()))
  const focusView = createMemo(() => {
    const block = focusBlock()
    const bounds = focusBoundsNow()
    if (!focusMode() || !block || !bounds) return null
    const height = focusHeight()
    const window = focusWindow(rows(), block, FOCUS_CONTEXT)
    const start = Math.max(bounds.from, Math.min(top(), Math.max(bounds.from, bounds.to - height + 1)))
    return { start, rows: window.slice(start - bounds.from, start - bounds.from + height) }
  })
  const bodyRows = createMemo(() => focusView()?.rows ?? shownRows())
  const bodyTop = createMemo(() => focusView()?.start ?? top())
  const splitView = createMemo(() => splitViewRows(rows()))
  const splitStart = createMemo(() => {
    const list = splitView()
    const at = list.findIndex((row) => {
      if (row.kind !== "pair") return row.row >= top()
      const last = row.right?.row ?? row.left?.row ?? 0
      return last >= top()
    })
    return Math.max(0, at)
  })
  const shownSplit = createMemo(() => splitView().slice(splitStart(), splitStart() + view()))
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

  const shownHistory = createMemo(() => {
    const size = 8
    const start = Math.max(0, Math.min(historyCursor() - 3, Math.max(0, historyCommits().length - size)))
    return { list: historyCommits().slice(start, start + size), start }
  })

  const shownCommits = createMemo(() => {
    const size = 8
    const start = Math.max(0, Math.min(commitCursor() - 3, Math.max(0, commitList().length - size)))
    return { list: commitList().slice(start, start + size), start }
  })

  return (
    <box flexDirection="column" width="100%" height="100%">
      <box
        flexDirection="row"
        flexGrow={1}
        onMouseDown={(event: TuiMouseEvent) => handleMouse(event, mouseView())}
        onMouseDrag={(event: TuiMouseEvent) => handleMouse(event, mouseView())}
        onMouseUp={(event: TuiMouseEvent) => handleMouse(event, mouseView())}
        onMouseScroll={(event: TuiMouseEvent) => handleMouse(event, mouseView())}
      >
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
            <Show when={commitView()}>
              <Span fg={C.hunk}> commit {commitView()!.short}</Span>
            </Show>
            <Show when={currentFile()}>
              <Span fg={STATUS_COLOR[currentFile()!.status]}>
                {"  "}
                {STATUS_MARK[currentFile()!.status]}
              </Span>
              <Span fg={C.add}> +{currentFile()!.additions}</Span>
              <Span fg={C.del}> -{currentFile()!.deletions}</Span>
              <Show when={currentFile()?.meta?.note}>
                <Span fg={C.muted}> · {notePreview(currentFile()?.meta?.note)}</Span>
              </Show>
              <Span fg={reviewed().has(currentFile()!.path) ? C.reviewed : C.muted}>
                {reviewed().has(currentFile()!.path) ? "  reviewed" : ""}
              </Span>
              <Span fg={C.muted}> {riskLabel(currentRisk().score)} risk</Span>
              <Show when={currentNote()}>
                <Span fg={C.comment}> · {currentNote().slice(0, 60)}</Span>
              </Show>
              <Show when={ticketLine(tickets(), ticketConfig())}>
                <Span fg={C.hunk}> · {ticketLine(tickets(), ticketConfig())}</Span>
              </Show>
            </Show>
          </text>

          <Show when={focusMode() && focusBlock()}>
            <text wrapMode="none">
              <Span fg={C.hunk}>
                {`focus ${focusIndexClamped() + 1}/${focusBlocks().length} · hunk ${focusBlock()!.header}`}
              </Span>
              <Span fg={C.muted}>
                {`  ${focusStats().done}/${focusStats().total} seen · ]h next · [h previous · Z off`}
              </Span>
            </text>
          </Show>

          <Show
            when={split() && !focusMode()}
            fallback={
              <For each={bodyRows()}>
                {(row, index) =>
                  row.kind === "hunk" ? (
                    <HunkView header={row.header} />
                  ) : row.kind === "fold" ? (
                    <FoldView hidden={row.hidden} selected={bodyTop() + index() === cursor()} />
                  ) : row.kind === "comment" ? (
                    <CommentView comment={row.comment} selected={bodyTop() + index() === cursor()} />
                  ) : (
                    <LineView
                      line={row.line}
                      runs={row.runs}
                      syntax={syntaxOn() ? highlight(row.line.text, language()) : null}
                      movedTo={
                        row.line.kind === "del"
                          ? moves().deleted.get(row.line.oldNo ?? -1)
                          : moves().added.get(row.line.newNo ?? -1)
                      }
                      blame={
                        blameOn()
                          ? blameCells().get(row.line.newNo ?? row.line.oldNo ?? 0)
                          : undefined
                      }
                      selected={bodyTop() + index() === cursor()}
                      left={left()}
                      width={contentWidth()}
                      whitespace={whitespaceMode()}
                    />
                  )
                }
              </For>
            }
          >
            <SideBySideView
              rows={shownSplit()}
              selected={cursor()}
              width={contentWidth() + 11}
              wrap={wrap()}
            />
          </Show>
        </box>

        <Show when={outlineShown()}>
          <box
            width={OUTLINE_COLUMN_WIDTH}
            border
            borderStyle="single"
            borderColor={C.border}
            title="outline"
            flexDirection="column"
          >
            <OutlinePanel
              entries={outlineEntries()}
              totalRows={rows().length}
              height={view()}
              activeIndex={outlineActive()}
              width={OUTLINE_COLUMN_WIDTH - 2}
            />
          </box>
        </Show>
      </box>

      <box height={3} flexDirection="column" paddingLeft={1}>
        <text wrapMode="none">
          <Span fg={C.accent}>target </Span>
          <Span fg={session() ? C.text : C.muted}>{session() ? sessionLabel(session()!) : "none — press o"}</Span>
          <Span fg={C.muted}>
            {"   "}
            {files().length} files · {Math.min(cursor() + 1, rows().length)}/{rows().length} ·{" "}
            {queued().length} queued ·{" "}
            {detached().length} detached · {index().sent.length} sent
            {watching() ? " · watch" : ""}
            {noise() ? " · noise hidden" : ""}
            {hideReviewed() ? " · reviewed hidden" : ""}
            {pathFilter() ? ` · /${pathFilter()}/` : ""}
            {recording() ? ` · recording @${recording()!.key}` : ""}
          </Span>
          <BudgetLine
            state={budgetVerdict()}
            loc={budgetSize().changedLoc}
            elapsedMs={budgetElapsed()}
            rate={budgetRate()}
          />
        </text>
        <Show
          when={error()}
          fallback={
            <Footer
              context={footerContext()}
              width={dimensions().width}
              position={` ${Math.min(cursor() + 1, rows().length)}/${rows().length} · ${playlistLine()}`}
            />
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

      <Show when={showBudget()}>
        <BudgetPanel
          state={budgetVerdict()}
          loc={budgetSize().changedLoc}
          elapsedMs={budgetElapsed()}
          rate={budgetRate()}
          width={dimensions().width}
          chunk={nextChunk()}
          chunkCount={budgetChunks().length}
        />
      </Show>

      <Show when={goTo()}>
        <GoToOverlay
          query={goQuery()}
          matches={shownGo().list}
          cursor={goCursor()}
          start={shownGo().start}
          width={dimensions().width}
        />
      </Show>

      <Show when={filtering()}>
        <FilterOverlay
          draft={filterDraft()}
          invalid={filterInvalid()}
          matches={files().length}
          treeWidth={treeWidth()}
        />
      </Show>

      <Show when={searching()}>
        <SearchOverlay
          draft={searchDraft()}
          count={searchMatches().length}
          truncated={searchTruncated()}
          message={searchError()}
          treeWidth={treeWidth()}
        />
      </Show>

      <Show when={composer()}>
        <ComposerOverlay
          path={currentFile()?.path ?? ""}
          line={numberOf(composer()!.line)}
          draft={draft()}
          treeWidth={treeWidth()}
          severity={draftSeverity()}
          category={draftCategory()}
        />
      </Show>

      <Show when={composer() && (suggestionMode() || composerBar()?.range)}>
        <box position="absolute" bottom={7} left={treeWidth()} right={1} height={1} flexDirection="column">
          <SelectionBar
            loc={`${currentFile()?.path ?? ""}:${composerBar()?.loc ?? ""}`}
            hint={
              suggestionMode()
                ? "replacement text · ctrl+y note · enter save · esc cancel"
                : "range · ctrl+y suggestion · enter save · esc cancel"
            }
            suggestion={suggestionMode()}
          />
        </box>
      </Show>

      <Show when={selecting() !== null}>
        <box
          position="absolute"
          bottom={3}
          left={treeWidth()}
          right={1}
          height={3}
          border
          borderStyle="single"
          borderColor={selectionFailure() ? C.error : C.accent}
          backgroundColor={C.panel}
          title=" range "
          flexDirection="column"
        >
          <SelectionBar
            loc={`${currentFile()?.path ?? ""}:${selection() ? rangeLoc(selection()!) : ""}`}
            hint="j/k extend · y yank · d delete · c comment · esc cancel"
            error={describeFailure(selectionFailure())}
          />
        </box>
      </Show>

      <Show when={picker()}>
        <PickerOverlay
          sessions={shownSessions().list}
          cursor={pickCursor()}
          start={shownSessions().start}
          loading={loadingSessions()}
          error={error()}
          width={dimensions().width}
          label={sessionLabel}
        />
      </Show>

      <Show when={checklistOpen()}>
        <ChecklistPanel items={checklist()} selected={checklistSelected()} width={dimensions().width} />
      </Show>

      <Show when={helpOpen()}>
        <HelpOverlay
          entries={helpEntries()}
          width={dimensions().width}
          height={dimensions().height}
          query={helpQuery()}
          cursor={helpCursor()}
        />
      </Show>

      <Show when={quickfixOpen()}>
        <QuickfixPanel
          items={quickfixItems()}
          cursor={quickfixCursor()}
          start={Math.max(0, Math.min(quickfixCursor() - 5, Math.max(0, quickfixItems().length - 12)))}
          height={12}
          width={dimensions().width}
        />
      </Show>

      <Show when={historyOpen()}>
        <box
          position="absolute"
          bottom={3}
          left={Math.floor(dimensions().width / 5)}
          right={Math.floor(dimensions().width / 5)}
          height={13}
          border
          borderStyle="single"
          borderColor={C.accent}
          backgroundColor={C.panel}
          title={` history · ${historyPath()} · ${historyCommits().length} commits `}
          flexDirection="column"
        >
          <Show when={!historyLoading()} fallback={<text fg={C.muted}>reading git log…</text>}>
            <Show
              when={historyCommits().length > 0}
              fallback={<text fg={C.muted}>no commits touched this file</text>}
            >
              <For each={shownHistory().list}>
                {(commit, index) => (
                  <text
                    wrapMode="none"
                    bg={shownHistory().start + index() === historyCursor() ? C.selected : undefined}
                  >
                    <Span fg={shownHistory().start + index() === historyCursor() ? C.accent : C.dim}>
                      {shownHistory().start + index() === historyCursor() ? "▸ " : "  "}
                    </Span>
                    <Span fg={C.hunk}>{commit.sha.slice(0, 7)}</Span>
                    <Span fg={shownHistory().start + index() === historyCursor() ? C.text : C.muted}>
                      {" "}
                      {commit.subject}
                    </Span>
                    <Span fg={C.dim}>
                      {" "}
                      {commit.author} {formatAge(commit.time, now())}
                    </Span>
                  </text>
                )}
              </For>
            </Show>
          </Show>
          <text wrapMode="none" fg={C.dim}>
            j/k move · enter read the commit · esc back to the review
          </text>
        </box>
      </Show>

      <Show when={commitsOpen()}>
        <box
          position="absolute"
          bottom={3}
          left={Math.floor(dimensions().width / 5)}
          right={Math.floor(dimensions().width / 5)}
          height={13}
          border
          borderStyle="single"
          borderColor={C.accent}
          backgroundColor={C.panel}
          title={` commits · ${commitList().length} `}
          flexDirection="column"
        >
          <Show when={!commitsLoading()} fallback={<text fg={C.muted}>reading git log…</text>}>
            <Show
              when={commitList().length > 0}
              fallback={<text fg={C.muted}>no commits between {props.base} and HEAD</text>}
            >
              <For each={shownCommits().list}>
                {(commit, index) => (
                  <text
                    wrapMode="none"
                    bg={shownCommits().start + index() === commitCursor() ? C.selected : undefined}
                  >
                    <Span fg={shownCommits().start + index() === commitCursor() ? C.accent : C.dim}>
                      {shownCommits().start + index() === commitCursor() ? "▸ " : "  "}
                    </Span>
                    <Span fg={C.hunk}>{commit.short}</Span>
                    <Span fg={shownCommits().start + index() === commitCursor() ? C.text : C.muted}>
                      {" "}
                      {commit.subject}
                    </Span>
                    <Span fg={C.dim}> {commit.author}</Span>
                  </text>
                )}
              </For>
            </Show>
          </Show>
          <text wrapMode="none" fg={C.dim}>
            j/k move · enter reads the commit · esc back to the branch diff
          </text>
        </box>
      </Show>

      <Show when={paletteOpen()}>
        <PaletteOverlay
          query={paletteQuery()}
          matches={paletteMatches().map((match) => match.command)}
          cursor={paletteCursor()}
          start={paletteStartRow()}
          width={dimensions().width}
        />
      </Show>
    </box>
  )
}
