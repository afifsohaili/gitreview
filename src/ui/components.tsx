import { For, Show } from "solid-js"
import type { DiffLine } from "../types"
import type { Comment } from "../comments"
import type { Run } from "../highlight"
import type { Token, TokenKind } from "../syntax"
import { sliceText } from "../text"
import { lineWhitespaceText, type WhitespaceMode } from "../whitespace"
import { composeLine } from "./line-runs"
import { STATUS_MARK } from "../patch"
import type { TreeRow } from "../tree"
import { C, STATUS_COLOR } from "./theme"
import { resolveGlyphs } from "./theme-detect"
import { categoryLabel, categoryOf, severityColor, severityMark, severityOf } from "../comments"

const G = resolveGlyphs(process.env)

function syntaxColor(kind: TokenKind): string {
  switch (kind) {
    case "keyword":
      return C.hunk
    case "string":
      return C.add
    case "number":
      return C.accent
    case "comment":
      return C.muted
    case "type":
      return C.comment
    case "function":
      return C.accent
    case "punctuation":
      return C.dim
    default:
      return C.text
  }
}

export type TreeDir = Extract<TreeRow, { kind: "dir" }>
export type TreeFile = Extract<TreeRow, { kind: "file" }>

/** In @opentui/solid 0.3.1 a span reads colours from `style`, not from `fg`/`bg` props. */
export const Span = (props: any) => {
  const { fg, bg, attributes, style, children: _children, ...rest } = props
  const spanStyle = () => ({ fg: props.fg, bg: props.bg, attributes: props.attributes, ...props.style })
  return (
    <span {...rest} style={spanStyle()}>
      {props.children}
    </span>
  )
}

export function TreeDirView(props: { row: TreeDir }) {
  return (
    <text wrapMode="none">
      <Span fg={C.dim}>{"  ".repeat(props.row.depth)}</Span>
      <Span fg={C.hunk}>{props.row.collapsed ? G.treeClosed : G.treeOpen} </Span>
      <Span fg={C.text}>{props.row.name}/ </Span>
      <Span fg={C.muted}>{props.row.files}</Span>
      <Span fg={C.add}> +{props.row.additions}</Span>
      <Span fg={C.del}> -{props.row.deletions}</Span>
    </text>
  )
}

/** Metadata notes are one header line; keep them short enough for the tree row. */
export function notePreview(note: string | undefined, limit = 80): string {
  if (!note) return ""
  const clean = note.replace(/\s+/g, " ").trim()
  if (clean.length <= limit) return clean
  return `${clean.slice(0, Math.max(0, limit - 1))}…`
}

export function TreeFileView(props: {
  row: TreeFile
  current: boolean
  reviewed: boolean
  comments: number
}) {
  const file = props.row.file
  return (
    <text wrapMode="none" bg={props.current ? C.selected : undefined}>
      <Span fg={C.dim}>{"  ".repeat(props.row.depth)}</Span>
      <Span fg={props.reviewed ? C.reviewed : STATUS_COLOR[file.status]}>{STATUS_MARK[file.status]}</Span>
      <Span fg={props.reviewed ? C.reviewed : props.current ? C.text : C.muted}>
        {" "}
        {file.path.split("/").pop()}
      </Span>
      <Span fg={props.reviewed ? C.reviewed : C.add}> +{file.additions}</Span>
      <Span fg={props.reviewed ? C.reviewed : C.del}> -{file.deletions}</Span>
      <Show when={file.meta?.note}>
        <Span fg={C.muted}> {notePreview(file.meta?.note)}</Span>
      </Show>
      {props.comments > 0 ? <Span fg={C.comment}> ●{props.comments}</Span> : null}
    </text>
  )
}

export function HunkView(props: { header: string }) {
  return (
    <text wrapMode="none" fg={C.hunk} bg={C.hunkBg}>
      {props.header}
    </text>
  )
}

export function FoldView(props: { hidden: number; selected: boolean }) {
  return (
    <text wrapMode="none" bg={props.selected ? C.selected : undefined}>
      <Span fg={C.dim}>{"      "}</Span>
      <Span fg={C.muted}>{`⋯ ${props.hidden} hidden line${props.hidden === 1 ? "" : "s"}`}</Span>
    </text>
  )
}

export function LineView(props: {
  line: DiffLine
  runs: Run[] | null
  syntax?: Token[] | null
  blame?: string
  movedTo?: number
  selected: boolean
  left: number
  width: number
  whitespace?: WhitespaceMode
}) {
  const line = props.line
  const background = line.kind === "add" ? C.addBg : line.kind === "del" ? C.delBg : undefined
  const changed = line.kind === "add" ? C.addChangedBg : C.delChangedBg
  const marks = () => props.whitespace !== undefined && props.whitespace !== "off"
  const segments = () =>
    !marks() && (props.syntax || props.runs)
      ? composeLine(line.text, props.syntax ?? null, props.runs, props.left, props.width)
      : null
  return (
    <text wrapMode="none" bg={props.selected ? C.selected : background}>
      {props.blame ? <Span fg={C.reviewed}>{props.blame}</Span> : null}
      <Span fg={props.selected ? C.accent : C.dim}>{String(line.oldNo ?? "").padStart(4)}</Span>
      <Span fg={C.dim}> </Span>
      <Span fg={props.selected ? C.accent : C.muted}>{String(line.newNo ?? "").padStart(4)}</Span>
      {props.movedTo !== undefined ? <Span fg={C.hunk}>{` ⇄${props.movedTo}`}</Span> : null}
      <Span fg={C.dim}> </Span>
      <Span fg={line.kind === "add" ? C.add : line.kind === "del" ? C.del : C.muted}>
        {line.kind === "add" ? G.added : line.kind === "del" ? G.removed : " "}
      </Span>
      {marks() ? (
        <Span fg={C.text}>
          {lineWhitespaceText(
            line.text,
            props.left,
            props.width,
            props.whitespace!,
            G.treeOpen === "v",
          )}
        </Span>
      ) : segments() ? (
        <For each={segments()}>
          {(segment) => (
            <Span fg={syntaxColor(segment.kind)} bg={segment.changed ? changed : undefined}>
              {segment.text}
            </Span>
          )}
        </For>
      ) : (
        <Span fg={C.text}>{sliceText(line.text, props.left, props.width)}</Span>
      )}
    </text>
  )
}

export function CommentView(props: { comment: Comment; selected: boolean }) {
  const sent = props.comment.status === "sent"
  const detached = props.comment.status === "detached"
  const colour = detached ? C.error : sent ? C.reviewed : severityColor(severityOf(props.comment))
  return (
    <text wrapMode="none" bg={props.selected ? C.selected : undefined}>
      <Span fg={C.dim}>{"      "}</Span>
      <Span fg={colour}>
        {detached ? "✕ " : sent ? "✓ " : `${severityMark(severityOf(props.comment))} `}
        {props.comment.note}
        {detached ? "  (line gone)" : ""}
      </Span>
      <Span fg={C.dim}>
        {detached || sent ? "" : `  ${categoryLabel(categoryOf(props.comment))}`}
      </Span>
    </text>
  )
}

export function pathSegments(path: string, indices: number[]): { text: string; hit: boolean }[] {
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
