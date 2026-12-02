import { For } from "solid-js"
import { Span } from "./components"
import { C } from "./theme"
import { outlineModel, type OutlineCellKind, type OutlinePanelProps } from "./outline-model"

const CELL_COLOR: Record<OutlineCellKind, string> = {
  get change(): string {
    return C.hunk
  },
  get comment(): string {
    return C.comment
  },
  get both(): string {
    return C.accent
  },
  get empty(): string {
    return C.dim
  },
}

/** A minimap of the open file: one cell per outline row, no state of its own. */
export function OutlinePanel(props: OutlinePanelProps) {
  const rows = () => outlineModel(props)
  return (
    <box width={props.width} height={props.height} flexDirection="column">
      <For each={rows()}>
        {(row) => (
          <text wrapMode="none" bg={row.active ? C.selected : undefined}>
            <Span fg={row.active ? C.accent : C.dim}>{row.marker}</Span>
            <Span fg={CELL_COLOR[row.kind]}>{row.glyph}</Span>
            <Span fg={C.muted}>{row.padding}</Span>
          </text>
        )}
      </For>
    </box>
  )
}
