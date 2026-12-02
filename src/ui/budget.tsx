import { Show } from "solid-js"
import type { BudgetState, ReviewChunk } from "../review/budget"
import { Span } from "./components"
import { C } from "./theme"

function duration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  if (hours > 0) return `${hours}h${String(minutes).padStart(2, "0")}m`
  if (minutes > 0) return `${minutes}m${String(seconds).padStart(2, "0")}s`
  return `${seconds}s`
}

function preview(chunk: ReviewChunk | null): string {
  if (!chunk) return ""
  const names = chunk.files.slice(0, 3).map((file) => file.path)
  const extra = chunk.files.length - names.length
  return names.join(" · ") + (extra > 0 ? ` · +${extra} more` : "")
}

export function BudgetLine(props: { state: BudgetState; loc: number; elapsedMs: number; rate: number }) {
  const colour = () =>
    props.state.locVerdict === "over" ? C.error : props.state.locVerdict === "sweet" ? C.add : C.muted
  return (
    <>
      <Span fg={C.accent}>{"   budget "}</Span>
      <Span fg={colour()}>{props.loc} LOC</Span>
      <Span fg={C.muted}>
        {" · "}
        {duration(props.elapsedMs)}
        {" · "}
        {Math.round(props.rate)} LOC/h
      </Span>
    </>
  )
}

export function BudgetPanel(props: {
  state: BudgetState
  loc: number
  elapsedMs: number
  rate: number
  width: number
  chunk: ReviewChunk | null
  chunkCount: number
}) {
  const tone = () =>
    props.state.locVerdict === "over" || props.state.timeVerdict === "stop"
      ? C.error
      : props.state.timeVerdict === "tiring"
        ? C.accent
        : C.add
  const remainingLoc = () =>
    props.state.remainingLoc >= 0
      ? `${props.state.remainingLoc} LOC`
      : `${-props.state.remainingLoc} LOC over`
  const remainingMinutes = () =>
    props.state.remainingMinutes >= 0
      ? `${props.state.remainingMinutes} min`
      : `${-props.state.remainingMinutes} min over`

  return (
    <box
      position="absolute"
      bottom={3}
      left={Math.floor(props.width / 5)}
      right={Math.floor(props.width / 5)}
      height={8}
      border
      borderStyle="single"
      borderColor={tone()}
      backgroundColor={C.panel}
      title=" review budget "
      flexDirection="column"
    >
      <text wrapMode="none">
        <Span fg={tone()}>{props.state.message}</Span>
      </text>
      <text wrapMode="none">
        <Span fg={C.muted}>remaining </Span>
        <Span fg={C.text}>{remainingLoc()}</Span>
        <Span fg={C.muted}> · </Span>
        <Span fg={C.text}>{remainingMinutes()}</Span>
      </text>
      <text wrapMode="none">
        <Span fg={C.muted}>read </Span>
        <Span fg={C.text}>{props.loc} LOC</Span>
        <Span fg={C.muted}> in </Span>
        <Span fg={C.text}>{duration(props.elapsedMs)}</Span>
        <Span fg={C.muted}> · {Math.round(props.rate)} LOC/h</Span>
      </text>
      <Show
        when={props.chunk}
        fallback={
          <text wrapMode="none">
            <Span fg={C.add}>no files left — everything is reviewed</Span>
          </text>
        }
      >
        <text wrapMode="none">
          <Span fg={C.accent}>{`next chunk ${(props.chunk?.index ?? 0) + 1}/${props.chunkCount}`}</Span>
          <Span fg={C.muted}>
            {` · ${props.chunk?.files.length ?? 0} files · ${props.chunk?.loc ?? 0} LOC`}
          </Span>
        </text>
        <text wrapMode="none">
          <Span fg={C.text}>{preview(props.chunk)}</Span>
        </text>
      </Show>
      <text wrapMode="none" fg={C.dim}>
        t close · sweet spot 200–400 LOC · stop at 90 min
      </text>
    </box>
  )
}
