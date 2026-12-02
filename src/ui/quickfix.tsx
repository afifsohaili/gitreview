import { For, Show } from "solid-js"
import { severityColor } from "../comments"
import { Span } from "./components"
import { C } from "./theme"
import { quickfixRows, quickfixSummary, type QuickfixItem } from "./quickfix-model"

export type QuickfixPanelProps = {
  items: QuickfixItem[]
  cursor: number
  start: number
  height: number
  width: number
}

function kindColor(item: QuickfixItem): string {
  if (item.kind === "test-gap") return C.error
  if (item.kind === "mark") return C.hunk
  return item.severity ? severityColor(item.severity) : C.comment
}

export function QuickfixPanel(props: QuickfixPanelProps) {
  const summary = () => quickfixSummary(props.items)
  const rows = () => quickfixRows(props.items, props.cursor, props.start, props.height)

  return (
    <box
      position="absolute"
      bottom={3}
      left={Math.floor(props.width / 5)}
      right={Math.floor(props.width / 5)}
      height={Math.max(3, props.height) + 3}
      border
      borderStyle="single"
      borderColor={C.accent}
      backgroundColor={C.panel}
      title={` quickfix · ${summary().total} · ${summary().comments} comments · ${summary().testGaps} test gaps · ${summary().marks} marks `}
      flexDirection="column"
    >
      <Show
        when={props.items.length > 0}
        fallback={<text fg={C.muted}>no open items — nothing queued, no test gaps, no marks</text>}
      >
        <For each={rows()}>
          {(row) => (
            <text wrapMode="none" bg={row.selected ? C.selected : undefined}>
              <Span fg={row.selected ? C.accent : C.dim}>{row.selected ? "▸ " : "  "}</Span>
              <Span fg={kindColor(row.item)}>{row.glyph} </Span>
              <Span fg={row.selected ? C.text : C.muted}>{row.where}</Span>
              <Span fg={C.dim}> </Span>
              <Span fg={row.selected ? C.text : C.muted}>{row.label}</Span>
            </text>
          )}
        </For>
      </Show>
      <text wrapMode="none" fg={C.dim}>
        j/k move · enter jump · / filter · esc close
      </text>
    </box>
  )
}
