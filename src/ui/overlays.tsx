import { For, Show } from "solid-js"
import type { Session } from "../opencode"
import { C } from "./theme"
import { Span, pathSegments } from "./components"

export function GoToOverlay(props: {
  query: string
  matches: { path: string; indices: number[] }[]
  cursor: number
  start: number
  width: number
}) {
  return (
    <box
      position="absolute"
      bottom={3}
      left={Math.floor(props.width / 5)}
      right={Math.floor(props.width / 5)}
      height={12}
      border
      borderStyle="single"
      borderColor={C.accent}
      backgroundColor={C.panel}
      title={` go to file · ${props.matches.length} `}
      flexDirection="column"
    >
      <text wrapMode="none">
        <Span fg={C.accent}>{"> "}</Span>
        <Span fg={C.text}>{props.query}</Span>
        <Span fg={C.accent}>▌</Span>
      </text>
      <For each={props.matches}>
        {(hit, index) => (
          <text wrapMode="none" bg={props.start + index() === props.cursor ? C.selected : undefined}>
            <Span fg={props.start + index() === props.cursor ? C.accent : C.muted}>
              {props.start + index() === props.cursor ? "▸ " : "  "}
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
  )
}

export function SearchOverlay(props: {
  draft: string
  count: number
  truncated: boolean
  message: string
  treeWidth: number
}) {
  return (
    <box
      position="absolute"
      bottom={3}
      left={props.treeWidth}
      right={1}
      height={3}
      border
      borderStyle="single"
      borderColor={props.message ? C.error : C.accent}
      backgroundColor={C.panel}
      title=" search the diff "
      flexDirection="column"
    >
      <text wrapMode="none">
        <Span fg={C.accent}>{"F"}</Span>
        <Span fg={C.text}>{props.draft}</Span>
        <Span fg={C.accent}>▌</Span>
        <Span fg={props.message ? C.error : C.dim}>
          {props.message
            ? `  ${props.message}`
            : `  ${props.count} match${props.count === 1 ? "" : "es"}${props.truncated ? " (truncated)" : ""}`}
        </Span>
      </text>
    </box>
  )
}

export function FilterOverlay(props: {
  draft: string
  invalid: boolean
  matches: number
  treeWidth: number
}) {
  return (
    <box
      position="absolute"
      bottom={3}
      left={props.treeWidth}
      right={1}
      height={3}
      border
      borderStyle="single"
      borderColor={props.invalid ? C.error : C.accent}
      backgroundColor={C.panel}
      title=" filter files by path regex "
      flexDirection="column"
    >
      <text wrapMode="none">
        <Span fg={C.accent}>{"/"}</Span>
        <Span fg={C.text}>{props.draft}</Span>
        <Span fg={C.accent}>▌</Span>
        <Span fg={props.invalid ? C.error : C.dim}>
          {props.invalid ? "  invalid regex" : `  ${props.matches} match${props.matches === 1 ? "" : "es"}`}
        </Span>
      </text>
    </box>
  )
}

export function ComposerOverlay(props: {
  path: string
  line: number
  draft: string
  treeWidth: number
  severity: string
  category: string
}) {
  return (
    <box
      position="absolute"
      bottom={3}
      left={props.treeWidth}
      right={1}
      height={4}
      border
      borderStyle="single"
      borderColor={C.accent}
      backgroundColor={C.panel}
      title={` comment ${props.path}:${props.line} · ${props.severity}/${props.category} `}
      flexDirection="column"
    >
      <text wrapMode="none">
        <Span fg={C.accent}>{"> "}</Span>
        <Span fg={C.text}>{props.draft}</Span>
        <Span fg={C.accent}>▌</Span>
      </text>
      <text wrapMode="none" fg={C.dim}>
        enter save · esc cancel · tab severity · shift+tab category · paste is literal
      </text>
    </box>
  )
}

export function PickerOverlay(props: {
  sessions: Session[]
  cursor: number
  start: number
  loading: boolean
  error: string
  width: number
  label: (session: Session) => string
}) {
  return (
    <box
      position="absolute"
      bottom={3}
      left={Math.floor(props.width / 4)}
      right={Math.floor(props.width / 4)}
      height={12}
      border
      borderStyle="single"
      borderColor={C.accent}
      backgroundColor={C.panel}
      title={` opencode session · ${props.sessions.length} root${props.sessions.length === 1 ? "" : "s"} `}
      flexDirection="column"
    >
      <Show when={!props.loading} fallback={<text fg={C.muted}>loading sessions…</text>}>
        <Show
          when={props.sessions.length > 0}
          fallback={<text fg={C.muted}>{props.error || "no sessions in this repo"}</text>}
        >
          <For each={props.sessions}>
            {(item, index) => (
              <text wrapMode="none" bg={props.start + index() === props.cursor ? C.selected : undefined}>
                <Span fg={props.start + index() === props.cursor ? C.accent : C.text}>
                  {props.start + index() === props.cursor ? "▸ " : "  "}
                  {props.label(item)}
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
  )
}
