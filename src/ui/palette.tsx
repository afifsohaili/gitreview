import { For } from "solid-js"
import { C } from "./theme"
import { Span } from "./components"
import type { Command } from "./palette-model"

export * from "./palette-model"

export function PaletteOverlay(props: {
  query: string
  matches: readonly Command[]
  cursor: number
  start: number
  width: number
}) {
  const panelWidth = () => Math.max(24, Math.min(76, props.width - 4))
  const panelLeft = () => Math.max(1, Math.floor((props.width - panelWidth()) / 2))
  const panelHeight = () => Math.max(6, Math.min(14, props.matches.length + 3))

  return (
    <box
      position="absolute"
      top={4}
      left={panelLeft()}
      width={panelWidth()}
      height={panelHeight()}
      border
      borderStyle="single"
      borderColor={C.accent}
      backgroundColor={C.panel}
      title={` commands · ${props.matches.length} `}
      flexDirection="column"
    >
      <text wrapMode="none">
        <Span fg={C.accent}>{": "}</Span>
        <Span fg={C.text}>{props.query}</Span>
        <Span fg={C.accent}>▌</Span>
      </text>
      <For each={props.matches}>
        {(match, index) => (
          <text wrapMode="none" bg={props.start + index() === props.cursor ? C.selected : undefined}>
            <Span fg={props.start + index() === props.cursor ? C.accent : C.muted}>
              {props.start + index() === props.cursor ? "▸ " : "  "}
            </Span>
            <Span fg={C.text}>{match.label}</Span>
            <Span fg={C.dim}>{`  ${match.keys}`}</Span>
          </text>
        )}
      </For>
      <text wrapMode="none" fg={C.dim}>
        j/k move · enter run · esc close
      </text>
    </box>
  )
}
